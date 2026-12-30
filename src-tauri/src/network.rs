use base64::{engine::general_purpose::STANDARD, Engine};
use reqwest::{header, redirect, Client, Method, Response, Url};
use serde::{Deserialize, Serialize};
use std::{collections::HashMap, net::IpAddr, time::Duration};

pub type Fields = HashMap<String, String>;

#[derive(Deserialize)]
pub struct Request {
    pub url: String,
    pub headers: Fields,
    pub method: Option<String>,
    pub body: Option<String>,
    timeout: Option<u64>,
    binary: Option<bool>,
    redirect: Option<bool>,
    script: Option<bool>,
}

#[derive(Serialize)]
pub struct Reply {
    status: u16,
    headers: Fields,
    cookies: Vec<String>,
    body: String,
}

fn public(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v) => {
            let [a,b,_,_] = v.octets();
            !(v.is_loopback() || v.is_private() || v.is_link_local() || a == 0 || a >= 224
                || (a == 100 && (64..=127).contains(&b)))
        }
        IpAddr::V6(v) => v.octets()[0] & 0xe0 == 0x20,
    }
}

pub fn address(value: &str) -> Result<Url,String> {
    let url = Url::parse(value).map_err(|_| "无效地址")?;
    if !matches!(url.scheme(), "http"|"https") || !url.has_host()
        || !url.username().is_empty() || url.password().is_some() {
        return Err("仅允许 HTTP/HTTPS 地址".into());
    }
    Ok(url)
}

fn ximalaya(url: &Url) -> bool {
    let host = url.host_str().unwrap_or("").trim_end_matches('.');
    ["xmcdn.com","ximalaya.com"].iter().any(|&d| host == d || host.ends_with(&format!(".{d}")))
}

#[derive(Clone, Copy, PartialEq)]
pub enum Purpose { Api, Script, Stream, Download }

// Validate each redirect and pin the checked DNS answer for untrusted script/media URLs.
async fn client(url: &Url, purpose: Purpose) -> Result<Client,String> {
    let mut builder = Client::builder().redirect(redirect::Policy::none())
        .connect_timeout(Duration::from_secs(10)).read_timeout(Duration::from_secs(30));
    if purpose != Purpose::Api {
        let host = url.host_str().ok_or("地址缺少主机")?.trim_matches(&['[',']'][..]);
        let port = url.port_or_known_default().ok_or("无效端口")?;
        let addresses: Vec<_> = tokio::net::lookup_host((host,port)).await
            .map_err(|_| "无法解析主机")?.collect();
        if addresses.is_empty() || addresses.iter().any(|a| !public(a.ip())) {
            return Err("音源不能访问本地网络".into());
        }
        builder = builder.no_proxy().resolve_to_addrs(host,&addresses);
    }
    builder.build().map_err(|_| "无法创建 HTTP 客户端".into())
}

pub async fn send(mut url: Url, mut method: Method, mut headers: Fields, mut body: Option<String>,
                  follow: bool, purpose: Purpose) -> Result<Response,String> {
    for _ in 0..=5 {
        if purpose == Purpose::Download && ximalaya(&url) {
            return Err("禁止下载喜马拉雅音频".into());
        }
        let mut req = client(&url,purpose).await?.request(method.clone(), url.clone());
        for (name,value) in &headers {
            if !matches!(name.to_ascii_lowercase().as_str(),"host"|"content-length"|"transfer-encoding"|"connection"|"proxy-authorization") {
                req = req.header(name.as_str(),value.as_str());
            }
        }
        if let Some(s) = &body { req = req.body(s.clone()); }
        let res = req.send().await.map_err(|e| e.without_url().to_string())?;
        if !follow || !matches!(res.status().as_u16(),301|302|303|307|308) {
            return Ok(res);
        }
        let location = res.headers().get(header::LOCATION).and_then(|v| v.to_str().ok()).ok_or("无效跳转")?;
        let dest = url.join(location).map_err(|_| "跳转地址无效")?;
        let next = address(dest.as_str())?;
        if matches!(res.status().as_u16(),301|302|303) && method != Method::HEAD {
            method = Method::GET;
            body = None;
        }
        if url.origin() != next.origin() {
            if body.is_some() {return Err("禁止跨域转发请求正文".into())}
            headers.retain(|name,_| matches!(name.to_ascii_lowercase().as_str(),
                "user-agent"|"referer"|"origin"|"accept"|"range"|"cache-control"|"accept-encoding"));
        }
        url = next;
    }
    Err("重定向过多".into())
}

#[tauri::command]
pub async fn http_request(request: Request) -> Result<Reply,String> {
    let timeout = Duration::from_millis(request.timeout.unwrap_or(15000).clamp(1,60000));
    tokio::time::timeout(timeout, async move {
        let method: Method = request.method.as_deref().unwrap_or("GET").parse().map_err(|_| "请求方法错误")?;
        if method == Method::CONNECT || method == Method::TRACE {return Err("不支持的请求方法".into())}
        let purpose = if request.script.unwrap_or(false) {Purpose::Script} else {Purpose::Api};
        let mut res = send(address(&request.url)?,method,request.headers,request.body,
                           request.redirect.unwrap_or(true),purpose).await?;
        let status = res.status().as_u16();
        let cookies = if purpose == Purpose::Script {vec![]} else {
            res.headers().get_all(header::SET_COOKIE).iter()
                .filter_map(|v|v.to_str().ok().map(str::to_owned)).collect()
        };
        let headers = res.headers().iter().filter(|(k,_)| k.as_str() != "set-cookie")
            .filter_map(|(k,v)|Some((k.to_string(),v.to_str().ok()?.to_owned()))).collect();
        let mut data = Vec::new();
        while let Some(chunk) = res.chunk().await.map_err(|_| "读取响应失败")? {
            if data.len()+chunk.len()>16*1024*1024 {return Err("接口响应过大".into())}
            data.extend_from_slice(&chunk);
        }
        let body = if request.binary.unwrap_or(false) {STANDARD.encode(data)}
                   else {String::from_utf8_lossy(&data).into_owned()};
        Ok(Reply { status, headers, cookies, body })
    }).await.map_err(|_| "请求超时".to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn address_rules() {
        assert!(address("file:///tmp/a").is_err());
        assert!(address("http://me:pw@example.org").is_err());
        assert!(!public("127.0.0.1".parse().unwrap()));
        assert!(!public("::ffff:10.0.0.1".parse().unwrap()));
        assert!(ximalaya(&address("https://audio.xmcdn.com./a").unwrap()));
        assert!(!ximalaya(&address("https://noxmcdn.com/a").unwrap()));
    }
}
