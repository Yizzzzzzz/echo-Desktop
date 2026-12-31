use super::{filename, network::{address, send, Fields, Purpose}};
use axum::{body::Body, http::{header, HeaderMap, Method, StatusCode}, response::Response};
use std::{collections::HashMap, path::{Path, PathBuf}, time::Duration};
use tauri::Manager;
use tokio::{fs, io::{AsyncReadExt, AsyncSeekExt, AsyncWriteExt}, sync::{Mutex, oneshot}};
use tokio_util::io::ReaderStream;
use uuid::Uuid;

pub type Transfers = Mutex<HashMap<String, Option<oneshot::Sender<()>>>>;

fn ordinary(path: &Path) -> Result<std::fs::Metadata, String> {
    let meta = path.symlink_metadata().map_err(|e| e.to_string())?;
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        if meta.file_attributes() & 0x400 != 0 { return Err("不允许重解析点".into()); }
    }
    if meta.is_symlink() { return Err("不允许符号链接".into()); }
    Ok(meta)
}

pub fn directory(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let path = app.path().download_dir().map_err(|e| e.to_string())?.join("Echo");
    std::fs::create_dir_all(&path).map_err(|e| e.to_string())?;
    if !ordinary(&path)?.is_dir() { return Err("下载目录无效".into()); }
    Ok(path)
}

pub fn checked(dir: &Path, path: &Path) -> Result<PathBuf, String> {
    if !path.is_absolute() || path.parent() != Some(dir) || !ordinary(dir)?.is_dir() {
        return Err("文件不在 Echo 下载目录".into());
    }
    let name = path.file_name().and_then(|v| v.to_str()).ok_or("文件名无效")?;
    if name.contains([':', '\\', '/']) || !ordinary(path)?.is_file() { return Err("音频路径无效".into()); }
    filename(name)?;
    let target = path.canonicalize().map_err(|e| e.to_string())?;
    if target.parent() != Some(dir.canonicalize().map_err(|e| e.to_string())?.as_path()) {
        return Err("文件路径越界".into());
    }
    Ok(path.to_owned())
}

#[tauri::command]
pub async fn open_download_directory(app: tauri::AppHandle) -> Result<(),String> {
    let dir = directory(&app)?;
    let tool = if cfg!(windows) { "explorer.exe" } else if cfg!(target_os="macos") { "open" } else { "xdg-open" };
    let mut child = std::process::Command::new(tool).arg(dir).spawn().map_err(|e| e.to_string())?;
    std::thread::spawn(move || { let _ = child.wait(); });
    Ok(())
}

#[tauri::command]
pub async fn cancel_download(transfers: tauri::State<'_, Transfers>, transfer_id: String) -> Result<(),String> {
    cancel_task(&transfers, &transfer_id).await
}

async fn cancel_task(transfers: &Transfers, transfer_id: &str) -> Result<(),String> {
    let task = transfers.lock().await.get_mut(transfer_id).and_then(Option::take).ok_or("下载不存在或已结束")?;
    task.send(()).map_err(|_| "下载已结束".into())
}

#[tauri::command]
pub async fn download_file(app: tauri::AppHandle, transfers: tauri::State<'_, Transfers>,
    transfer_id: String, url: String, headers: Fields, name: String) -> Result<String,String> {
    transfer(directory(&app)?, &transfers, transfer_id, &name,
        send(address(&url)?, Method::GET, headers, None, true, Purpose::Download)).await
}

