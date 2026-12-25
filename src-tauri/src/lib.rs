mod bilibili;
mod commands;
mod diag;
mod engine;
mod models;
mod recommend;
mod sources;
mod storage;
mod system;
mod window;
mod youtube;

use models::{PersistedState, PlaybackSnapshot, SearchCtx};
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Mutex;
use system::smtc::SmtcController;
use tauri::{Emitter, Manager, WindowEvent};
use tokio::sync::Mutex as AsyncMutex;

pub struct AppState {
    pub app_data_dir: PathBuf,
    pub state_path: PathBuf,
    pub persisted: AsyncMutex<PersistedState>,
    pub search_ctx: AsyncMutex<SearchCtx>,
    pub bili_session: AsyncMutex<bilibili::BiliSession>,
    pub channel_id_cache: AsyncMutex<HashMap<String, String>>,
    pub audio_proxy: engine::audio_proxy::AudioProxyRegistry,
    pub audio_proxy_port: u16,
    pub playback: AsyncMutex<PlaybackSnapshot>,
    pub last_panel_blur_ms: Mutex<u64>,
    pub last_panel_show_ms: Mutex<u64>,
    pub last_tray_blur_ms: Mutex<u64>,
    pub last_tray_show_ms: Mutex<u64>,
    pub suppress_panel_blur: AtomicBool,
    pub suppress_panel_blur_until_ms: AtomicU64,
    pub is_exiting: AtomicBool,
    pub smtc: SmtcController,
}

pub(crate) fn should_ignore_panel_blur(
    dialog_open: bool,
    now_ms: u64,
    last_show_ms: u64,
    suppress_until_ms: u64,
) -> bool {
    dialog_open || now_ms < suppress_until_ms || now_ms.saturating_sub(last_show_ms) < 500
}

