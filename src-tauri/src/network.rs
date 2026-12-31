use base64::{engine::general_purpose::STANDARD, Engine};
use reqwest::{header, redirect, Client, Method, Proxy, Response, Url};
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

/// Cookie may follow a redirect only within Ximalaya's own HTTPS hosts
/// (playback URLs hop between *.xmcdn.com scheduling nodes); any other
/// cross-origin hop strips it, matching the mobile clients.
fn keep_cookie(from: &Url, to: &Url) -> bool {
    from.scheme() == "https" && to.scheme() == "https" && ximalaya(from) && ximalaya(to)
}

fn no_proxy_match(host: &str, list: &str) -> bool {
    let host = host.trim_matches(&['[',']'][..]).trim_end_matches('.').to_ascii_lowercase();
    list.split(',').map(str::trim).filter(|e| !e.is_empty()).any(|entry| {
        let entry = entry.to_ascii_lowercase();
        if entry == "*" { return true; }
        // Entries may carry a port (host:port / [v6]:port); port is ignored.
        let entry = entry.strip_prefix('[')
            .and_then(|e| e.split_once(']').map(|(h,_)| h.to_owned()))
            .unwrap_or_else(|| entry.split(':').next().unwrap_or("").to_owned());
        let entry = entry.trim_start_matches('.').trim_end_matches('.');
        !entry.is_empty() && (host == entry || host.ends_with(&format!(".{entry}")))
    })
}

/// Proxy from the conventional environment variables, honouring NO_PROXY.
/// `get` is injected so the decision is unit-testable.
fn proxy_for(url: &Url, get: impl Fn(&str) -> Option<String>) -> Option<String> {
    let host = url.host_str()?;
    if get("NO_PROXY").or_else(|| get("no_proxy")).is_some_and(|l| no_proxy_match(host, &l)) {
        return None;
    }
    let names: &[&str] = if url.scheme() == "https" {
        &["HTTPS_PROXY","https_proxy","ALL_PROXY","all_proxy"]
    } else {
        &["HTTP_PROXY","http_proxy","ALL_PROXY","all_proxy"]
    };
    names.iter().find_map(|n| get(n)).map(|v| v.trim().to_owned()).filter(|v| !v.is_empty())
}

/// When a proxy resolves DNS for us we cannot pin/check the answer, so at
/// least refuse obviously-local targets: loopback names, dotless hosts and
/// non-public IP literals. (A public name rebinding inside the proxy's DNS
/// remains a residual risk, accepted so proxied playback can work at all.)
fn proxy_target_ok(url: &Url) -> bool {
    let host = url.host_str().unwrap_or("").trim_matches(&['[',']'][..]).trim_end_matches('.');
    if let Ok(ip) = host.parse::<IpAddr>() { return public(ip); }
    let host = host.to_ascii_lowercase();
    host.contains('.') && host != "localhost" && !host.ends_with(".localhost") && !host.ends_with(".local")
}

#[derive(Clone, Copy, PartialEq)]
pub enum Purpose { Api, Script, Stream, Download }

// Validate each redirect and pin the checked DNS answer for untrusted
// script/media URLs. In a proxy environment (HTTP(S)_PROXY/ALL_PROXY set and
// host not in NO_PROXY) the proxy resolves DNS instead: forcing no_proxy +
// local resolution there made proxied playback/download/script import fail
// even though the API calls that produced the URLs succeeded via the proxy.
async fn client(url: &Url, purpose: Purpose, read_timeout: Option<Duration>) -> Result<Client,String> {
    let mut builder = Client::builder().redirect(redirect::Policy::none())
        .connect_timeout(Duration::from_secs(10));
    // A read timeout would cut a paused/long audio stream mid-playback;
    // only bounded API/script responses get one (respecting longer long-poll timeouts such as WeChat QR).
    if matches!(purpose, Purpose::Api | Purpose::Script) {
        let rt = read_timeout.unwrap_or(Duration::from_secs(30)).max(Duration::from_secs(30));
        builder = builder.read_timeout(rt);
    }
    if purpose != Purpose::Api {
        match proxy_for(url, |n| std::env::var(n).ok()) {
            Some(proxy) => {
                if !proxy_target_ok(url) {
                    return Err("音源不能访问本地网络".into());
                }
                let proxy = Proxy::all(&proxy)
                    .map_err(|_| "代理地址无效（仅支持 HTTP/HTTPS 代理）".to_string())?;
                builder = builder.proxy(proxy);
            }
            None => {
                let host = url.host_str().ok_or("地址缺少主机")?.trim_matches(&['[',']'][..]);
                let port = url.port_or_known_default().ok_or("无效端口")?;
                let addresses: Vec<_> = tokio::net::lookup_host((host,port)).await
                    .map_err(|_| "无法解析主机")?.collect();
                if addresses.is_empty() || addresses.iter().any(|a| !public(a.ip())) {
                    return Err("音源不能访问本地网络".into());
                }
                builder = builder.no_proxy().resolve_to_addrs(host,&addresses);
            }
        }
    }
    builder.build().map_err(|_| "无法创建 HTTP 客户端".into())
}

