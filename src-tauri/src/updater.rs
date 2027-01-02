use reqwest::{header, redirect, Client, Url};
use serde::Serialize;
use std::{
    path::{Path, PathBuf},
    time::{Duration, Instant},
};
use tauri::{AppHandle, Emitter, Manager};
use tokio::{
    fs,
    io::AsyncWriteExt,
    sync::{oneshot, Mutex},
};
use uuid::Uuid;

pub const UPDATE_PROGRESS_EVENT: &str = "update-download-progress";
const ALLOWED_UPDATE_HOST: &str = "43.226.36.54";
const MAX_INSTALLER_BYTES: u64 = 512 * 1024 * 1024; // 512 MiB safety cap

pub type UpdaterState = Mutex<Option<oneshot::Sender<()>>>;

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateProgress {
    pub phase: String,
    pub downloaded_bytes: u64,
    pub total_bytes: Option<u64>,
    pub percent: Option<f64>,
}

/// Pure-Rust FIPS 180-4 incremental SHA-256 hasher (zero extra crate deps).
pub struct Sha256 {
    state: [u32; 8],
    buffer: [u8; 64],
    buf_len: usize,
    total_len: u64,
}

impl Sha256 {
    const H0: [u32; 8] = [
        0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
        0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
    ];

    const K: [u32; 64] = [
        0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
        0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
        0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
        0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
        0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
        0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
        0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
        0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
    ];

    pub fn new() -> Self {
        Self {
            state: Self::H0,
            buffer: [0u8; 64],
            buf_len: 0,
            total_len: 0,
        }
    }

    pub fn update(&mut self, mut data: &[u8]) {
        self.total_len = self.total_len.wrapping_add(data.len() as u64);
        if self.buf_len > 0 {
            let take = (64 - self.buf_len).min(data.len());
            self.buffer[self.buf_len..self.buf_len + take].copy_from_slice(&data[..take]);
            self.buf_len += take;
            data = &data[take..];
            if self.buf_len == 64 {
                let block = self.buffer;
                Self::compress(&mut self.state, &block);
                self.buf_len = 0;
            }
        }
        while data.len() >= 64 {
            let block: [u8; 64] = data[..64].try_into().unwrap();
            Self::compress(&mut self.state, &block);
            data = &data[64..];
        }
        if !data.is_empty() {
            self.buffer[..data.len()].copy_from_slice(data);
            self.buf_len = data.len();
        }
    }

    pub fn finalize_hex(mut self) -> String {
        let bit_len = self.total_len.wrapping_mul(8);
        self.buffer[self.buf_len] = 0x80;
        self.buf_len += 1;
        if self.buf_len > 56 {
            self.buffer[self.buf_len..64].fill(0);
            let block = self.buffer;
            Self::compress(&mut self.state, &block);
            self.buf_len = 0;
        }
        self.buffer[self.buf_len..56].fill(0);
        self.buffer[56..64].copy_from_slice(&bit_len.to_be_bytes());
        let block = self.buffer;
        Self::compress(&mut self.state, &block);

        let mut hex = String::with_capacity(64);
        for word in self.state {
            use std::fmt::Write;
            let _ = write!(&mut hex, "{word:08x}");
        }
        hex
    }

    fn compress(state: &mut [u32; 8], block: &[u8; 64]) {
        let mut w = [0u32; 64];
        for i in 0..16 {
            let j = i * 4;
            w[i] = u32::from_be_bytes([block[j], block[j + 1], block[j + 2], block[j + 3]]);
        }
        for i in 16..64 {
            let s0 = w[i - 15].rotate_right(7) ^ w[i - 15].rotate_right(18) ^ (w[i - 15] >> 3);
            let s1 = w[i - 2].rotate_right(17) ^ w[i - 2].rotate_right(19) ^ (w[i - 2] >> 10);
            w[i] = w[i - 16]
                .wrapping_add(s0)
                .wrapping_add(w[i - 7])
                .wrapping_add(s1);
        }

        let [mut a, mut b, mut c, mut d, mut e, mut f, mut g, mut h] = *state;
        for i in 0..64 {
            let s1 = e.rotate_right(6) ^ e.rotate_right(11) ^ e.rotate_right(25);
            let ch = (e & f) ^ ((!e) & g);
            let temp1 = h
                .wrapping_add(s1)
                .wrapping_add(ch)
                .wrapping_add(Self::K[i])
                .wrapping_add(w[i]);
            let s0 = a.rotate_right(2) ^ a.rotate_right(13) ^ a.rotate_right(22);
            let maj = (a & b) ^ (a & c) ^ (b & c);
            let temp2 = s0.wrapping_add(maj);

            h = g;
            g = f;
            f = e;
            e = d.wrapping_add(temp1);
            d = c;
            c = b;
            b = a;
            a = temp1.wrapping_add(temp2);
        }

        state[0] = state[0].wrapping_add(a);
        state[1] = state[1].wrapping_add(b);
        state[2] = state[2].wrapping_add(c);
        state[3] = state[3].wrapping_add(d);
        state[4] = state[4].wrapping_add(e);
        state[5] = state[5].wrapping_add(f);
        state[6] = state[6].wrapping_add(g);
        state[7] = state[7].wrapping_add(h);
    }
}