/// 干净退出全部窗口（避免 yt_web CloseRequested 拦截导致托盘退出失效）
pub fn exit_app_cleanly(app: &tauri::AppHandle) {
    diag::log("app", "exit_app_cleanly requested");
    if let Some(st) = app.try_state::<AppState>() {
        st.is_exiting.store(true, Ordering::SeqCst);
        st.smtc.disable();
        // 退出前尽量原子落盘当前播放位置（使用 try_lock 防阻塞退出）
        if let (Ok(snap), Ok(mut persisted)) = (st.playback.try_lock(), st.persisted.try_lock()) {
            if let Some(item) = snap.item.as_ref() {
                let sec = snap.current_time.max(0.0).floor() as u64;
                let is_col = snap.episodes.len() >= 2
                    || snap.active_episode_page > 1
                    || (!snap.active_episode_video_id.is_empty()
                        && snap.active_episode_video_id != item.video_id);
                if is_col {
                    let ep_vid = if snap.active_episode_video_id.is_empty() {
                        item.video_id.clone()
                    } else {
                        snap.active_episode_video_id.clone()
                    };
                    let ep_page = snap.active_episode_page.max(1);
                    let ep_match = snap
                        .episodes
                        .iter()
                        .find(|e| e.video_id == ep_vid && e.page == ep_page);
                    let ep_title = ep_match.map(|e| e.title.clone()).unwrap_or_default();
                    let ep_dur = ep_match
                        .map(|e| e.duration)
                        .unwrap_or(0)
                        .max(snap.duration.max(0.0).floor() as u64);
                    // 与前端规则对齐：仅分集时长 > 10 分钟（> 600 秒）才记录分集秒数
                    let remember_sec = ep_dur > 600 && sec >= 3;
                    let saved_sec = if remember_sec { sec } else { 0 };
                    let cp = models::CollectionProgress {
                        video_id: ep_vid.clone(),
                        page: ep_page,
                        seconds: saved_sec,
                        title: ep_title,
                        updated_at: window::now_ms(),
                    };
                    if remember_sec {
                        let ep_key = format!("{}#p{}", ep_vid, ep_page);
                        storage::set_progress(&mut persisted, &ep_key, sec);
                    }
                    storage::set_collection_progress(&mut persisted, &item.video_id, Some(cp));
                    let _ = storage::save_state_atomic(&st.state_path, &persisted);
                } else if sec >= 3 {
                    storage::set_progress(&mut persisted, &item.video_id, sec);
                    let _ = storage::save_state_atomic(&st.state_path, &persisted);
                }
            }
        }
    }
    let _ = engine::web_player::send_cmd(app, "stop", None);
    for label in ["auth_web", "tray_menu", "hud", "panel", "yt_web", "pet"] {
        if let Some(win) = app.get_webview_window(label) {
            let _ = win.destroy();
        }
    }
    app.exit(0);
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            // 禁止在 Win32 WM_COPYDATA 回调线程同步创建 WebView2（防 STA 死锁），改用异步任务派发
            let handle = app.clone();
            tauri::async_runtime::spawn(async move {
                diag::log("app", "second instance detected; focusing existing instance");
                if let Some(pet) = handle.get_webview_window("pet") {
                    let _ = pet.unminimize();
                    let _ = pet.show();
                    let _ = pet.set_always_on_top(true);
                }
                window::present_panel(&handle);
            });
        }))
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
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

            let state_path = storage::state_file_path(&app_data_dir);
            let mut persisted = storage::load_state_from_path(&state_path);
            if storage::repair_persisted_state(&mut persisted) {
                let _ = storage::save_state_atomic(&state_path, &persisted);
                diag::log("setup", "repaired legacy podcast entries in state.json");
            }

            let pet_x = persisted.settings.pet_x;
            let pet_y = persisted.settings.pet_y;
            let pet_docked = persisted.settings.pet_edge_docked;
            let pet_style = persisted.settings.pet_style.clone();
            let tray_icon = persisted.settings.tray_icon.clone();
            let show_tray_icon = persisted.settings.show_tray_icon;
            let settings_snapshot = persisted.settings.clone();

            // 1.5 启动本地零依赖纯音频 Range 代理（专供 B站纯音频 DASH 流，彻底免除 B站 WebView2 渲染）
            let audio_proxy = engine::audio_proxy::AudioProxyRegistry::new();
            let audio_proxy_port =
                match tauri::async_runtime::block_on(engine::audio_proxy::start_audio_proxy(
                    audio_proxy.clone(),
                )) {
                    Ok(p) => {
                        diag::log("setup", &format!("audio proxy listening on 127.0.0.1:{}", p));
                        p
                    }
                    Err(e) => {
                        diag::log("setup", &format!("audio proxy start failed: {}", e));
                        0
                    }
                };

            // 2. 在创建任何 Webview 窗口前立即注册 AppState，彻底杜绝 IPC 竞态
            app.manage(AppState {
                app_data_dir,
                state_path,
                persisted: AsyncMutex::new(persisted),
                search_ctx: AsyncMutex::new(SearchCtx::default()),
                bili_session: AsyncMutex::new(bilibili::BiliSession::default()),
                channel_id_cache: AsyncMutex::new(HashMap::new()),
                audio_proxy,
                audio_proxy_port,
                playback: AsyncMutex::new(PlaybackSnapshot::default()),
                last_panel_blur_ms: Mutex::new(0),
                last_panel_show_ms: Mutex::new(0),
                last_tray_blur_ms: Mutex::new(0),
                last_tray_show_ms: Mutex::new(0),
                suppress_panel_blur: AtomicBool::new(false),
                suppress_panel_blur_until_ms: AtomicU64::new(0),
                is_exiting: AtomicBool::new(false),
                smtc: SmtcController::empty(),
            });
            diag::log("setup", "AppState managed");

            // 3. 按顺序程序化创建 pet / panel / hud / tray_menu（yt_web 改为按需创建，零开机空闲 WebView2）
            window::create_app_windows(app.handle(), pet_x, pet_y, pet_docked, &pet_style);

            // 4. 同步开机自启
            system::hotkey::sync_settings_autostart(app.handle(), &settings_snapshot);

            // 5. 按用户设置初始化系统托盘（默认隐藏通知栏图标，仅保留桌面宠物；可在右键菜单随时开关）
            if show_tray_icon {
                match system::tray::setup_tray(app.handle(), &tray_icon) {
                    Ok(()) => {
                        diag::log("setup", "tray initialized");
                    }
                    Err(e) => {
                        diag::log("setup", &format!("tray init failed: {}", e));
                    }
                }
            } else {
                diag::log("setup", "tray hidden by default (show_tray_icon=false)");
            }

            // 6. 注册全局热键（Alt+P 轮切形态与显隐 / Ctrl+Alt+J 主面板 / Ctrl+Alt+Space 播停 / Ctrl+Alt+N 选集下一集）
            match system::hotkey::register_global_shortcuts(app.handle()) {
                Ok(()) => diag::log("setup", "global shortcuts registered"),
                Err(e) => diag::log("setup", &format!("global shortcuts failed: {}", e)),
            }

            // 7. 仅在用户开启「锁屏媒体（SMTC）」时注册系统媒体控制（默认关闭，不向锁屏/音量浮层上报）
            if settings_snapshot.enable_smtc {
                match app.state::<AppState>().smtc.set_enabled(app.handle(), true) {
                    Ok(()) => diag::log("setup", "smtc enabled and initialized"),
                    Err(e) => diag::log("setup", &format!("smtc init failed: {}", e)),
                }
            } else {
                diag::log("setup", "smtc disabled by default (enable_smtc=false)");
            }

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
                        if let Some(wv) = win.app_handle().get_webview_window("yt_web") {
                            let is_playing_page = wv
                                .url()
                                .map(|u| {
                                    let s = u.as_str();
                                    s.contains("/watch") || s.contains("/video/")
                                })
                                .unwrap_or(false);
                            if is_playing_page {
                                engine::web_player::park_background(&wv);
                            } else {
                                engine::web_player::destroy_player_window(&wv);
                            }
                        }
                    }
                }
                return;
            }
            // 仅主面板失焦自动收起，不影响桌宠常驻与后台播放
            if win.label() == "panel" {
                match event {
                    WindowEvent::Focused(false) => {
                        let app = win.app_handle();
                        let Some(st) = app.try_state::<AppState>() else {
                            return;
                        };
                        let dialog_open = st.suppress_panel_blur.load(Ordering::SeqCst);
                        let now = window::now_ms();
                        let last_show = *st.last_panel_show_ms.lock().unwrap();
                        let suppress_until = st.suppress_panel_blur_until_ms.load(Ordering::SeqCst);
                        if should_ignore_panel_blur(dialog_open, now, last_show, suppress_until) {
                            let reason = if dialog_open {
                                "dialog open"
                            } else if now < suppress_until {
                                "engine window transition grace window"
                            } else {
                                "500ms show grace window"
                            };
                            diag::log("panel", &format!("ignore blur ({})", reason));
                            return;
                        }
                        *st.last_panel_blur_ms.lock().unwrap() = now;
                        window::hide_panel(app);
                    }
                    WindowEvent::DragDrop(tauri::DragDropEvent::Drop { paths, .. }) => {
                        let app = win.app_handle().clone();
                        let dropped = paths.clone();
                        tauri::async_runtime::spawn(async move {
                            let Some(st) = app.try_state::<AppState>() else {
                                return;
                            };
                            if let Ok(res) = commands::merge_local_paths(&st, dropped).await {
                                let _ = app.emit("local:library-updated", &res);
                            }
                        });
                    }
                    _ => {}
                }
            }
            // 自定义托盘菜单失焦自动收起
            if win.label() == "tray_menu" {
                if let WindowEvent::Focused(false) = event {
                    let app = win.app_handle();
                    let Some(st) = app.try_state::<AppState>() else {
                        return;
                    };
                    let now = window::now_ms();
                    let last_show = *st.last_tray_show_ms.lock().unwrap();
                    if now.saturating_sub(last_show) < 260 {
                        return;
                    }
                    *st.last_tray_blur_ms.lock().unwrap() = now;
                    window::hide_tray_menu(app);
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
            commands::get_similar_videos,
            commands::batch_fill_durations,
            commands::test_proxy,
            commands::save_queue,
            commands::save_favorites,
            commands::save_playlists,
            commands::export_playlist_file,
            commands::import_playlist_file,
            commands::save_recent_history,
            commands::save_progress,
            commands::save_collection_progress,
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
            commands::hide_tray_menu,
            commands::open_tray_menu_at_cursor,
            commands::tray_menu_action,
            commands::get_pet_drag_origin,
            commands::expand_pet_for_drag,
            commands::move_pet_window,
            commands::finish_pet_drag,
            commands::set_pet_edge_dock,
            commands::resolve_bili_audio,
            commands::pick_local_files,
            commands::pick_local_folder,
            commands::import_local_paths,
            commands::remove_local_track,
            commands::remove_local_tracks,
            commands::check_local_missing,
            commands::prune_local_missing,
            commands::resolve_local_audio,
            commands::reveal_local_file,
            commands::clear_local_library,
            commands::get_podcast_overview,
            commands::get_podcast_feed_episodes,
            commands::resolve_xiaoyuzhou_episode,
            commands::subscribe_podcast_input,
            commands::refresh_podcasts,
            commands::clear_podcast_cache,
            commands::clear_podcast_feeds,
            commands::mark_podcast_feed_read,
            commands::save_podcast_played_ids,
            commands::mark_podcast_episode_played,
            commands::remove_podcast_feed,
            commands::pick_opml_file,
            commands::import_opml_feeds,
            commands::resolve_podcast_audio,
            commands::web_player_load,
            commands::web_player_cmd,
            commands::open_youtube_login,
            commands::open_bilibili_login,
            commands::open_data_dir,
            commands::log_frontend_diag,
            commands::quit_app,
        ])
        .run(tauri::generate_context!())
        .expect("启动柴音音失败");
}

#[cfg(test)]
mod tests {
    use super::should_ignore_panel_blur;

    #[test]
    fn panel_blur_guard_respects_dialog_engine_and_show_grace() {
        assert!(should_ignore_panel_blur(true, 10_000, 1_000, 0));
        assert!(should_ignore_panel_blur(false, 10_000, 1_000, 10_500));
        assert!(should_ignore_panel_blur(false, 1_400, 1_000, 0));
        assert!(!should_ignore_panel_blur(false, 10_000, 1_000, 10_000));
    }
}