async fn transfer(dir: PathBuf, transfers: &Transfers, transfer_id: String, name: &str,
    response: impl std::future::Future<Output = Result<reqwest::Response,String>>) -> Result<String,String> {
    let (stem, ext) = filename(name)?;
    let (tx, mut cancel) = oneshot::channel();
    {
        let mut tasks = transfers.lock().await;
        if tasks.contains_key(&transfer_id) { return Err("下载编号重复".into()); }
        tasks.insert(transfer_id.clone(),Some(tx));
    }
    let tmp = dir.join(format!(".{}.part",Uuid::new_v4()));
    let mut created = false;
    let result = async {
        let mut res = tokio::select! {
            biased;
            _ = &mut cancel => return Err("下载已取消".to_string()),
            res = tokio::time::timeout(Duration::from_secs(60),response) =>
                res.map_err(|_| "下载连接超时")??,
        };
        let mime = res.headers().get(header::CONTENT_TYPE).and_then(|v|v.to_str().ok()).unwrap_or("");
        if !res.status().is_success() || mime.starts_with("text/") || mime.contains("json") {
            return Err(format!("下载失败，响应状态 {}",res.status()));
        }
        let mut file = fs::OpenOptions::new().create_new(true).write(true).open(&tmp).await.map_err(|e|e.to_string())?;
        created = true;
        let mut size = 0u64;
        loop {
            let chunk = tokio::select! {
                biased;
                _ = &mut cancel => return Err("下载已取消".into()),
                res = tokio::time::timeout(Duration::from_secs(60),res.chunk()) =>
                    res.map_err(|_| "下载读取超时")?.map_err(|_| "音频传输中断")?,
            };
            let Some(data) = chunk else { break };
            file.write_all(&data).await.map_err(|e|e.to_string())?;
            size += data.len() as u64;
        }
        if size == 0 || res.content_length().is_some_and(|n| n != size) { return Err("音频为空或不完整".into()); }
        file.flush().await.map_err(|e|e.to_string())?;
        drop(file);
        Ok(())
    }.await;
    // Removal commits the transfer. Only the winner can publish the final filename.
    let pending = transfers.lock().await.remove(&transfer_id).flatten().is_some();
    let result = result.and_then(|_| {
        if !pending { return Err("下载已取消".to_string()); }
        publish(&dir,&tmp,&stem,&ext)
    });
    if created {
        if let Err(e) = fs::remove_file(&tmp).await {
            if e.kind() != std::io::ErrorKind::NotFound { return Err(format!("清理下载临时文件失败 {e}")); }
        }
    }
    result
}

fn publish(dir: &Path, tmp: &Path, stem: &str, ext: &str) -> Result<String,String> {
    for index in 0..10000 {
        let name = if index == 0 { format!("{stem}.{ext}") } else { format!("{stem} ({index}).{ext}") };
        let path = dir.join(name);
        match std::fs::hard_link(tmp, &path) {
            Ok(()) => return Ok(path.to_string_lossy().into_owned()),
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(_) => {
                // FAT/exFAT have no hard links. Reserve a new file before renaming.
                match std::fs::OpenOptions::new().write(true).create_new(true).open(&path) {
                    Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => continue,
                    Err(e) => return Err(e.to_string()),
                    Ok(file) => drop(file),
                }
                if let Err(e) = std::fs::rename(tmp, &path) {
                    std::fs::remove_file(&path).map_err(|err| format!("清理占位文件失败 {err}"))?;
                    return Err(e.to_string());
                }
                return Ok(path.to_string_lossy().into_owned());
            }
        }
    }
    Err("重名文件过多".into())
}

fn byte_range(raw: &str, len: u64) -> Option<(u64,u64)> {
    let (lo,hi) = raw.strip_prefix("bytes=")?.split_once('-')?;
    let end = len.checked_sub(1)?;
    if lo.is_empty() {
        let n = hi.parse::<u64>().ok()?;
        return (n > 0).then(|| (len.saturating_sub(n),end));
    }
    let start = lo.parse::<u64>().ok()?;
    let last = if hi.is_empty() {end} else {end.min(hi.parse().ok()?)};
    (start <= last).then_some((start,last))
}

