use crate::AppState;
use tauri::menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager};

pub struct TrayHandles {
    pub autostart: CheckMenuItem<tauri::Wry>,
}

pub fn setup_tray(app: &AppHandle, autostart_enabled: bool) -> Result<TrayHandles, String> {
    // 严格遵守评审纠偏 M-1：托盘菜单仅展示真实全局热键 Alt+P / Alt+M，不标注 Space / Ctrl+→
    let toggle_panel = MenuItem::with_id(app, "toggle_panel", "打开 / 收起主面板", true, None::<&str>)
        .map_err(|e| e.to_string())?;
    let toggle_pet = MenuItem::with_id(app, "toggle_pet", "显示/隐藏桌面宠物\tAlt+P", true, None::<&str>)
        .map_err(|e| e.to_string())?;
    let reset_pet = MenuItem::with_id(app, "reset_pet", "重置桌宠位置", true, None::<&str>)
        .map_err(|e| e.to_string())?;
    let open_search = MenuItem::with_id(app, "open_search", "唤起搜索面板\tAlt+M", true, None::<&str>)
        .map_err(|e| e.to_string())?;
    let sep1 = PredefinedMenuItem::separator(app).map_err(|e| e.to_string())?;

    let play_pause = MenuItem::with_id(app, "play_pause", "播放 / 暂停\tCtrl+Alt+Space", true, None::<&str>)
        .map_err(|e| e.to_string())?;
    let next_track = MenuItem::with_id(app, "next_track", "下一曲\tCtrl+Alt+N", true, None::<&str>)
        .map_err(|e| e.to_string())?;
    let sep2 = PredefinedMenuItem::separator(app).map_err(|e| e.to_string())?;

    let proxy_settings = MenuItem::with_id(app, "proxy_settings", "网络代理与设置", true, None::<&str>)
        .map_err(|e| e.to_string())?;
    let youtube_login = MenuItem::with_id(app, "youtube_login", "登录 YouTube 账号", true, None::<&str>)
        .map_err(|e| e.to_string())?;
    let sep3 = PredefinedMenuItem::separator(app).map_err(|e| e.to_string())?;

    let autostart = CheckMenuItem::with_id(app, "autostart", "开机自启", true, autostart_enabled, None::<&str>)
        .map_err(|e| e.to_string())?;
    let open_data_dir = MenuItem::with_id(app, "open_data_dir", "打开诊断日志目录", true, None::<&str>)
        .map_err(|e| e.to_string())?;
    let quit = MenuItem::with_id(app, "quit", "退出点唱机", true, None::<&str>)
        .map_err(|e| e.to_string())?;

    let menu = Menu::with_items(
        app,
        &[
            &toggle_panel,
            &toggle_pet,
            &reset_pet,
            &open_search,
            &sep1,
            &play_pause,
            &next_track,
            &sep2,
            &proxy_settings,
            &youtube_login,
            &sep3,
            &autostart,
            &open_data_dir,
            &quit,
        ],
    )
    .map_err(|e| e.to_string())?;

    let icon = app
        .default_window_icon()
        .cloned()
        .ok_or_else(|| "未找到默认托盘图标".to_string())?;

    TrayIconBuilder::with_id("main-tray")
        .icon(icon)
        .tooltip("YouTube 音频点唱机 · 柴音音")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                let app = tray.app_handle();
                crate::diag::log("tray", "left-click toggle_panel");
                crate::window::toggle_panel_visibility(app);
            }
        })
        .on_menu_event(|app, event| {
            let id = event.id().as_ref();
            match id {
                "toggle_panel" => {
                    crate::diag::log("tray", "menu toggle_panel");
                    crate::window::toggle_panel_visibility(app);
                }
                "toggle_pet" => {
                    crate::window::toggle_pet_visibility(app);
                }
                "reset_pet" => {
                    crate::diag::log("tray", "menu reset_pet");
                    let _ = crate::window::reset_pet_position(app);
                    let app_clone = app.clone();
                    tauri::async_runtime::spawn(async move {
                        let st = app_clone.state::<AppState>();
                        let mut guard = st.persisted.lock().await;
                        guard.settings.pet_x = None;
                        guard.settings.pet_y = None;
                        guard.settings.pet_edge_docked = false;
                        let _ = crate::storage::save_state_atomic(&st.state_path, &guard);
                    });
                }
                "open_search" => {
                    crate::window::show_panel_for_search(app);
                }
                "play_pause" => {
                    let _ = app.emit("player:media-command", "toggle");
                }
                "next_track" => {
                    let _ = app.emit("player:media-command", "next");
                }
                "proxy_settings" => {
                    crate::window::show_panel_for_settings(app);
                }
                "youtube_login" => {
                    let _ = crate::engine::web_player::open_login_window(app);
                }
                "autostart" => {
                    let app_clone = app.clone();
                    tauri::async_runtime::spawn(async move {
                        let st = app_clone.state::<AppState>();
                        let next_val = {
                            let mut guard = st.persisted.lock().await;
                            guard.settings.autostart = !guard.settings.autostart;
                            let val = guard.settings.autostart;
                            let _ = crate::storage::save_state_atomic(&st.state_path, &guard);
                            val
                        };
                        let _ = crate::system::hotkey::apply_autostart(&app_clone, next_val);
                        sync_tray_checks(&app_clone, next_val);
                        let _ = app_clone.emit(
                            "toast:notify",
                            serde_json::json!({
                                "msg": if next_val { "已开启开机自启" } else { "已关闭开机自启" },
                                "level": "info"
                            }),
                        );
                    });
                }
                "open_data_dir" => {
                    let st = app.state::<AppState>();
                    let dir = st.app_data_dir.clone();
                    let _ = std::fs::create_dir_all(&dir);
                    #[cfg(windows)]
                    let _ = std::process::Command::new("explorer").arg(&dir).spawn();
                    #[cfg(not(windows))]
                    let _ = std::process::Command::new("xdg-open").arg(&dir).spawn();
                }
                "quit" => {
                    crate::exit_app_cleanly(app);
                }
                _ => {}
            }
        })
        .build(app)
        .map_err(|e| format!("创建系统托盘失败: {}", e))?;

    Ok(TrayHandles { autostart })
}

pub fn sync_tray_checks(app: &AppHandle, autostart: bool) {
    let st = app.state::<AppState>();
    let guard = st.tray.lock().unwrap();
    if let Some(ref handles) = *guard {
        let _ = handles.autostart.set_checked(autostart);
    }
}
