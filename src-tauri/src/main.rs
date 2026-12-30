#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use base64::{engine::general_purpose::STANDARD, Engine};
use reqwest::{header, redirect::Policy, Client, Method, Url};
use serde::{Deserialize, Serialize};
use std::{collections::HashMap, io::ErrorKind, path::PathBuf, time::Duration};
use tauri::Manager;
use tokio::{fs, io::AsyncWriteExt};

type Headers = HashMap<String, String>;
const UA: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct HttpInput {
    method: String,
    url: String,
    #[serde(default)]
    headers: Headers,
    body: Option<String>,
    body_base64: Option<String>,
    timeout_ms: Option<u64>,
    follow_redirects: Option<bool>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct HttpOutput {
    status: u16,
    headers: Headers,
    set_cookies: Vec<String>,
    body_text: String,
    body_base64: String,
    final_url: String,
}

fn request(method: Method, url: &str, headers: Headers, follow: bool, timeout: u64)
    -> Result<reqwest::RequestBuilder, String>
{
    let url = Url::parse(url).map_err(|_| "无效地址")?;
    if !matches!(url.scheme(), "http" | "https") {
        return Err("仅支持 HTTP 或 HTTPS".into());
    }
    let policy = if follow { Policy::limited(8) } else { Policy::none() };
    let client = Client::builder()
        .redirect(policy)
        .user_agent(UA)
        .timeout(Duration::from_millis(timeout))
        .build()
        .map_err(|_| "网络组件初始化失败")?;
    let mut map = header::HeaderMap::new();
    for (key, value) in headers {
        let name = header::HeaderName::from_bytes(key.as_bytes()).map_err(|_| "请求头名称无效")?;
        let field = header::HeaderValue::from_bytes(value.as_bytes()).map_err(|_| "请求头内容无效")?;
        map.insert(name, field);
    }
    Ok(client.request(method, url).headers(map))
}

#[tauri::command]
async fn http_request(input: HttpInput) -> Result<HttpOutput, String> {
    let method = Method::from_bytes(input.method.as_bytes()).map_err(|_| "请求方法无效")?;
    let mut req = request(method, &input.url, input.headers, input.follow_redirects.unwrap_or(false),
                          input.timeout_ms.unwrap_or(15000).clamp(100, 120000))?;
    if let Some(encoded) = input.body_base64 {
        req = req.body(STANDARD.decode(encoded).map_err(|_| "Base64 数据无效")?);
    } else if let Some(text) = input.body {
        req = req.body(text);
    }
    let response = req.send().await.map_err(|e| e.without_url().to_string())?;
    let mut headers = Headers::new();
    let mut set_cookies = Vec::new();
    for (name, value) in response.headers() {
        let text = String::from_utf8_lossy(value.as_bytes()).into_owned();
        if name.as_str() == "set-cookie" {
            set_cookies.push(text);
        } else {
            headers.insert(name.as_str().to_ascii_lowercase(), text);
        }
    }
    let status = response.status().as_u16();
    let final_url = response.url().to_string();
    let bytes = response.bytes().await.map_err(|_| "读取响应失败")?;
    Ok(HttpOutput {
        status, headers, set_cookies, final_url,
        body_text: String::from_utf8_lossy(&bytes).into_owned(),
        body_base64: STANDARD.encode(&bytes),
    })
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct DownloadInput {
    url: String,
    headers: Headers,
    file_name: String,
    source: String,
}

fn safe_name(raw: &str) -> (String, String) {
    let (name, ext) = raw.rsplit_once('.').unwrap_or((raw, "mp3"));
    let ext = ext.to_ascii_lowercase();
    let suffix = match ext.as_str() {
        "mp3" | "flac" | "m4a" | "aac" | "ogg" | "wav" | "webm" | "opus" => ext,
        _ => "mp3".to_owned(),
    };
    let clean: String = name.chars().take(90).map(|c| {
        if c.is_control() || r#"<>:"/\|?*"#.contains(c) { '_' } else { c }
    }).collect();
    let stem = clean.trim_matches(&['.', ' '][..]);
    let first = stem.split('.').next().unwrap_or("").trim().to_uppercase();
    let reserved = matches!(first.as_str(), "CON" | "AUX" | "NUL" | "PRN")
        || first.starts_with("COM") || first.starts_with("LPT");
    let base = if stem.is_empty() { "Echo".to_string() }
        else if reserved { format!("_{}", stem) } else { stem.to_owned() };
    (base, suffix)
}

#[tauri::command]
async fn download_file(app: tauri::AppHandle, input: DownloadInput) -> Result<String, String> {
    if input.source.trim().eq_ignore_ascii_case("ximalaya") {
        return Err("喜马拉雅仅支持在线播放".into());
    }
    let dir = app.path().download_dir().map_err(|_| "未找到下载目录")?.join("Echo");
    fs::create_dir_all(&dir).await.map_err(|_| "无法创建 Echo 目录")?;
    let mut response = request(Method::GET, &input.url, input.headers, true, 600000)?
        .send().await.map_err(|_| "无法连接下载地址")?
        .error_for_status().map_err(|_| "下载地址失效或无权访问")?;
    let (stem, ext) = safe_name(&input.file_name);
    let mut index = 0u32;
    let (path, mut file): (PathBuf, fs::File) = loop {
        let number = if index == 0 { String::new() } else { format!(" ({})", index) };
        let path = dir.join(format!("{}{}.{}", stem, number, ext));
        match fs::OpenOptions::new().write(true).create_new(true).open(&path).await {
            Ok(file) => break (path, file),
            Err(e) if e.kind() == ErrorKind::AlreadyExists => index += 1,
            Err(_) => return Err("创建文件失败，请检查下载目录权限".into()),
        }
    };
    let result: Result<(), &str> = async {
        while let Some(chunk) = response.chunk().await.map_err(|_| "下载中断")? {
            file.write_all(&chunk).await.map_err(|_| "写入失败")?;
        }
        file.flush().await.map_err(|_| "保存失败")
    }.await;
    drop(file);
    if let Err(message) = result {
        let _ = fs::remove_file(&path).await;
        return Err(message.into());
    }
    Ok(path.to_string_lossy().into_owned())
}

fn main() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![http_request, download_file])
        .run(tauri::generate_context!())
        .expect("Echo 启动失败");
}
