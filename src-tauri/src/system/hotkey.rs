use crate::models::AppSettings;
use crate::window::{show_panel_for_search, toggle_pet_visibility};
use tauri::AppHandle;
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut, ShortcutState};

/// 仅注册已拍板的两个全局热键：Alt+M（唤起搜索）、Alt+P（显隐桌宠）
/// 严禁将 Space / Ctrl+→ 注册为全局热键，以免劫持系统打字与光标移动
pub fn register_global_shortcuts(app: &AppHandle) -> Result<(), String> {
    let sc_search = Shortcut::new(Some(Modifiers::ALT), Code::KeyM);
    let sc_pet = Shortcut::new(Some(Modifiers::ALT), Code::KeyP);

    app.global_shortcut()
        .on_shortcuts([sc_search, sc_pet], move |handle, shortcut, event| {
            if event.state() != ShortcutState::Pressed {
                return;
            }
            if shortcut == &sc_search {
                crate::diag::log("hotkey", "Alt+M show_panel_for_search");
                show_panel_for_search(handle);
            } else if shortcut == &sc_pet {
                crate::diag::log("hotkey", "Alt+P toggle_pet_visibility");
                toggle_pet_visibility(handle);
            }
        })
        .map_err(|e| format!("注册全局热键失败: {}", e))?;

    Ok(())
}

pub fn apply_autostart(app: &AppHandle, enabled: bool) -> Result<(), String> {
    use tauri_plugin_autostart::ManagerExt;
    let mgr = app.autolaunch();
    if enabled {
        mgr.enable().map_err(|e| format!("开启开机自启失败: {}", e))?;
    } else {
        let _ = mgr.disable();
    }
    Ok(())
}

pub fn sync_settings_autostart(app: &AppHandle, settings: &AppSettings) {
    let _ = apply_autostart(app, settings.autostart);
}
