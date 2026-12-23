use tauri::image::Image;
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter};

const TRAY_ICON_01: &[u8] = include_bytes!("../../icons/tray/icon-01.png");
const TRAY_ICON_04: &[u8] = include_bytes!("../../icons/tray/icon-04.png");
const TRAY_ICON_10: &[u8] = include_bytes!("../../icons/tray/icon-10.png");

pub fn normalize_tray_icon(id: &str) -> &'static str {
    match id.trim() {
        "01" => "01",
        "04" => "04",
        _ => "10",
    }
}

pub fn load_tray_icon(icon_id: &str) -> Result<Image<'static>, String> {
    let bytes = match normalize_tray_icon(icon_id) {
        "01" => TRAY_ICON_01,
        "04" => TRAY_ICON_04,
        _ => TRAY_ICON_10,
    };
    Image::from_bytes(bytes).map_err(|e| format!("解析托盘图标失败: {}", e))
}

pub fn setup_tray(app: &AppHandle, icon_id: &str) -> Result<(), String> {
    let icon = match load_tray_icon(icon_id) {
        Ok(img) => img,
        Err(e) => {
            crate::diag::log("tray", &format!("load custom tray icon failed: {}", e));
            app.default_window_icon()
                .cloned()
                .ok_or_else(|| "未找到默认托盘图标".to_string())?
        }
    };

    TrayIconBuilder::with_id("main-tray")
        .icon(icon)
        .tooltip("柴音音 · 桌面音频点唱机")
        .on_tray_icon_event(|tray, event| match event {
            TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } => {
                // 切勿在 Win32 托盘主线程回调中同步创建 WebView2 窗口，否则会触发 STA 消息循环死锁
                let app = tray.app_handle().clone();
                tauri::async_runtime::spawn(async move {
                    crate::diag::log("tray", "left-click toggle_panel");
                    crate::window::hide_tray_menu(&app);
                    crate::window::toggle_panel_visibility(&app);
                });
            }
            TrayIconEvent::Click {
                button: MouseButton::Right,
                button_state: MouseButtonState::Up,
                position,
                ..
            } => {
                let app = tray.app_handle().clone();
                let px = position.x;
                let py = position.y;
                tauri::async_runtime::spawn(async move {
                    crate::window::toggle_tray_menu_at(&app, px, py);
                });
            }
            _ => {}
        })
        .build(app)
        .map_err(|e| format!("创建系统托盘失败: {}", e))?;

    Ok(())
}

pub fn set_tray_icon(app: &AppHandle, icon_id: &str) -> Result<String, String> {
    let normalized = normalize_tray_icon(icon_id);
    let icon = load_tray_icon(normalized)?;
    if let Some(tray) = app.tray_by_id("main-tray") {
        tray.set_icon(Some(icon))
            .map_err(|e| format!("更新托盘图标失败: {}", e))?;
    }
    let _ = app.emit("tray:icon-changed", normalized);
    crate::diag::log("tray", &format!("tray icon changed to {}", normalized));
    Ok(normalized.to_string())
}

pub fn set_tray_visible(app: &AppHandle, visible: bool, icon_id: &str) -> Result<(), String> {
    if visible {
        if let Some(tray) = app.tray_by_id("main-tray") {
            if let Ok(icon) = load_tray_icon(icon_id) {
                let _ = tray.set_icon(Some(icon));
            }
            tray.set_visible(true)
                .map_err(|e| format!("显示托盘图标失败: {}", e))?;
        } else {
            setup_tray(app, icon_id)?;
        }
    } else if let Some(tray) = app.tray_by_id("main-tray") {
        tray.set_visible(false)
            .map_err(|e| format!("隐藏托盘图标失败: {}", e))?;
    }
    let _ = app.emit("tray:visibility-changed", visible);
    crate::diag::log("tray", &format!("tray visibility changed to {}", visible));
    Ok(())
}

pub fn sync_tray_checks(app: &AppHandle, autostart: bool) {
    let _ = app.emit("tray-menu:autostart-changed", autostart);
}
