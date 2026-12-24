use crate::models::AppSettings;
use tauri::{AppHandle, Emitter};
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut, ShortcutState};

/// 逐个独立注册全局热键，避免单个组合被其他软件占用时连累其余热键失效：
/// - Alt+P：轮流切换桌宠形态与显隐（大柴犬 → 小图标 → 隐藏 → 显示）
/// - Ctrl+Alt+J：打开 / 收起主面板
/// - Ctrl+Alt+Space：播放 / 暂停
/// - Ctrl+Alt+N：切换选集列表下一集
/// （避让与 AGY 冲突的 Alt+M / Ctrl+Alt+M 及与网易云音乐冲突的 Ctrl+Alt+P）
pub fn register_global_shortcuts(app: &AppHandle) -> Result<(), String> {
    let sc_pet = Shortcut::new(Some(Modifiers::ALT), Code::KeyP);
    let sc_panel = Shortcut::new(Some(Modifiers::CONTROL | Modifiers::ALT), Code::KeyJ);
    let sc_toggle = Shortcut::new(Some(Modifiers::CONTROL | Modifiers::ALT), Code::Space);
    let sc_next = Shortcut::new(Some(Modifiers::CONTROL | Modifiers::ALT), Code::KeyN);

    let mut errors: Vec<String> = Vec::new();
    let gs = app.global_shortcut();

    if let Err(e) = gs.on_shortcut(sc_pet, move |handle, _shortcut, event| {
        if event.state() == ShortcutState::Pressed {
            let app = handle.clone();
            tauri::async_runtime::spawn(async move {
                crate::diag::log("hotkey", "Alt+P cycle_pet_mode");
                crate::window::cycle_pet_mode(app).await;
            });
        }
    }) {
        let msg = format!("Alt+P: {}", e);
        crate::diag::log("hotkey", &format!("register failed {}", msg));
        errors.push(msg);
    }

    if let Err(e) = gs.on_shortcut(sc_panel, move |handle, _shortcut, event| {
        if event.state() == ShortcutState::Pressed {
            // 切勿在全局热键回调线程同步创建 WebView2 窗口，否则可能触发 Windows STA 死锁
            let app = handle.clone();
            tauri::async_runtime::spawn(async move {
                crate::diag::log("hotkey", "Ctrl+Alt+J toggle_panel_visibility");
                crate::window::hide_tray_menu(&app);
                crate::window::toggle_panel_visibility(&app);
            });
        }
    }) {
        let msg = format!("Ctrl+Alt+J: {}", e);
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
            crate::diag::log("hotkey", "Ctrl+Alt+N next_episode");
            let _ = handle.emit("player:media-command", "next_episode");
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