pub fn update_address(value: &str) -> Result<Url, String> {
    let url = crate::network::address(value)?;
    // Check the literal authority too, before URL normalization can hide empty userinfo.
    let authority = value
        .split_once("://")
        .map(|(_, rest)| rest.split(['/', '?', '#']).next().unwrap_or_default());
    if url.scheme() != "https"
        || url.host_str() != Some(ALLOWED_UPDATE_HOST)
        || url.port().is_some()
        || !matches!(authority, Some("43.226.36.54" | "43.226.36.54:443"))
    {
        return Err("下载域名不在白名单内，仅允许来自三丰云 (43.226.36.54) 的 HTTPS 更新链接".into());
    }
    Ok(url)
}

pub fn validate_sha256(value: Option<&str>) -> Result<String, String> {
    let raw = value.map(str::trim).unwrap_or("");
    if raw.len() != 64 || !raw.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err("更新清单缺少有效的 SHA-256 校验值，已拒绝安装".into());
    }
    Ok(raw.to_ascii_lowercase())
}

pub fn installer_filename(url: &Url, version: &str) -> Result<String, String> {
    let segment = url
        .path_segments()
        .and_then(|s| s.filter(|p| !p.is_empty()).last())
        .unwrap_or("");
    if !segment.is_empty() {
        let lower = segment.to_ascii_lowercase();
        if let Some((_, ext)) = lower.rsplit_once('.') {
            if !matches!(ext, "exe" | "msi") {
                return Err(format!("不支持的安装包格式 (.{ext})，仅允许 .exe 或 .msi 安装程序"));
            }
            let safe: String = segment
                .chars()
                .take(96)
                .map(|c| {
                    if c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_') {
                        c
                    } else {
                        '_'
                    }
                })
                .collect();
            let trimmed = safe.trim_matches('.');
            if !trimmed.is_empty()
                && !trimmed.contains("..")
                && (trimmed.to_ascii_lowercase().ends_with(".exe")
                    || trimmed.to_ascii_lowercase().ends_with(".msi"))
            {
                return Ok(trimmed.to_owned());
            }
        }
    }
    let ver: String = version
        .chars()
        .take(32)
        .filter(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_'))
        .collect();
    let ver = if ver.is_empty() { "latest".to_owned() } else { ver };
    Ok(format!("Echo-Setup-{ver}.exe"))
}

fn ordinary_dir(path: &Path) -> Result<(), String> {
    let meta = path.symlink_metadata().map_err(|e| format!("检查更新目录失败：{e}"))?;
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        if meta.file_attributes() & 0x400 != 0 {
            return Err("更新目录包含重解析点，已中止".into());
        }
    }
    if meta.is_symlink() || !meta.is_dir() {
        return Err("更新目录无效或为符号链接，已中止".into());
    }
    Ok(())
}

fn update_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let base = app
        .path()
        .temp_dir()
        .unwrap_or_else(|_| std::env::temp_dir())
        .join("Echo-Updates");
    std::fs::create_dir_all(&base).map_err(|e| format!("创建更新临时目录失败：{e}"))?;
    ordinary_dir(&base)?;
    Ok(base)
}

fn emit_progress(app: &AppHandle, phase: &str, downloaded: u64, total: Option<u64>) {
    let percent = total
        .filter(|&t| t > 0)
        .map(|t| ((downloaded as f64 / t as f64) * 100.0).clamp(0.0, 100.0));
    let _ = app.emit(
        UPDATE_PROGRESS_EVENT,
        UpdateProgress {
            phase: phase.to_owned(),
            downloaded_bytes: downloaded,
            total_bytes: total,
            percent,
        },
    );
}