pub async fn serve(path: PathBuf, method: Method, incoming: HeaderMap) -> Result<Response,StatusCode> {
    let missing = StatusCode::NOT_FOUND;
    checked(path.parent().ok_or(missing)?, &path).map_err(|_|missing)?;
    let mut file = fs::File::open(&path).await.map_err(|_|missing)?;
    let len = file.metadata().await.map_err(|_|missing)?.len();
    if len == 0 { return Err(missing); }
    let mime = match path.extension().and_then(|s|s.to_str()).unwrap_or("") {
        "flac" => "audio/flac", "mp4" | "m4a" => "audio/mp4", "wav" => "audio/wav",
        "aac" => "audio/aac", "ogg" | "opus" => "audio/ogg", "webm" => "audio/webm", _ => "audio/mpeg",
    };
    let mut reply = Response::builder().header(header::CONTENT_TYPE,mime).header(header::ACCEPT_RANGES,"bytes")
        .header(header::CACHE_CONTROL,"no-store").header("X-Content-Type-Options","nosniff");
    let size = if let Some(raw) = incoming.get(header::RANGE) {
        let Some((lo,hi)) = raw.to_str().ok().and_then(|s|byte_range(s,len)) else {
            return reply.status(416).header(header::CONTENT_RANGE,format!("bytes */{len}"))
                .body(Body::empty()).map_err(|_|missing);
        };
        file.seek(std::io::SeekFrom::Start(lo)).await.map_err(|_|missing)?;
        reply = reply.status(206).header(header::CONTENT_RANGE,format!("bytes {lo}-{hi}/{len}"));
        hi - lo + 1
    } else { len };
    let body = if method == Method::HEAD {Body::empty()} else {Body::from_stream(ReaderStream::new(file.take(size)))};
    reply.header(header::CONTENT_LENGTH,size).body(body).map_err(|_|missing)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[tokio::test(flavor = "current_thread")]
    async fn cancel_during_stream_removes_partial_file() {
        // The producer stays open after a short chunk, like a stalled HTTP response.
        let (mut writer, reader) = tokio::io::duplex(16);
        writer.write_all(b"abc").await.unwrap();
        let body = reqwest::Body::wrap_stream(ReaderStream::new(reader));
        let reply = axum::http::Response::builder().header("Content-Length", "100").body(body).unwrap();
        let dir = std::env::temp_dir().join(Uuid::new_v4().to_string());
        fs::create_dir(&dir).await.unwrap();
        let transfers = Transfers::default();
        let response = async { Ok(reqwest::Response::from(reply)) };
        let cancel = async {
            while std::fs::read_dir(&dir).unwrap().next().is_none() {
                tokio::time::sleep(Duration::from_millis(5)).await;
            }
            cancel_task(&transfers, "task").await.unwrap();
            assert!(cancel_task(&transfers, "task").await.is_err());
        };
        let (result, _) = tokio::join!(
            transfer(dir.clone(), &transfers, "task".into(), "test.mp3", response),
            tokio::time::timeout(Duration::from_secs(3), cancel)
        );
        drop(writer);
        assert_eq!(result.unwrap_err(), "下载已取消");
        assert!(transfers.lock().await.is_empty());
        assert!(std::fs::read_dir(&dir).unwrap().next().is_none());
        fs::remove_dir(&dir).await.unwrap();
    }

    #[test]
    fn ranges_and_paths() {
        assert_eq!(byte_range("bytes=-3",9),Some((6,8)));
        assert_eq!(byte_range("bytes=5-",9),Some((5,8)));
        assert_eq!(byte_range("bytes=9-",9),None);
        assert_eq!(byte_range("bytes=0-2,5-6",9),None);
        let dir = std::env::temp_dir().join(Uuid::new_v4().to_string());
        std::fs::create_dir(&dir).unwrap();
        let part = dir.join("a.part");
        std::fs::write(&part,b"abc").unwrap();
        assert!(checked(&dir,&part).is_err());
        let path = publish(&dir,&part,"a","mp3").unwrap();
        assert!(checked(&dir,Path::new(&path)).is_ok());
        assert!(checked(&dir,&dir.join("../a.mp3")).is_err());
        assert_ne!(publish(&dir,&part,"a","mp3").unwrap(),path);
        #[cfg(unix)]
        {
            let link = dir.join("other.mp3");
            std::os::unix::fs::symlink(&part,&link).unwrap();
            assert!(checked(&dir,&link).is_err());
        }
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
