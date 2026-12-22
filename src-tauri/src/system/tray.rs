use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter};

pub fn setup_tray(app: &AppHandle) -> Result<(), String> {
    let icon = app
        .default_window_icon()
        .cloned()
        .ok_or_else(|| "未找到默认托盘图标".to_string())?;

    TrayIconBuilder::with_id("main-tray")
        .icon(icon)
        .tooltip("YouTube 音频点唱机 · 柴音音")
        .on_tray_icon_event(|tray, event| match event {
            TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } => {
                let app = tray.app_handle();
                crate::diag::log("tray", "left-click toggle_panel");
                crate::window::hide_tray_menu(app);
                crate::window::toggle_panel_visibility(app);
            }
            TrayIconEvent::Click {
                button: MouseButton::Right,
                button_state: MouseButtonState::Up,
                position,
                ..
            } => {
                let app = tray.app_handle();
                crate::window::toggle_tray_menu_at(app, position.x, position.y);
            }
            _ => {}
        })
        .build(app)
        .map_err(|e| format!("创建系统托盘失败: {}", e))?;

    Ok(())
}

pub fn sync_tray_checks(app: &AppHandle, autostart: bool) {
    let _ = app.emit("tray-menu:autostart-changed", autostart);
}
