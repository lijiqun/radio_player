mod commands;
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
    pub smtc: SmtcController,
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let stream_registry = StreamRegistry::default();
    let rt = tokio::runtime::Runtime::new().expect("创建 Tokio 运行时失败");
    let local_port = rt
        .block_on(engine::local_server::start_local_server(stream_registry.clone()))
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
            let app_data_dir = app
                .path()
                .app_data_dir()
                .unwrap_or_else(|_| PathBuf::from("."));
            let state_path = storage::state_file_path(&app_data_dir);
            let persisted = storage::load_state_from_path(&state_path);

            let pet_x = persisted.settings.pet_x;
            let pet_y = persisted.settings.pet_y;
            let pet_docked = persisted.settings.pet_edge_docked;
            let engine_mode = persisted.settings.engine_mode.clone();
            let autostart = persisted.settings.autostart;
            let settings_snapshot = persisted.settings.clone();

            let smtc = system::smtc::init_smtc(app.handle());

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
                smtc,
            });

            window::position_pet_initial(app.handle(), pet_x, pet_y, pet_docked);
            system::hotkey::sync_settings_autostart(app.handle(), &settings_snapshot);

            if let Ok(handles) = system::tray::setup_tray(app.handle(), &engine_mode, autostart) {
                let st = app.state::<AppState>();
                *st.tray.lock().unwrap() = Some(handles);
            }
            let _ = system::hotkey::register_global_shortcuts(app.handle());

            Ok(())
        })
        .on_window_event(|win, event| {
            // 仅主面板失焦自动收起，不影响桌宠常驻与后台播放
            if win.label() == "panel" {
                if let WindowEvent::Focused(false) = event {
                    let app = win.app_handle();
                    let st = app.state::<AppState>();
                    *st.last_panel_blur_ms.lock().unwrap() = window::now_ms();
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
            commands::finish_pet_drag,
            commands::set_pet_edge_dock,
            commands::quit_app,
        ])
        .run(tauri::generate_context!())
        .expect("启动 YouTube 音频点唱机失败");
}
