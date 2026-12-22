use crate::models::AppSettings;
use crate::window::{show_panel_for_search, toggle_pet_visibility};
use tauri::{AppHandle, Emitter};
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut, ShortcutState};

/// 逐个独立注册全局热键，避免单个组合被其他软件占用时连累其余热键失效：
/// - Alt+M：唤起搜索
/// - Alt+P：显隐桌宠
/// - Ctrl+Alt+Space：播放 / 暂停
/// - Ctrl+Alt+N：下一曲
pub fn register_global_shortcuts(app: &AppHandle) -> Result<(), String> {
    let sc_search = Shortcut::new(Some(Modifiers::ALT), Code::KeyM);
    let sc_pet = Shortcut::new(Some(Modifiers::ALT), Code::KeyP);
    let sc_toggle = Shortcut::new(Some(Modifiers::CONTROL | Modifiers::ALT), Code::Space);
    let sc_next = Shortcut::new(Some(Modifiers::CONTROL | Modifiers::ALT), Code::KeyN);

    let mut errors: Vec<String> = Vec::new();
    let gs = app.global_shortcut();

    if let Err(e) = gs.on_shortcut(sc_search, move |handle, _shortcut, event| {
        if event.state() == ShortcutState::Pressed {
            crate::diag::log("hotkey", "Alt+M show_panel_for_search");
            show_panel_for_search(handle);
        }
    }) {
        let msg = format!("Alt+M: {}", e);
        crate::diag::log("hotkey", &format!("register failed {}", msg));
        errors.push(msg);
    }

    if let Err(e) = gs.on_shortcut(sc_pet, move |handle, _shortcut, event| {
        if event.state() == ShortcutState::Pressed {
            crate::diag::log("hotkey", "Alt+P toggle_pet_visibility");
            toggle_pet_visibility(handle);
        }
    }) {
        let msg = format!("Alt+P: {}", e);
        crate::diag::log("hotkey", &format!("register failed {}", msg));
        errors.push(msg);
    }

    if let Err(e) = gs.on_shortcut(sc_toggle, move |handle, _shortcut, event| {
        if event.state() == ShortcutState::Pressed {
            crate::diag::log("hotkey", "Ctrl+Alt+Space toggle");
            let _ = handle.emit("player:media-command", "toggle");
        }
    }) {
        let msg = format!("Ctrl+Alt+Space: {}", e);
        crate::diag::log("hotkey", &format!("register failed {}", msg));
        errors.push(msg);
    }

    if let Err(e) = gs.on_shortcut(sc_next, move |handle, _shortcut, event| {
        if event.state() == ShortcutState::Pressed {
            crate::diag::log("hotkey", "Ctrl+Alt+N next");
            let _ = handle.emit("player:media-command", "next");
        }
    }) {
        let msg = format!("Ctrl+Alt+N: {}", e);
        crate::diag::log("hotkey", &format!("register failed {}", msg));
        errors.push(msg);
    }

    if errors.is_empty() {
        Ok(())
    } else {
        Err(format!("部分全局热键注册失败: {}", errors.join("; ")))
    }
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
