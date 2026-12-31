use std::time::Duration;
use tauri::{WebviewUrl, WebviewWindowBuilder};
use tokio::{sync::mpsc, time::{sleep, timeout}};

// Same provider SDK as NeteaseYdDeviceTokenProvider.swift. Keep the provider
// in a separate, short-lived webview without main-window IPC permissions.
const AGENT: &str = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/149.0.0.0 Safari/537.36 Edg/149.0.0.0";
const READ: &str = r#"(() => {
  if (location.origin !== 'https://music.163.com' || window !== top) return null;
  if (typeof window.__echoYdResult === 'string')
    return {token: window.__echoYdResult, cookies: document.cookie};
  if (typeof createNEFingerprint !== 'function' || window.__echoYdStarted) return null;
  window.__echoYdStarted = true;
  try {
    createNEFingerprint({appId:'9d0ef7e0905d422cba1ecf7e73d77e67', timeout:6000}).getToken()
      .then(r => { window.__echoYdResult = r.token || ''; })
      .catch(() => { window.__echoYdResult = ''; });
  } catch (_) { window.__echoYdResult = ''; }
  return null;
})()"#;

#[tauri::command]
pub async fn netease_device(app: tauri::AppHandle) -> Result<String,String> {
    let url = reqwest::Url::parse("https://music.163.com/").map_err(|e|e.to_string())?;
    let view = WebviewWindowBuilder::new(&app, "netease-device", WebviewUrl::External(url))
        .visible(false).skip_taskbar(true).incognito(true).user_agent(AGENT)
        .on_navigation(|u| u.origin().ascii_serialization() == "https://music.163.com")
        .on_new_window(|_,_| tauri::webview::NewWindowResponse::Deny)
        .build().map_err(|e|e.to_string())?;
    let result = timeout(Duration::from_secs(20), async {
        loop {
            sleep(Duration::from_millis(400)).await;
            let (send,mut recv) = mpsc::channel(1);
            view.eval_with_callback(READ, move |v| { let _ = send.try_send(v); }).map_err(|e|e.to_string())?;
            if let Ok(Some(value)) = timeout(Duration::from_secs(1),recv.recv()).await {
                if value.starts_with('{') && value.len() <= 65536 { return Ok(value); }
            }
        }
    }).await;
    view.destroy().map_err(|e|e.to_string())?;
    result.map_err(|_|"网易云设备信息获取超时".to_string())?
}
