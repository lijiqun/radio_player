use crate::AppState;
use tauri::menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem, Submenu};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager};

pub struct TrayHandles {
    pub engine_auto: CheckMenuItem<tauri::Wry>,
    pub engine_stream: CheckMenuItem<tauri::Wry>,
    pub engine_iframe: CheckMenuItem<tauri::Wry>,
    pub autostart: CheckMenuItem<tauri::Wry>,
}

pub fn setup_tray(app: &AppHandle, engine_mode: &str, autostart_enabled: bool) -> Result<TrayHandles, String> {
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

    let play_pause = MenuItem::with_id(app, "play_pause", "播放 / 暂停", true, None::<&str>)
        .map_err(|e| e.to_string())?;
    let next_track = MenuItem::with_id(app, "next_track", "下一曲", true, None::<&str>)
        .map_err(|e| e.to_string())?;
    let sep2 = PredefinedMenuItem::separator(app).map_err(|e| e.to_string())?;

    let engine_auto = CheckMenuItem::with_id(app, "engine_auto", "自动双保险（推荐）", true, engine_mode == "auto", None::<&str>)
        .map_err(|e| e.to_string())?;
    let engine_stream = CheckMenuItem::with_id(app, "engine_stream", "纯音频流（yt-dlp）", true, engine_mode == "stream", None::<&str>)
        .map_err(|e| e.to_string())?;
    let engine_iframe = CheckMenuItem::with_id(app, "engine_iframe", "内嵌兼容（IFrame）", true, engine_mode == "iframe", None::<&str>)
        .map_err(|e| e.to_string())?;
    let engine_sub = Submenu::with_items(app, "播放引擎", true, &[&engine_auto, &engine_stream, &engine_iframe])
        .map_err(|e| e.to_string())?;

    let proxy_settings = MenuItem::with_id(app, "proxy_settings", "网络代理与设置", true, None::<&str>)
        .map_err(|e| e.to_string())?;
    let youtube_login = MenuItem::with_id(app, "youtube_login", "登录 YouTube 账号", true, None::<&str>)
        .map_err(|e| e.to_string())?;
    let update_ytdlp = MenuItem::with_id(app, "update_ytdlp", "更新音频引擎 (yt-dlp)", true, None::<&str>)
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
            &engine_sub,
            &proxy_settings,
            &youtube_login,
            &update_ytdlp,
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
                "engine_auto" | "engine_stream" | "engine_iframe" => {
                    let mode = match id {
                        "engine_stream" => "stream",
                        "engine_iframe" => "iframe",
                        _ => "auto",
                    };
                    let app_clone = app.clone();
                    let mode_owned = mode.to_string();
                    tauri::async_runtime::spawn(async move {
                        let st = app_clone.state::<AppState>();
                        {
                            let mut guard = st.persisted.lock().await;
                            guard.settings.engine_mode = mode_owned.clone();
                            let _ = crate::storage::save_state_atomic(&st.state_path, &guard);
                        }
                        sync_tray_checks(&app_clone, &mode_owned, None);
                        let _ = app_clone.emit("settings:engine-changed", &mode_owned);
                        let label = match mode_owned.as_str() {
                            "stream" => "纯音频流",
                            "iframe" => "内嵌兼容",
                            _ => "自动双保险",
                        };
                        let _ = app_clone.emit(
                            "toast:notify",
                            serde_json::json!({ "msg": format!("播放引擎已切换为：{}", label), "level": "info" }),
                        );
                    });
                }
                "proxy_settings" => {
                    crate::window::show_panel_for_settings(app);
                }
                "youtube_login" => {
                    let _ = crate::engine::web_player::open_login_window(app);
                }
                "update_ytdlp" => {
                    let app_clone = app.clone();
                    tauri::async_runtime::spawn(async move {
                        let _ = app_clone.emit(
                            "toast:notify",
                            serde_json::json!({ "msg": "正在检查并更新 yt-dlp 引擎…", "level": "info" }),
                        );
                        let st = app_clone.state::<AppState>();
                        let proxy = {
                            let guard = st.persisted.lock().await;
                            crate::youtube::client::resolve_effective_proxy(&guard.settings)
                        };
                        match crate::engine::ytdlp::update_ytdlp(&st.app_data_dir, proxy.as_deref()).await {
                            Ok(status) => {
                                let v = status.version.clone().unwrap_or_else(|| "最新".to_string());
                                let _ = app_clone.emit("ytdlp:status-changed", &status);
                                let _ = app_clone.emit(
                                    "toast:notify",
                                    serde_json::json!({ "msg": format!("yt-dlp 已更新至 {}", v), "level": "success" }),
                                );
                            }
                            Err(e) => {
                                let _ = app_clone.emit(
                                    "toast:notify",
                                    serde_json::json!({ "msg": format!("yt-dlp 更新失败：{}", e), "level": "error" }),
                                );
                            }
                        }
                    });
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
                        sync_tray_checks(&app_clone, "", Some(next_val));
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

    Ok(TrayHandles {
        engine_auto,
        engine_stream,
        engine_iframe,
        autostart,
    })
}

pub fn sync_tray_checks(app: &AppHandle, engine_mode: &str, autostart: Option<bool>) {
    let st = app.state::<AppState>();
    let guard = st.tray.lock().unwrap();
    if let Some(ref handles) = *guard {
        if !engine_mode.is_empty() {
            let _ = handles.engine_auto.set_checked(engine_mode == "auto");
            let _ = handles.engine_stream.set_checked(engine_mode == "stream");
            let _ = handles.engine_iframe.set_checked(engine_mode == "iframe");
        }
        if let Some(as_val) = autostart {
            let _ = handles.autostart.set_checked(as_val);
        }
    }
}
