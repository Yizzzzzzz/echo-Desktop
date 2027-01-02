use serde::Serialize;
use tauri::{AppHandle, Emitter};

#[cfg(any(windows, target_os = "macos", target_os = "linux"))]
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut, ShortcutState};

pub const GLOBAL_SHORTCUT_EVENT: &str = "echo-shortcut";

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ShortcutSyncResult {
    pub registered: Vec<String>,
    pub warnings: Vec<String>,
}

#[cfg(any(windows, target_os = "macos", target_os = "linux"))]
fn combo_shortcuts() -> [(Shortcut, &'static str, &'static str); 3] {
    [
        (
            Shortcut::new(Some(Modifiers::CONTROL | Modifiers::ALT), Code::Space),
            "toggle",
            "Ctrl+Alt+Space",
        ),
        (
            Shortcut::new(Some(Modifiers::CONTROL | Modifiers::ALT), Code::ArrowLeft),
            "prev",
            "Ctrl+Alt+Left",
        ),
        (
            Shortcut::new(Some(Modifiers::CONTROL | Modifiers::ALT), Code::ArrowRight),
            "next",
            "Ctrl+Alt+Right",
        ),
    ]
}

#[cfg(any(windows, target_os = "macos", target_os = "linux"))]
fn media_key_shortcuts() -> [(Shortcut, &'static str, &'static str); 3] {
    [
        (Shortcut::new(None, Code::MediaPlayPause), "toggle", "MediaPlayPause"),
        (Shortcut::new(None, Code::MediaTrackPrevious), "prev", "MediaTrackPrevious"),
        (Shortcut::new(None, Code::MediaTrackNext), "next", "MediaTrackNext"),
    ]
}

#[cfg(any(windows, target_os = "macos", target_os = "linux"))]
pub fn plugin<R: tauri::Runtime>() -> tauri::plugin::TauriPlugin<R> {
    tauri_plugin_global_shortcut::Builder::new()
        .with_handler(|app, shortcut, event| {
            if event.state != ShortcutState::Pressed {
                return;
            }
            for (target, action, _) in combo_shortcuts()
                .into_iter()
                .chain(media_key_shortcuts().into_iter())
            {
                if *shortcut == target {
                    let _ = app.emit(GLOBAL_SHORTCUT_EVENT, action);
                    return;
                }
            }
        })
        .build()
}

#[tauri::command]
pub fn set_global_shortcuts(
    app: AppHandle,
    enabled: bool,
    media_keys: bool,
) -> Result<ShortcutSyncResult, String> {
    #[cfg(any(windows, target_os = "macos", target_os = "linux"))]
    {
        let manager = app.global_shortcut();
        let mut registered = Vec::new();
        let mut warnings = Vec::new();

        for (shortcut, _, label) in combo_shortcuts() {
            if enabled {
                if manager.is_registered(shortcut) {
                    registered.push(label.to_owned());
                } else if let Err(err) = manager.register(shortcut) {
                    warnings.push(format!("{label} 注册失败（可能已被其他程序占用）：{err}"));
                } else {
                    registered.push(label.to_owned());
                }
            } else if manager.is_registered(shortcut) {
                let _ = manager.unregister(shortcut);
            }
        }

        for (shortcut, _, label) in media_key_shortcuts() {
            if media_keys {
                if manager.is_registered(shortcut) {
                    registered.push(label.to_owned());
                } else if let Err(err) = manager.register(shortcut) {
                    // System SMTC/MPRIS often handles media keys directly; treat grab conflict as non-fatal.
                    warnings.push(format!("{label} 未独占注册（由系统媒体控制接管）：{err}"));
                } else {
                    registered.push(label.to_owned());
                }
            } else if manager.is_registered(shortcut) {
                let _ = manager.unregister(shortcut);
            }
        }

        Ok(ShortcutSyncResult {
            registered,
            warnings,
        })
    }

    #[cfg(not(any(windows, target_os = "macos", target_os = "linux")))]
    {
        let _ = (app, enabled, media_keys);
        Ok(ShortcutSyncResult {
            registered: Vec::new(),
            warnings: vec!["当前平台不支持全局快捷键".to_owned()],
        })
    }
}
