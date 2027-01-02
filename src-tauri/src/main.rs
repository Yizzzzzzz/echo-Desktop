#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod network;
mod desktop;
mod downloads;
mod discovery;
mod local_music;
mod netease;
mod shortcuts;
mod updater;

use axum::{body::Body, extract::{Path, State}, http::{header, HeaderMap, StatusCode},
           response::Response, routing::get, Router};
use network::{address, send, Fields, Purpose};
use reqwest::{Method, Url};
use std::{collections::HashMap, sync::Arc, net::Ipv4Addr, path::PathBuf};
use tauri::Manager;
use tokio::sync::{Mutex, OnceCell};
use uuid::Uuid;

#[derive(Clone)]
enum Source {
    Remote(Url, Fields),
    Local(PathBuf),
    Imported(PathBuf),
    Lan(Url, String),
}
type Streams = Arc<Mutex<HashMap<String, Source>>>;

struct Relay {
    streams: Streams,
    port: OnceCell<u16>,
}

async fn stream(State(streams): State<Streams>, Path(id): Path<String>, method: Method,
                incoming: HeaderMap) -> Result<Response, StatusCode> {
    let source = streams.lock().await.get(&id).cloned().ok_or(StatusCode::NOT_FOUND)?;
    let (url, mut headers, lan) = match source {
        Source::Local(path) => return downloads::serve(path, method, incoming).await,
        Source::Imported(path) => return local_music::serve(path, method, incoming).await,
        Source::Remote(url, headers) => (url, headers, false),
        Source::Lan(url, token) => (url, Fields::from([("Authorization".into(), format!("Bearer {token}"))]), true),
    };
    if let Some(range) = incoming.get(header::RANGE).and_then(|v|v.to_str().ok()) {
        headers.insert("Range".into(),range.to_owned());
    }
    headers.insert("Accept-Encoding".into(),"identity".into());
    let res = if lan {
        let client = reqwest::Client::builder().no_proxy().redirect(reqwest::redirect::Policy::none())
            .connect_timeout(std::time::Duration::from_secs(10)).build().map_err(|_| StatusCode::BAD_GATEWAY)?;
        let mut req = client.request(method, url);
        for (key, value) in headers { req = req.header(key, value); }
        let response = req.send().await.map_err(|_| StatusCode::BAD_GATEWAY)?;
        if response.status().is_redirection() { return Err(StatusCode::BAD_GATEWAY); }
        response
    } else {
        send(url, method, headers, None, true, Purpose::Stream).await.map_err(|_| StatusCode::BAD_GATEWAY)?
    };
    let mut builder = Response::builder().status(res.status())
        .header(header::CACHE_CONTROL,"private, no-store, max-age=0")
        .header("X-Content-Type-Options","nosniff")
        .header("Content-Security-Policy","default-src 'none'; sandbox");
    for key in [header::CONTENT_TYPE,header::CONTENT_LENGTH,header::CONTENT_RANGE,header::ACCEPT_RANGES] {
        if let Some(value) = res.headers().get(&key) {
            builder = builder.header(key,value);
        }
    }
    builder.body(Body::from_stream(res.bytes_stream())).map_err(|_|StatusCode::BAD_GATEWAY)
}

#[tauri::command]
async fn open_stream(relay: tauri::State<'_,Relay>, url: String, headers: Fields) -> Result<String,String> {
    register(&relay, Source::Remote(address(&url)?, headers)).await
}

#[tauri::command]
async fn open_download(app: tauri::AppHandle, relay: tauri::State<'_, Relay>, path: String) -> Result<String,String> {
    let dir = downloads::directory(&app)?;
    let path = downloads::checked(&dir, std::path::Path::new(&path))?;
    register(&relay, Source::Local(path)).await
}

#[tauri::command]
async fn open_local_audio(
    allowlist: tauri::State<'_, local_music::LocalAudioAllowlist>,
    relay: tauri::State<'_, Relay>,
    path: String,
) -> Result<String, String> {
    let canonical = local_music::validated_audio_path(std::path::Path::new(&path))?;
    if !allowlist.lock().await.contains(&canonical) {
        return Err("本地音频未在已导入列表中，请先导入后播放".into());
    }
    register(&relay, Source::Imported(canonical)).await
}