pub async fn send(url: Url, method: Method, headers: Fields, body: Option<String>,
                  follow: bool, purpose: Purpose) -> Result<Response,String> {
    send_with_timeout(url, method, headers, body, follow, purpose, None).await
}

async fn send_with_timeout(mut url: Url, mut method: Method, mut headers: Fields, mut body: Option<String>,
                           follow: bool, purpose: Purpose, read_timeout: Option<Duration>) -> Result<Response,String> {
    for _ in 0..=5 {
        if purpose == Purpose::Download && ximalaya(&url) {
            return Err("禁止下载喜马拉雅音频".into());
        }
        let mut req = client(&url, purpose, read_timeout).await?.request(method.clone(), url.clone());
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
            let cookie = keep_cookie(&url, &next);
            headers.retain(|name,_| {
                let name = name.to_ascii_lowercase();
                matches!(name.as_str(),
                    "user-agent"|"referer"|"origin"|"accept"|"range"|"cache-control"|"accept-encoding")
                    || (cookie && name == "cookie")
            });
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
        let mut res = send_with_timeout(address(&request.url)?,method,request.headers,request.body,
                           request.redirect.unwrap_or(true),purpose,Some(timeout)).await?;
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
    #[test]
    fn cookie_only_follows_ximalaya_https_hops() {
        let a = address("https://aod.cos.tx.xmcdn.com/a.m4a").unwrap();
        assert!(keep_cookie(&a, &address("https://audiopay.cos.tx.xmcdn.com/a.m4a").unwrap()));
        assert!(keep_cookie(&a, &address("https://www.ximalaya.com/a").unwrap()));
        assert!(!keep_cookie(&a, &address("http://audiopay.cos.tx.xmcdn.com/a.m4a").unwrap()));
        assert!(!keep_cookie(&a, &address("https://evil.example.org/a").unwrap()));
        assert!(!keep_cookie(&address("https://evil.example.org/a").unwrap(), &a));
    }
    #[test]
    fn proxy_env_and_no_proxy() {
        let env = |pairs: &[(&str,&str)]| {
            let pairs: Vec<(String,String)> = pairs.iter().map(|(k,v)| (k.to_string(), v.to_string())).collect();
            move |n: &str| pairs.iter().find(|(k,_)| k == n).map(|(_,v)| v.clone())
        };
        let yt = address("https://rr1.googlevideo.com/videoplayback").unwrap();
        assert_eq!(proxy_for(&yt, env(&[("HTTPS_PROXY","http://127.0.0.1:7890")])).as_deref(),
                   Some("http://127.0.0.1:7890"));
        assert_eq!(proxy_for(&yt, env(&[("all_proxy","http://127.0.0.1:7890")])).as_deref(),
                   Some("http://127.0.0.1:7890"));
        assert!(proxy_for(&yt, env(&[("HTTPS_PROXY","http://127.0.0.1:7890"),
                                     ("NO_PROXY",".googlevideo.com")])).is_none());
        assert!(proxy_for(&yt, env(&[("HTTPS_PROXY","http://127.0.0.1:7890"),
                                     ("no_proxy","googlevideo.com:443, example.org")])).is_none());
        assert!(proxy_for(&yt, env(&[])).is_none());
        // HTTP_PROXY must not leak into HTTPS requests.
        assert!(proxy_for(&yt, env(&[("HTTP_PROXY","http://127.0.0.1:7890")])).is_none());
    }
    #[test]
    fn proxy_targets_stay_public() {
        assert!(proxy_target_ok(&address("https://rr1.googlevideo.com/a").unwrap()));
        assert!(!proxy_target_ok(&address("http://127.0.0.1:8080/a").unwrap()));
        assert!(!proxy_target_ok(&address("http://192.168.1.1/a").unwrap()));
        assert!(!proxy_target_ok(&address("http://localhost/a").unwrap()));
        assert!(!proxy_target_ok(&address("http://nas.local/a").unwrap()));
        assert!(!proxy_target_ok(&address("http://intranet/a").unwrap()));
    }
}
