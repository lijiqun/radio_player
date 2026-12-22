mod commands;
mod diag;
mod engine;
mod models;
mod storage;
mod system;
mod window;
mod youtube;

use engine::local_server::StreamRegistry;
use models::{PersistedState, PlaybackSnapshot, SearchCtx};
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use system::smtc::SmtcController;
use system::tray::TrayHandles;
use tauri::{Manager, WindowEvent};
use tokio::sync::Mutex as AsyncMutex;

pub struct AppState {
    pub app_data_dir: PathBuf,
    pub state_path: PathBuf,
    pub local_port: u16,
    pub persisted: AsyncMutex<PersistedState>,
    pub search_ctx: AsyncMutex<SearchCtx>,
    pub channel_id_cache: AsyncMutex<HashMap<String, String>>,
    pub playback: AsyncMutex<PlaybackSnapshot>,
    pub stream_registry: StreamRegistry,
    pub tray: Mutex<Option<TrayHandles>>,
    pub last_panel_blur_ms: Mutex<u64>,
    pub last_panel_show_ms: Mutex<u64>,
    pub is_exiting: AtomicBool,
    pub smtc: SmtcController,
}

/// 干净退出全部窗口（避免 yt_web CloseRequested 拦截导致托盘退出失效）
pub fn exit_app_cleanly(app: &tauri::AppHandle) {
    diag::log("app", "exit_app_cleanly requested");
    if let Some(st) = app.try_state::<AppState>() {
        st.is_exiting.store(true, Ordering::SeqCst);
    }
    let _ = engine::web_player::send_cmd(app, "stop", None);
    for label in ["hud", "panel", "yt_web", "pet"] {
        if let Some(win) = app.get_webview_window(label) {
            let _ = win.close();
        }
    }
    app.exit(0);
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let stream_registry = StreamRegistry::default();
    let rt = tokio::runtime::Runtime::new().expect("创建 Tokio 运行时失败");
    let local_port = rt
        .block_on(engine::local_server::start_local_server(
            stream_registry.clone(),
        ))
        .expect("启动本地 127.0.0.1 兜底服务失败");
    // 保持 runtime 存活在后台线程上供本地服务监听
    std::mem::forget(rt);

    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            Some(vec![]),
        ))
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .setup(move |app| {
            // 1. 解析数据目录、初始化轻量启动诊断日志并读取持久化状态
            let app_data_dir = app
                .path()
                .app_data_dir()
                .unwrap_or_else(|_| PathBuf::from("."));
            diag::init(&app_data_dir);
            diag::log("setup", &format!("local_server port={}", local_port));

            let state_path = storage::state_file_path(&app_data_dir);
            let persisted = storage::load_state_from_path(&state_path);

            let pet_x = persisted.settings.pet_x;
            let pet_y = persisted.settings.pet_y;
            let pet_docked = persisted.settings.pet_edge_docked;
            let engine_mode = persisted.settings.engine_mode.clone();
            let autostart = persisted.settings.autostart;
            let settings_snapshot = persisted.settings.clone();

            // 2. 在创建任何 Webview 窗口前立即注册 AppState，彻底杜绝 IPC 竞态
            app.manage(AppState {
                app_data_dir,
                state_path,
                local_port,
                persisted: AsyncMutex::new(persisted),
                search_ctx: AsyncMutex::new(SearchCtx::default()),
                channel_id_cache: AsyncMutex::new(HashMap::new()),
                playback: AsyncMutex::new(PlaybackSnapshot::default()),
                stream_registry: stream_registry.clone(),
                tray: Mutex::new(None),
                last_panel_blur_ms: Mutex::new(0),
                last_panel_show_ms: Mutex::new(0),
                is_exiting: AtomicBool::new(false),
                smtc: SmtcController::empty(),
            });
            diag::log("setup", "AppState managed");

            // 3. 按顺序程序化创建 pet / panel / hud 与预创建的隐藏 yt_web 窗口（消除运行期死锁）
            window::create_app_windows(app.handle(), pet_x, pet_y, pet_docked);
            engine::web_player::init_hidden_window(app.handle());

            // 4. 同步开机自启
            system::hotkey::sync_settings_autostart(app.handle(), &settings_snapshot);

            // 5. 创建系统托盘
            match system::tray::setup_tray(app.handle(), &engine_mode, autostart) {
                Ok(handles) => {
                    let st = app.state::<AppState>();
                    *st.tray.lock().unwrap() = Some(handles);
                    diag::log("setup", "tray initialized");
                }
                Err(e) => {
                    diag::log("setup", &format!("tray init failed: {}", e));
                }
            }

            // 6. 注册全局热键（仅 Alt+M / Alt+P）
            match system::hotkey::register_global_shortcuts(app.handle()) {
                Ok(()) => diag::log("setup", "global shortcuts registered"),
                Err(e) => diag::log("setup", &format!("global shortcuts failed: {}", e)),
            }

            // 7. 最后初始化 Windows SMTC（失败仅记日志，绝不阻塞窗口显示）
            match app.state::<AppState>().smtc.init_for_app(app.handle()) {
                Ok(()) => diag::log("setup", "smtc initialized"),
                Err(e) => diag::log("setup", &format!("smtc init failed: {}", e)),
            }

            // 8. 后台静默预热 yt-dlp（延迟 1.5s，避免影响首帧启动速度）
            let prewarm_app = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                tokio::time::sleep(std::time::Duration::from_millis(1500)).await;
                let st = prewarm_app.state::<AppState>();
                let (mode, proxy) = {
                    let guard = st.persisted.lock().await;
                    (
                        guard.settings.engine_mode.clone(),
                        youtube::client::resolve_effective_proxy(&guard.settings),
                    )
                };
                if mode != "iframe" && engine::ytdlp::find_ytdlp(&st.app_data_dir).is_none() {
                    let _ = engine::ytdlp::ensure_ytdlp_ready(
                        &prewarm_app,
                        &st.app_data_dir,
                        proxy.as_deref(),
                        false,
                    )
                    .await;
                }
                let auto_cookie_path = engine::ytdlp::auto_cookies_file_path(&st.app_data_dir);
                let _ = engine::web_player::sync_youtube_cookies_to_file(
                    &prewarm_app,
                    &auto_cookie_path,
                );
            });

            Ok(())
        })
        .on_window_event(|win, event| {
            // yt_web 登录/播放窗口仅在非退出态拦截关闭改为隐藏，保留登录态与后台播放
            if win.label() == "yt_web" {
                if let WindowEvent::CloseRequested { api, .. } = event {
                    let exiting = win
                        .app_handle()
                        .try_state::<AppState>()
                        .map(|st| st.is_exiting.load(Ordering::SeqCst))
                        .unwrap_or(false);
                    if !exiting {
                        api.prevent_close();
                        if let Some(st) = win.app_handle().try_state::<AppState>() {
                            let _ = engine::web_player::sync_youtube_cookies_to_file(
                                win.app_handle(),
                                &engine::ytdlp::auto_cookies_file_path(&st.app_data_dir),
                            );
                            engine::ytdlp::clear_bot_block_cache();
                        }
                        if let Some(wv) = win.app_handle().get_webview_window("yt_web") {
                            let is_watch = wv
                                .url()
                                .map(|u| u.as_str().contains("/watch"))
                                .unwrap_or(false);
                            if is_watch {
                                engine::web_player::park_background(&wv);
                            } else {
                                engine::web_player::suspend_idle(&wv);
                            }
                        }
                    }
                }
                return;
            }
            // 仅主面板失焦自动收起，不影响桌宠常驻与后台播放
            if win.label() == "panel" {
                if let WindowEvent::Focused(false) = event {
                    let app = win.app_handle();
                    let Some(st) = app.try_state::<AppState>() else {
                        return;
                    };
                    let now = window::now_ms();
                    let last_show = *st.last_panel_show_ms.lock().unwrap();
                    // 400ms 宽限期：防止点击托盘/右键菜单/热键切焦点瞬间把刚弹出的面板秒杀隐藏
                    if now.saturating_sub(last_show) < 400 {
                        diag::log("panel", "ignore blur within 400ms show grace window");
                        return;
                    }
                    *st.last_panel_blur_ms.lock().unwrap() = now;
                    window::hide_panel(app);
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            commands::get_bootstrap_state,
            commands::get_playback_snapshot,
            commands::sync_playback_snapshot,
            commands::search_videos,
            commands::search_more,
            commands::search_suggest,
            commands::get_video_detail,
            commands::get_author_videos,
            commands::batch_fill_durations,
            commands::resolve_audio_stream,
            commands::check_ytdlp_status,
            commands::update_ytdlp,
            commands::test_proxy,
            commands::save_queue,
            commands::save_favorites,
            commands::save_progress,
            commands::clear_all_progress,
            commands::save_search_history,
            commands::save_last_session,
            commands::save_settings,
            commands::export_backup,
            commands::import_backup,
            commands::toggle_panel,
            commands::hide_panel,
            commands::resize_and_anchor_panel,
            commands::show_hud,
            commands::hide_hud,
            commands::get_pet_drag_origin,
            commands::expand_pet_for_drag,
            commands::move_pet_window,
            commands::finish_pet_drag,
            commands::set_pet_edge_dock,
            commands::web_player_load,
            commands::web_player_cmd,
            commands::open_youtube_login,
            commands::save_ytdlp_cookies,
            commands::clear_ytdlp_cookies,
            commands::log_frontend_diag,
            commands::quit_app,
        ])
        .run(tauri::generate_context!())
        .expect("启动 YouTube 音频点唱机失败");
}
