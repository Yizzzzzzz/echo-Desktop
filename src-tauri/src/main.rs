#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod network;

use axum::{body::Body, extract::{Path, State}, http::{header, HeaderMap, StatusCode},
           response::Response, routing::get, Router};
use network::{address, send, Fields, Purpose};
use reqwest::{Method, Url};
use std::{collections::HashMap, sync::Arc, time::Duration};
use tauri::Manager;
use tokio::{fs, io::AsyncWriteExt, sync::{Mutex, OnceCell}};
use uuid::Uuid;

type Streams = Arc<Mutex<HashMap<String, (Url, Fields)>>>;

struct Relay {
    streams: Streams,
    port: OnceCell<u16>,
}

async fn stream(State(streams): State<Streams>, Path(id): Path<String>, method: Method,
                incoming: HeaderMap) -> Result<Response, StatusCode> {
    let (url, mut headers) = streams.lock().await.get(&id).cloned().ok_or(StatusCode::NOT_FOUND)?;
    if let Some(range) = incoming.get(header::RANGE).and_then(|v|v.to_str().ok()) {
        headers.insert("Range".into(),range.to_owned());
    }
    headers.insert("Accept-Encoding".into(),"identity".into());
    let res = send(url,method,headers,None,true,Purpose::Stream).await
        .map_err(|_| StatusCode::BAD_GATEWAY)?;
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
    let target = address(&url)?;
    let port = relay.port.get_or_try_init(|| async {
        let listener = tokio::net::TcpListener::bind(("127.0.0.1",0)).await?;
        let port = listener.local_addr()?.port();
        let app = Router::new().route("/{id}",get(stream)).with_state(relay.streams.clone());
        tauri::async_runtime::spawn(async move {let _ = axum::serve(listener,app).await;});
        Ok::<u16,std::io::Error>(port)
    }).await.map_err(|e|e.to_string())?;
    let id = Uuid::new_v4().to_string();
    relay.streams.lock().await.insert(id.clone(),(target,headers));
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

#[tauri::command]
async fn download_file(app: tauri::AppHandle, url: String, headers: Fields, name: String) -> Result<String,String> {
    let (stem,ext) = filename(&name)?;
    let dir = app.path().download_dir().map_err(|e| e.to_string())?.join("Echo");
    fs::create_dir_all(&dir).await.map_err(|e|e.to_string())?;
    let mut res = tokio::time::timeout(Duration::from_secs(60),
        send(address(&url)?,Method::GET,headers,None,true,Purpose::Download))
        .await.map_err(|_| "下载连接超时")??;
    let mime = res.headers().get(header::CONTENT_TYPE).and_then(|v|v.to_str().ok()).unwrap_or("");
    if !res.status().is_success() || mime.starts_with("text/") || mime.contains("json") {
        return Err(format!("下载失败，响应状态 {}",res.status()));
    }
    let mut index = 0;
    let (path,mut file) = loop {
        let path = dir.join(if index==0 {format!("{stem}.{ext}")} else {format!("{stem} ({index}).{ext}")});
        match fs::OpenOptions::new().write(true).create_new(true).open(&path).await {
            Ok(file) => break (path,file),
            Err(e) if e.kind()==std::io::ErrorKind::AlreadyExists => index+=1,
            Err(e) => return Err(e.to_string()),
        }
    };
    let result = async {
        let mut wrote = false;
        while let Some(data) = res.chunk().await.map_err(|_| "音频传输中断")? {
            file.write_all(&data).await.map_err(|e|e.to_string())?;
            wrote |= !data.is_empty();
        }
        if !wrote {return Err("音频为空".to_string())}
        file.flush().await.map_err(|e|e.to_string())
    }.await;
    drop(file);
    if let Err(error) = result {
        let _ = fs::remove_file(path).await;
        return Err(error);
    }
    Ok(path.to_string_lossy().into_owned())
}

fn main() {
    let builder = tauri::Builder::default();

    #[cfg(any(windows, target_os = "macos", target_os = "linux"))]
    let builder = builder.plugin(tauri_plugin_single_instance::init(|app, _, _| {
        if let Some(window) = app.get_webview_window("main") {
            let _ = window.show();
            let _ = window.unminimize();
            let _ = window.set_focus();
        }
    }));

    builder
        .manage(Relay {streams: Streams::default(),port: OnceCell::new()})
        .invoke_handler(tauri::generate_handler![network::http_request,download_file,open_stream,release_stream])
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
