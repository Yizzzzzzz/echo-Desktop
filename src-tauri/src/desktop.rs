use tauri::{menu::MenuBuilder, tray::TrayIconBuilder, AppHandle, Emitter, Manager};

pub fn setup(app: &mut tauri::App) -> Result<(), Box<dyn std::error::Error>> {
    let menu = MenuBuilder::new(app)
        .text("show", "显示窗口")
        .text("play", "播放 / 暂停")
        .separator()
        .text("quit", "退出")
        .build()?;
    if let Some(icon) = app.default_window_icon() {
        if let Err(error) = TrayIconBuilder::with_id("echo")
            .icon(icon.clone())
            .tooltip("Echo")
            .menu(&menu)
            .on_menu_event(|app, event| match event.id().as_ref() {
                "show" => show_main(app),
                "play" => { let _ = app.emit("tray-toggle", ()); }
                "quit" => app.exit(0),
                _ => {}
            })
            .build(app)
        {
            eprintln!("无法创建托盘：{error}");
        }
    }
    Ok(())
}

pub fn show_main(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

// The webview resolves the saved preference or asks before sending a final action.
#[tauri::command]
pub fn close_main(app: AppHandle, action: String) -> Result<(), String> {
    match action.as_str() {
        "exit" => app.exit(0),
        "tray" => {
            let window = app.get_webview_window("main").ok_or("主窗口不可用")?;
            if app.tray_by_id("echo").is_some() {
                window.hide()
            } else {
                window.minimize()
            }.map_err(|e| e.to_string())?;
        }
        _ => return Err("无效的关闭操作".into()),
    }
    Ok(())
}

fn update_address(value: &str) -> Result<reqwest::Url, String> {
    let url = crate::network::address(value)?;
    // Check the literal authority too, before URL normalization can hide empty userinfo.
    let authority = value.split_once("://")
        .map(|(_, rest)| rest.split(['/', '?', '#']).next().unwrap_or_default());
    if url.scheme() != "https" || url.host_str() != Some("43.226.36.54")
        || url.port().is_some() || !matches!(authority, Some("43.226.36.54" | "43.226.36.54:443"))
    {
        return Err("仅允许来自更新服务器的 HTTPS 下载链接".into());
    }
    Ok(url)
}

#[tauri::command]
pub async fn open_update(url: String) -> Result<(), String> {
    let url = update_address(&url)?;
    let tool = if cfg!(windows) { "explorer.exe" } else if cfg!(target_os="macos") { "open" } else { "xdg-open" };
    let mut child = std::process::Command::new(tool)
        .arg(url.as_str()).spawn().map_err(|e| e.to_string())?;
    std::thread::spawn(move || { let _ = child.wait(); });
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::update_address;

    #[test]
    fn update_links_are_limited_to_the_manifest_origin() {
        for value in [
            "https://43.226.36.54/echo/pc/latest-pc.json",
            "https://43.226.36.54:443/echo/setup.exe?version=1",
        ] {
            assert!(update_address(value).is_ok(), "{value}");
        }
        for host in [
            "43.226.36.54@evil.com", "user:pass@43.226.36.54", "@43.226.36.54",
            "43.226.36.54.evil.com", "43.226.36.54:444", "example.org", "8.8.8.8",
            "localhost", "127.0.0.2", "10.0.0.1", "172.16.0.1", "192.168.1.1",
            "169.254.1.1", "[::1]", "[fc00::1]", "[fe80::1]",
        ] {
            assert!(update_address(&format!("https://{host}/setup.exe")).is_err(), "{host}");
        }
        assert!(update_address("http://43.226.36.54/setup.exe").is_err());
    }
}
