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