#[tauri::command]
async fn open_lan_stream(relay: tauri::State<'_, Relay>, host: Ipv4Addr, port: u16,
                         media_id: String, token: String) -> Result<String,String> {
    if !host.is_private() || port == 0 || token.is_empty() || token.len() > 1024
        || !token.bytes().all(|c| c.is_ascii_graphic()) || Uuid::parse_str(&media_id)
            .map(|u| u.to_string() != media_id).unwrap_or(true) {
        return Err("局域网媒体参数无效".into());
    }
    let url = address(&format!("http://{host}:{port}/media/{media_id}"))?;
    register(&relay, Source::Lan(url, token)).await
}

async fn register(relay: &Relay, source: Source) -> Result<String,String> {
    let port = relay.port.get_or_try_init(|| async {
        let listener = tokio::net::TcpListener::bind(("127.0.0.1",0)).await?;
        let port = listener.local_addr()?.port();
        let app = Router::new().route("/{id}",get(stream)).with_state(relay.streams.clone());
        tauri::async_runtime::spawn(async move {let _ = axum::serve(listener,app).await;});
        Ok::<u16,std::io::Error>(port)
    }).await.map_err(|e|e.to_string())?;
    let id = Uuid::new_v4().to_string();
    relay.streams.lock().await.insert(id.clone(),source);
    Ok(format!("http://127.0.0.1:{port}/{id}"))
}

#[tauri::command]
async fn release_stream(relay: tauri::State<'_,Relay>, url: String) -> Result<(),String> {
    if let Some(id) = url.rsplit('/').next() {relay.streams.lock().await.remove(id);}
    Ok(())
}

fn filename(input: &str) -> Result<(String,String),String> {
    let (stem,ext) = input.rsplit_once('.').ok_or("缺少音频扩展名")?;
    let ext = ext.to_ascii_lowercase();
    if !matches!(ext.as_str(),"mp3"|"flac"|"m4a"|"aac"|"ogg"|"webm"|"wav"|"opus"|"mp4") {
        return Err("不支持的音频格式".into());
    }
    let safe:String = stem.chars().take(90).map(|c| {
        if c.is_control() || r#"<>:"/\|?*"#.contains(c) { '_' } else {c}
    }).collect();
    let name = safe.trim_matches(&[' ','.'][..]);
    let base = name.split('.').next().unwrap_or("").trim().to_ascii_uppercase();
    let reserved = matches!(base.as_str(),""|"CON"|"PRN"|"AUX"|"NUL")
        || (base.len()==4 && (base.starts_with("COM") || base.starts_with("LPT")));
    Ok((if reserved {format!("_{name}")} else {name.into()},ext))
}

fn main() {
    let builder = tauri::Builder::default();

    #[cfg(any(windows, target_os = "macos", target_os = "linux"))]
    let builder = builder
        .plugin(tauri_plugin_single_instance::init(|app, _, _| {
            desktop::show_main(app);
        }))
        .plugin(shortcuts::plugin());

    builder
        .setup(desktop::setup)
        .manage(Relay {streams: Streams::default(),port: OnceCell::new()})
        .manage(downloads::Transfers::default())
        .manage(local_music::LocalAudioAllowlist::default())
        .manage(updater::UpdaterState::default())
        .invoke_handler(tauri::generate_handler![desktop::close_main, shortcuts::set_global_shortcuts, updater::download_and_install_update, updater::cancel_update_download, network::http_request,downloads::download_file,
            downloads::cancel_download, downloads::open_download_directory, open_download,
            local_music::pick_local_audio_files, local_music::pick_local_music_folder,
            local_music::scan_local_music, local_music::register_local_music_paths, open_local_audio,
            discovery::discover_lan, netease::netease_device, open_lan_stream, open_stream, release_stream])
        .run(tauri::generate_context!())
        .expect("Echo 启动失败");
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn downloads_stay_in_directory() {
        assert!(filename("song.exe").is_err());
        assert_eq!(filename("CON.mp3").unwrap().0,"_CON");
        assert!(!filename("../a\\b.flac").unwrap().0.contains('/'));
    }
}