#[tauri::command]
pub async fn cancel_update_download(state: tauri::State<'_, UpdaterState>) -> Result<(), String> {
    let sender = state
        .lock()
        .await
        .take()
        .ok_or_else(|| "当前没有正在进行的更新下载".to_owned())?;
    let _ = sender.send(());
    Ok(())
}

#[tauri::command]
pub async fn download_and_install_update(
    app: AppHandle,
    state: tauri::State<'_, UpdaterState>,
    url: String,
    version: String,
    sha256: Option<String>,
) -> Result<String, String> {
    let target_url = update_address(&url)?;
    let expected_sha = validate_sha256(sha256.as_deref())?;
    let file_name = installer_filename(&target_url, &version)?;
    let dir = update_dir(&app)?;

    let (tx, mut cancel_rx) = oneshot::channel::<()>();
    {
        let mut slot = state.lock().await;
        if slot.is_some() {
            return Err("已有更新正在下载中，请勿重复操作".into());
        }
        *slot = Some(tx);
    }

    let tmp_path = dir.join(format!(".{}.part", Uuid::new_v4()));
    let final_path = dir.join(&file_name);
    let mut created_tmp = false;

    let download_result = async {
        emit_progress(&app, "downloading", 0, None);
        let client = Client::builder()
            .redirect(redirect::Policy::none())
            .connect_timeout(Duration::from_secs(15))
            .build()
            .map_err(|e| format!("初始化下载客户端失败：{e}"))?;

        let mut res = tokio::select! {
            biased;
            _ = &mut cancel_rx => return Err("更新下载已取消".to_owned()),
            res = tokio::time::timeout(Duration::from_secs(30), client.get(target_url).send()) => {
                res.map_err(|_| "连接更新服务器超时，请检查网络后重试".to_owned())?
                    .map_err(|e| format!("连接更新服务器失败：{}", e.without_url()))?
            }
        };

        let status = res.status();
        if status.is_redirection() {
            return Err(format!("更新服务器返回重定向 (HTTP {status})，已拒绝跳转"));
        }
        if !status.is_success() {
            return Err(format!("更新下载失败，服务器返回 HTTP {status}"));
        }

        let mime = res
            .headers()
            .get(header::CONTENT_TYPE)
            .and_then(|v| v.to_str().ok())
            .unwrap_or("");
        if mime.starts_with("text/") || mime.contains("json") || mime.contains("html") {
            return Err(format!("更新服务器返回了非安装包内容 ({mime})"));
        }

        let total_bytes = res.content_length();
        if let Some(total) = total_bytes {
            if total == 0 {
                return Err("安装包为空，请稍后重试".to_owned());
            }
            if total > MAX_INSTALLER_BYTES {
                return Err("安装包体积超出安全限制，已中止下载".to_owned());
            }
        }

        let mut file = fs::OpenOptions::new()
            .create_new(true)
            .write(true)
            .open(&tmp_path)
            .await
            .map_err(|e| format!("创建临时安装包文件失败：{e}"))?;
        created_tmp = true;

        let mut hasher = Sha256::new();
        let mut downloaded: u64 = 0;
        let mut last_emit = Instant::now();
        emit_progress(&app, "downloading", 0, total_bytes);

        loop {
            let chunk = tokio::select! {
                biased;
                _ = &mut cancel_rx => return Err("更新下载已取消".to_owned()),
                res = tokio::time::timeout(Duration::from_secs(60), res.chunk()) => {
                    res.map_err(|_| "安装包下载读取超时，请重试".to_owned())?
                        .map_err(|e| format!("安装包传输中断：{}", e.without_url()))?
                }
            };
            let Some(data) = chunk else { break };
            downloaded = downloaded.saturating_add(data.len() as u64);
            if downloaded > MAX_INSTALLER_BYTES {
                return Err("安装包体积超出安全限制，已中止下载".to_owned());
            }
            file.write_all(&data)
                .await
                .map_err(|e| format!("写入安装包失败：{e}"))?;
            hasher.update(&data);

            if last_emit.elapsed() >= Duration::from_millis(120) {
                emit_progress(&app, "downloading", downloaded, total_bytes);
                last_emit = Instant::now();
            }
        }

        if downloaded == 0 {
            return Err("下载的安装包为空，请重试".to_owned());
        }
        if let Some(expected_len) = total_bytes {
            if downloaded != expected_len {
                return Err(format!(
                    "安装包下载不完整（已下载 {downloaded} / 预期 {expected_len} 字节），请重试"
                ));
            }
        }

        file.flush()
            .await
            .map_err(|e| format!("落盘安装包失败：{e}"))?;
        drop(file);

        emit_progress(&app, "verifying", downloaded, Some(downloaded));
        let actual_sha = hasher.finalize_hex();
        if actual_sha != expected_sha {
            return Err(format!(
                "安装包 SHA-256 校验失败（预期 {}…，实际 {}…），已删除损坏文件，请重试",
                &expected_sha[..12],
                &actual_sha[..12]
            ));
        }

        if final_path.exists() {
            let _ = fs::remove_file(&final_path).await;
        }
        fs::rename(&tmp_path, &final_path)
            .await
            .map_err(|e| format!("保存安装包失败：{e}"))?;
        created_tmp = false;

        emit_progress(&app, "launching", downloaded, Some(downloaded));
        Ok(final_path.clone())
    }
    .await;

    // Always release single-flight lock before launching/returning.
    let _ = state.lock().await.take();

    if created_tmp {
        let _ = fs::remove_file(&tmp_path).await;
    }

    let verified_path = download_result?;

    #[cfg(windows)]
    {
        let mut child = std::process::Command::new(&verified_path)
            .spawn()
            .map_err(|e| format!("启动安装程序失败：{e}"))?;
        std::thread::spawn(move || {
            let _ = child.wait();
        });
        let app_handle = app.clone();
        tauri::async_runtime::spawn(async move {
            tokio::time::sleep(Duration::from_millis(250)).await;
            app_handle.exit(0);
        });
        Ok(verified_path.to_string_lossy().into_owned())
    }

    #[cfg(not(windows))]
    {
        Err(format!(
            "安装包 SHA-256 校验已通过，但当前非 Windows 系统无法自动运行 .exe 安装程序，文件已保存至：{}",
            verified_path.to_string_lossy()
        ))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sha256_matches_nist_vectors() {
        assert_eq!(
            Sha256::new().finalize_hex(),
            "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"
        );
        let mut h = Sha256::new();
        h.update(b"abc");
        assert_eq!(
            h.finalize_hex(),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
        let mut h2 = Sha256::new();
        h2.update(b"abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq");
        assert_eq!(
            h2.finalize_hex(),
            "248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1"
        );
        // Chunked streaming test across block boundaries
        let mut h3 = Sha256::new();
        for _ in 0..1000 {
            h3.update(&[b'a'; 1000]);
        }
        assert_eq!(
            h3.finalize_hex(),
            "cdc76e5c9914fb9281a1c7e284d73e67f1809a48a497200e046d39ccc7112cd0"
        );
    }

    #[test]
    fn update_links_are_limited_to_sanfeng_origin() {
        for value in [
            "https://43.226.36.54/echo/pc/latest-pc.json",
            "https://43.226.36.54:443/echo/Echo-0.1.2-setup.exe?v=1",
        ] {
            assert!(update_address(value).is_ok(), "{value}");
        }
        for host in [
            "43.226.36.54@evil.com",
            "user:pass@43.226.36.54",
            "@43.226.36.54",
            "43.226.36.54.evil.com",
            "43.226.36.54:444",
            "example.org",
            "8.8.8.8",
            "localhost",
            "127.0.0.2",
            "10.0.0.1",
            "172.16.0.1",
            "192.168.1.1",
            "169.254.1.1",
            "[::1]",
            "[fc00::1]",
            "[fe80::1]",
        ] {
            assert!(
                update_address(&format!("https://{host}/setup.exe")).is_err(),
                "{host}"
            );
        }
        assert!(update_address("http://43.226.36.54/setup.exe").is_err());
    }

    #[test]
    fn sha256_and_installer_filename_validation() {
        assert!(validate_sha256(None).is_err());
        assert!(validate_sha256(Some("abc")).is_err());
        assert!(validate_sha256(Some(&"g".repeat(64))).is_err());
        assert_eq!(
            validate_sha256(Some(&"A".repeat(64))).unwrap(),
            "a".repeat(64)
        );

        let exe_url = Url::parse("https://43.226.36.54/echo/pc/Echo_0.1.2_x64-setup.exe").unwrap();
        assert_eq!(
            installer_filename(&exe_url, "0.1.2").unwrap(),
            "Echo_0.1.2_x64-setup.exe"
        );
        let bad_url = Url::parse("https://43.226.36.54/echo/pc/payload.ps1").unwrap();
        assert!(installer_filename(&bad_url, "0.1.2").is_err());
    }
}
