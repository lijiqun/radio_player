use crate::engine::ytdlp;
use crate::models::{
    AppSettings, BootstrapPayload, PlaybackSnapshot, ProxyTestResult, SearchResponse, Track,
    VideoDetail, YtdlpStatus,
};
use crate::storage;
use crate::window;
use crate::youtube::client::{build_http_client, resolve_effective_proxy};
use crate::youtube::{api_v3, parser, suggest};
use crate::AppState;
use serde_json::json;
use std::time::Instant;
use tauri::{AppHandle, Emitter, Manager, State};
use tokio::sync::Semaphore;

async fn fetch_html(url: &str, proxy_url: Option<&str>) -> Result<String, String> {
    let client = build_http_client(proxy_url, 20)?;
    let resp = client
        .get(url)
        .header("Cookie", "SOCS=CAI")
        .header("Accept-Language", "zh-CN,zh;q=0.9,en;q=0.8")
        .send()
        .await
        .map_err(|e| format!("网络错误（请检查代理或网络）: {}", e))?;
    if !resp.status().is_success() {
        return Err(format!("HTTP {}", resp.status().as_u16()));
    }
    resp.text()
        .await
        .map_err(|e| format!("读取页面失败: {}", e))
}

async fn search_scrape(state: &AppState, q: &str, proxy_url: Option<&str>) -> Result<SearchResponse, String> {
    let url = format!(
        "https://www.youtube.com/results?search_query={}&sp=EgIQAQ%3D%3D&hl=zh-CN&gl=US",
        urlencoding::encode(q)
    );
    let html = fetch_html(&url, proxy_url).await?;
    let data = parser::extract_initial_data(&html)
        .ok_or_else(|| "未找到 ytInitialData（可能遇到人机验证或网络受限）".to_string())?;
    let mut raws = Vec::new();
    parser::collect_video_renderers(&data, &mut raws, 0);
    let mut items = parser::map_video_renders(&raws);
    if items.is_empty() {
        return Err("解析到 0 个结果（可在设置中配置 API Key 兜底）".to_string());
    }
    items.truncate(20);

    let mut toks = Vec::new();
    parser::collect_continuations(&data, &mut toks, 0);
    let (api_key, client_ver) = parser::extract_innertube_credentials(&html);
    let token = toks.into_iter().next().unwrap_or_default();
    let has_more = !token.is_empty();

    {
        let mut ctx = state.search_ctx.lock().await;
        ctx.q = q.to_string();
        ctx.mode = "scrape".to_string();
        ctx.token = token;
        ctx.api_key = api_key;
        ctx.client_ver = client_ver;
        ctx.api_token.clear();
        ctx.done = !has_more;
    }

    Ok(SearchResponse {
        items,
        has_more,
        mode: "scrape".to_string(),
    })
}

async fn search_scrape_more(state: &AppState, proxy_url: Option<&str>) -> Result<SearchResponse, String> {
    let (api_key, client_ver, token) = {
        let ctx = state.search_ctx.lock().await;
        if ctx.done || ctx.token.is_empty() || ctx.api_key.is_empty() {
            return Ok(SearchResponse {
                items: Vec::new(),
                has_more: false,
                mode: "scrape".to_string(),
            });
        }
        (ctx.api_key.clone(), ctx.client_ver.clone(), ctx.token.clone())
    };

    let client = build_http_client(proxy_url, 20)?;
    let url = format!(
        "https://www.youtube.com/youtubei/v1/search?key={}&prettyPrint=false",
        urlencoding::encode(&api_key)
    );
    let body = json!({
        "context": {
            "client": {
                "clientName": "WEB",
                "clientVersion": client_ver,
                "hl": "zh-CN",
                "gl": "US"
            }
        },
        "continuation": token
    });
    let resp = client
        .post(url)
        .header("Cookie", "SOCS=CAI")
        .header("Content-Type", "application/json")
        .json(&body)
        .send()
        .await
        .map_err(|e| format!("翻页请求失败: {}", e))?;
    if !resp.status().is_success() {
        return Err(format!("翻页 HTTP {}", resp.status().as_u16()));
    }
    let data: serde_json::Value = resp
        .json()
        .await
        .map_err(|e| format!("翻页解析失败: {}", e))?;
    let mut raws = Vec::new();
    parser::collect_video_renderers(&data, &mut raws, 0);
    let items = parser::map_video_renders(&raws);
    let mut toks = Vec::new();
    parser::collect_continuations(&data, &mut toks, 0);
    let next_tok = toks.into_iter().next().unwrap_or_default();
    let has_more = !next_tok.is_empty();

    {
        let mut ctx = state.search_ctx.lock().await;
        ctx.token = next_tok;
        ctx.done = !has_more;
    }

    Ok(SearchResponse {
        items,
        has_more,
        mode: "scrape".to_string(),
    })
}

#[tauri::command]
pub async fn get_bootstrap_state(state: State<'_, AppState>) -> Result<BootstrapPayload, String> {
    let guard = state.persisted.lock().await;
    let effective_proxy = resolve_effective_proxy(&guard.settings);
    Ok(BootstrapPayload {
        state: guard.clone(),
        local_server_port: state.local_port,
        effective_proxy,
    })
}

#[tauri::command]
pub async fn get_playback_snapshot(state: State<'_, AppState>) -> Result<PlaybackSnapshot, String> {
    let snap = state.playback.lock().await;
    Ok(snap.clone())
}

#[tauri::command]
pub async fn sync_playback_snapshot(
    app: AppHandle,
    state: State<'_, AppState>,
    snapshot: PlaybackSnapshot,
) -> Result<(), String> {
    {
        let mut snap = state.playback.lock().await;
        *snap = snapshot.clone();
    }
    let title = snapshot.item.as_ref().map(|i| i.title.as_str()).unwrap_or("");
    let artist = snapshot.item.as_ref().map(|i| i.channel.as_str()).unwrap_or("");
    state.smtc.update(title, artist, &snapshot.status);
    let _ = app.emit("player:snapshot", &snapshot);
    Ok(())
}

#[tauri::command]
pub async fn search_videos(state: State<'_, AppState>, q: String) -> Result<SearchResponse, String> {
    let query = q.trim().to_string();
    if query.is_empty() {
        return Ok(SearchResponse {
            items: Vec::new(),
            has_more: false,
            mode: "scrape".to_string(),
        });
    }
    let (api_key, proxy) = {
        let guard = state.persisted.lock().await;
        (guard.settings.api_key.trim().to_string(), resolve_effective_proxy(&guard.settings))
    };

    if !api_key.is_empty() {
        if let Ok((items, next_token)) = api_v3::search_api_v3(&query, &api_key, "", proxy.as_deref()).await {
            let has_more = !next_token.is_empty();
            {
                let mut ctx = state.search_ctx.lock().await;
                ctx.q = query;
                ctx.mode = "api".to_string();
                ctx.token.clear();
                ctx.api_key = api_key;
                ctx.client_ver.clear();
                ctx.api_token = next_token;
                ctx.done = !has_more;
            }
            return Ok(SearchResponse {
                items,
                has_more,
                mode: "api".to_string(),
            });
        }
    }

    search_scrape(&state, &query, proxy.as_deref()).await
}

#[tauri::command]
pub async fn search_more(state: State<'_, AppState>) -> Result<SearchResponse, String> {
    let proxy = {
        let guard = state.persisted.lock().await;
        resolve_effective_proxy(&guard.settings)
    };
    let (mode, q, api_key, api_token, done) = {
        let ctx = state.search_ctx.lock().await;
        (ctx.mode.clone(), ctx.q.clone(), ctx.api_key.clone(), ctx.api_token.clone(), ctx.done)
    };
    if done || q.is_empty() {
        return Ok(SearchResponse {
            items: Vec::new(),
            has_more: false,
            mode,
        });
    }
    if mode == "api" {
        let (items, next_token) = api_v3::search_api_v3(&q, &api_key, &api_token, proxy.as_deref()).await?;
        let has_more = !next_token.is_empty();
        let mut ctx = state.search_ctx.lock().await;
        ctx.api_token = next_token;
        ctx.done = !has_more;
        Ok(SearchResponse {
            items,
            has_more,
            mode: "api".to_string(),
        })
    } else {
        search_scrape_more(&state, proxy.as_deref()).await
    }
}

#[tauri::command]
pub async fn search_suggest(state: State<'_, AppState>, q: String) -> Result<Vec<String>, String> {
    let proxy = {
        let guard = state.persisted.lock().await;
        resolve_effective_proxy(&guard.settings)
    };
    suggest::fetch_suggest(q.trim(), proxy.as_deref()).await
}

#[tauri::command]
pub async fn get_video_detail(state: State<'_, AppState>, video_id: String) -> Result<VideoDetail, String> {
    let proxy = {
        let guard = state.persisted.lock().await;
        resolve_effective_proxy(&guard.settings)
    };
    let url = format!("https://www.youtube.com/watch?v={}&hl=zh-CN", urlencoding::encode(&video_id));
    let html = fetch_html(&url, proxy.as_deref()).await?;
    let chapters = parser::extract_chapters(&html);
    let channel_id = parser::extract_channel_id(&html);
    let duration = parser::extract_duration_from_watch(&html);

    if let Some(ref cid) = channel_id {
        state.channel_id_cache.lock().await.insert(video_id.clone(), cid.clone());
    }

    Ok(VideoDetail {
        video_id,
        chapters,
        channel_id,
        duration,
    })
}

#[tauri::command]
pub async fn get_author_videos(
    state: State<'_, AppState>,
    video_id: String,
    author: String,
    prefer_hot: bool,
) -> Result<Vec<Track>, String> {
    let proxy = {
        let guard = state.persisted.lock().await;
        resolve_effective_proxy(&guard.settings)
    };

    let cached_cid = state.channel_id_cache.lock().await.get(&video_id).cloned();
    let cid = if cached_cid.is_some() {
        cached_cid
    } else if !video_id.is_empty() {
        let watch_url = format!("https://www.youtube.com/watch?v={}&hl=zh-CN", urlencoding::encode(&video_id));
        match fetch_html(&watch_url, proxy.as_deref()).await {
            Ok(html) => {
                let c = parser::extract_channel_id(&html);
                if let Some(ref id) = c {
                    state.channel_id_cache.lock().await.insert(video_id.clone(), id.clone());
                }
                c
            }
            Err(_) => None,
        }
    } else {
        None
    };

    let mut items: Vec<Track> = Vec::new();
    if let Some(channel_id) = cid {
        let ch_url = format!(
            "https://www.youtube.com/channel/{}/videos?hl=zh-CN&gl=US",
            urlencoding::encode(&channel_id)
        );
        if let Ok(html) = fetch_html(&ch_url, proxy.as_deref()).await {
            if let Some(data) = parser::extract_initial_data(&html) {
                let mut raws = Vec::new();
                parser::collect_video_renderers(&data, &mut raws, 0);
                items = parser::map_video_renders(&raws)
                    .into_iter()
                    .filter(|t| t.video_id != video_id)
                    .take(30)
                    .collect();
            }
        }
    }

    // 频道页无观看数且需要热门排序，或频道抓取失败 → 回退作者名搜索过滤
    let need_fallback = items.is_empty() || (prefer_hot && !items.iter().any(|x| x.vc > 0));
    if need_fallback && !author.trim().is_empty() {
        if let Ok(resp) = search_scrape(&state, author.trim(), proxy.as_deref()).await {
            let filtered: Vec<Track> = resp
                .items
                .into_iter()
                .filter(|x| x.channel == author && x.video_id != video_id)
                .collect();
            if !filtered.is_empty() {
                items = filtered;
            }
        }
    }

    if items.is_empty() {
        Err("未能获取该作者的其他视频".to_string())
    } else {
        Ok(items)
    }
}

#[tauri::command]
pub async fn batch_fill_durations(
    state: State<'_, AppState>,
    video_ids: Vec<String>,
) -> Result<std::collections::HashMap<String, String>, String> {
    let proxy = {
        let guard = state.persisted.lock().await;
        resolve_effective_proxy(&guard.settings)
    };
    let unique: Vec<String> = video_ids
        .into_iter()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .take(24)
        .collect();
    if unique.is_empty() {
        return Ok(std::collections::HashMap::new());
    }

    let sem = std::sync::Arc::new(Semaphore::new(3));
    let mut handles = Vec::new();
    for id in unique {
        let p = proxy.clone();
        let s = sem.clone();
        handles.push(tokio::spawn(async move {
            let _permit = s.acquire().await.ok()?;
            let url = format!("https://www.youtube.com/watch?v={}&hl=zh-CN", urlencoding::encode(&id));
            let html = fetch_html(&url, p.as_deref()).await.ok()?;
            let dur = parser::extract_duration_from_watch(&html)?;
            Some((id, dur))
        }));
    }

    let mut out = std::collections::HashMap::new();
    for h in handles {
        if let Ok(Some((id, dur))) = h.await {
            out.insert(id, dur);
        }
    }

    if !out.is_empty() {
        let mut guard = state.persisted.lock().await;
        let mut dirty = false;
        for (id, dur) in &out {
            if storage::apply_duration_to_lists(&mut guard, id, dur) {
                dirty = true;
            }
        }
        if dirty {
            let _ = storage::save_state_atomic(&state.state_path, &guard);
        }
    }

    Ok(out)
}

#[tauri::command]
pub async fn resolve_audio_stream(
    app: AppHandle,
    state: State<'_, AppState>,
    video_id: String,
) -> Result<crate::models::StreamResolveResult, String> {
    let (engine_mode, proxy, cookie_source) = {
        let guard = state.persisted.lock().await;
        (
            guard.settings.engine_mode.clone(),
            resolve_effective_proxy(&guard.settings),
            guard.settings.ytdlp_cookie_source.clone(),
        )
    };

    if engine_mode != "iframe" && cookie_source.trim() != "file" {
        let auto_path = ytdlp::auto_cookies_file_path(&state.app_data_dir);
        let need_sync = match std::fs::metadata(&auto_path).and_then(|m| m.modified()) {
            Ok(mod_time) => mod_time
                .elapsed()
                .map(|d| d.as_secs() > 600)
                .unwrap_or(true),
            Err(_) => true,
        };
        if need_sync {
            let _ = crate::engine::web_player::sync_youtube_cookies_to_file(&app, &auto_path);
        }
    }

    let res = ytdlp::resolve_audio_stream(
        &app,
        video_id.trim(),
        &engine_mode,
        proxy.as_deref(),
        &cookie_source,
        &state.app_data_dir,
        state.local_port,
        &state.stream_registry,
    )
    .await;

    if let Some(ref reason) = res.fallback_reason {
        let _ = app.emit(
            "player:engine-fallback",
            json!({ "reason": reason, "videoId": video_id }),
        );
    }

    Ok(res)
}

#[tauri::command]
pub async fn check_ytdlp_status(state: State<'_, AppState>) -> Result<YtdlpStatus, String> {
    Ok(ytdlp::check_status(&state.app_data_dir).await)
}

#[tauri::command]
pub async fn update_ytdlp(app: AppHandle, state: State<'_, AppState>) -> Result<YtdlpStatus, String> {
    let proxy = {
        let guard = state.persisted.lock().await;
        resolve_effective_proxy(&guard.settings)
    };
    let status = ytdlp::update_ytdlp(&state.app_data_dir, proxy.as_deref()).await?;
    ytdlp::clear_bot_block_cache();
    let _ = app.emit("ytdlp:status-changed", &status);
    Ok(status)
}

#[tauri::command]
pub async fn test_proxy(
    state: State<'_, AppState>,
    proxy_mode: String,
    custom_proxy: String,
) -> Result<ProxyTestResult, String> {
    let mut temp_settings = {
        let guard = state.persisted.lock().await;
        guard.settings.clone()
    };
    temp_settings.proxy_mode = proxy_mode.clone();
    temp_settings.custom_proxy = custom_proxy;
    let effective = resolve_effective_proxy(&temp_settings);
    if proxy_mode == "custom" && effective.is_none() {
        return Ok(ProxyTestResult {
            ok: false,
            latency_ms: 0,
            effective_proxy: None,
            message: "请填写有效的自定义代理地址（如 http://127.0.0.1:7890）".to_string(),
        });
    }
    let via = effective
        .as_deref()
        .map(|p| format!("经由 {}", p))
        .unwrap_or_else(|| "直连".to_string());
    let client = match build_http_client(effective.as_deref(), 10) {
        Ok(c) => c,
        Err(e) => {
            return Ok(ProxyTestResult {
                ok: false,
                latency_ms: 0,
                effective_proxy: effective,
                message: format!("{}失败：{}", via, e),
            });
        }
    };
    let t0 = Instant::now();
    match client.get("https://www.youtube.com/generate_204").send().await {
        Ok(r) => {
            let ms = t0.elapsed().as_millis() as u64;
            Ok(ProxyTestResult {
                ok: r.status().is_success() || r.status().as_u16() == 204,
                latency_ms: ms,
                effective_proxy: effective,
                message: format!("{}连接成功（HTTP {}，{} ms）", via, r.status().as_u16(), ms),
            })
        }
        Err(e) => Ok(ProxyTestResult {
            ok: false,
            latency_ms: t0.elapsed().as_millis() as u64,
            effective_proxy: effective,
            message: format!("{}连接失败：{}", via, e),
        }),
    }
}

#[tauri::command]
pub async fn save_queue(
    state: State<'_, AppState>,
    queue: Vec<Track>,
    q_index: i32,
) -> Result<(), String> {
    let mut guard = state.persisted.lock().await;
    storage::set_queue(&mut guard, queue, q_index);
    storage::save_state_atomic(&state.state_path, &guard)
}

#[tauri::command]
pub async fn save_favorites(state: State<'_, AppState>, favorites: Vec<Track>) -> Result<(), String> {
    let mut guard = state.persisted.lock().await;
    storage::set_favorites(&mut guard, favorites);
    storage::save_state_atomic(&state.state_path, &guard)
}

#[tauri::command]
pub async fn save_progress(
    state: State<'_, AppState>,
    video_id: String,
    seconds: u64,
) -> Result<(), String> {
    let mut guard = state.persisted.lock().await;
    storage::set_progress(&mut guard, &video_id, seconds);
    storage::save_state_atomic(&state.state_path, &guard)
}

#[tauri::command]
pub async fn clear_all_progress(state: State<'_, AppState>) -> Result<usize, String> {
    let mut guard = state.persisted.lock().await;
    let n = storage::clear_all_progress(&mut guard);
    storage::save_state_atomic(&state.state_path, &guard)?;
    Ok(n)
}

#[tauri::command]
pub async fn save_search_history(state: State<'_, AppState>, history: Vec<String>) -> Result<(), String> {
    let mut guard = state.persisted.lock().await;
    storage::set_search_history(&mut guard, history);
    storage::save_state_atomic(&state.state_path, &guard)
}

#[tauri::command]
pub async fn save_last_session(
    state: State<'_, AppState>,
    item: Option<Track>,
    ts: u64,
) -> Result<(), String> {
    let mut guard = state.persisted.lock().await;
    storage::set_last_session(&mut guard, item, ts);
    storage::save_state_atomic(&state.state_path, &guard)
}

#[tauri::command]
pub async fn save_settings(
    app: AppHandle,
    state: State<'_, AppState>,
    settings: AppSettings,
) -> Result<(), String> {
    let prev_theme;
    let prev_engine;
    let prev_autostart;
    {
        let mut guard = state.persisted.lock().await;
        prev_theme = guard.settings.theme.clone();
        prev_engine = guard.settings.engine_mode.clone();
        prev_autostart = guard.settings.autostart;
        storage::set_settings(&mut guard, settings.clone());
        storage::save_state_atomic(&state.state_path, &guard)?;
    }
    ytdlp::clear_bot_block_cache();

    if settings.theme != prev_theme {
        let _ = app.emit("theme:changed", &settings.theme);
    }
    if settings.engine_mode != prev_engine {
        crate::system::tray::sync_tray_checks(&app, &settings.engine_mode, None);
        let _ = app.emit("settings:engine-changed", &settings.engine_mode);
    }
    if settings.autostart != prev_autostart {
        let _ = crate::system::hotkey::apply_autostart(&app, settings.autostart);
        crate::system::tray::sync_tray_checks(&app, "", Some(settings.autostart));
    }
    Ok(())
}

#[tauri::command]
pub async fn export_backup(state: State<'_, AppState>) -> Result<String, String> {
    let guard = state.persisted.lock().await;
    serde_json::to_string_pretty(&*guard).map_err(|e| format!("导出备份失败: {}", e))
}

#[tauri::command]
pub async fn import_backup(
    app: AppHandle,
    state: State<'_, AppState>,
    json_str: String,
) -> Result<crate::models::PersistedState, String> {
    let parsed: crate::models::PersistedState =
        serde_json::from_str(&json_str).map_err(|e| format!("备份 JSON 格式无效: {}", e))?;
    {
        let mut guard = state.persisted.lock().await;
        *guard = parsed.clone();
        storage::save_state_atomic(&state.state_path, &guard)?;
    }
    crate::system::tray::sync_tray_checks(
        &app,
        &parsed.settings.engine_mode,
        Some(parsed.settings.autostart),
    );
    let _ = app.emit("theme:changed", &parsed.settings.theme);
    let _ = app.emit("state:reloaded", &parsed);
    Ok(parsed)
}

#[tauri::command]
pub fn toggle_panel(app: AppHandle) {
    window::toggle_panel_visibility(&app);
}

#[tauri::command]
pub fn hide_panel(app: AppHandle) {
    window::hide_panel(&app);
}

#[tauri::command]
pub fn resize_and_anchor_panel(app: AppHandle, height: f64) {
    window::anchor_panel_above_pet(&app, Some(height));
}

#[tauri::command]
pub fn show_hud(app: AppHandle) {
    if let Some(panel) = app.get_webview_window("panel") {
        if panel.is_visible().unwrap_or(false) {
            return;
        }
    }
    window::anchor_hud_near_pet(&app);
    if let Some(hud) = app.get_webview_window("hud") {
        let _ = hud.show();
        let _ = app.emit("hud:visibility-changed", true);
    }
}

#[tauri::command]
pub fn hide_hud(app: AppHandle) {
    if let Some(hud) = app.get_webview_window("hud") {
        let _ = hud.hide();
        let _ = app.emit("hud:visibility-changed", false);
    }
}

#[tauri::command]
pub fn get_pet_drag_origin(app: AppHandle) -> Option<(i32, i32)> {
    window::get_pet_drag_origin(&app)
}

#[tauri::command]
pub fn expand_pet_for_drag(app: AppHandle) -> Option<(i32, i32)> {
    window::expand_pet_for_drag(&app)
}

#[tauri::command]
pub fn move_pet_window(app: AppHandle, offset_x: i32, offset_y: i32) {
    window::move_pet_window(&app, offset_x, offset_y);
}

#[tauri::command]
pub async fn finish_pet_drag(app: AppHandle, state: State<'_, AppState>) -> Result<bool, String> {
    let Some((x, y, docked)) = window::should_edge_dock_after_drag(&app) else {
        return Ok(false);
    };
    {
        let mut guard = state.persisted.lock().await;
        guard.settings.pet_x = Some(x);
        guard.settings.pet_y = Some(y);
        guard.settings.pet_edge_docked = docked;
        let _ = storage::save_state_atomic(&state.state_path, &guard);
    }
    let _ = app.emit("pet:dock-changed", docked);
    Ok(docked)
}

#[tauri::command]
pub async fn set_pet_edge_dock(
    app: AppHandle,
    state: State<'_, AppState>,
    dock: bool,
) -> Result<(), String> {
    let (x, y, docked) = window::set_pet_edge_dock(&app, dock);
    {
        let mut guard = state.persisted.lock().await;
        guard.settings.pet_x = Some(x);
        guard.settings.pet_y = Some(y);
        guard.settings.pet_edge_docked = docked;
        let _ = storage::save_state_atomic(&state.state_path, &guard);
    }
    let _ = app.emit("pet:dock-changed", docked);
    Ok(())
}

#[tauri::command]
pub async fn web_player_load(
    app: AppHandle,
    video_id: String,
    start_seconds: u64,
    volume: u8,
    muted: bool,
) -> Result<(), String> {
    crate::engine::web_player::load_video(&app, video_id.trim(), start_seconds, volume, muted)
}

#[tauri::command]
pub async fn web_player_cmd(app: AppHandle, cmd: String, arg: Option<f64>) -> Result<(), String> {
    crate::engine::web_player::send_cmd(&app, &cmd, arg)
}

#[tauri::command]
pub async fn open_youtube_login(app: AppHandle) -> Result<(), String> {
    crate::engine::web_player::open_login_window(&app)
}

#[tauri::command]
pub async fn save_ytdlp_cookies(
    state: State<'_, AppState>,
    content: String,
) -> Result<(), String> {
    let trimmed = content.trim();
    if trimmed.is_empty() {
        return Err("Cookie 内容为空".to_string());
    }
    let path = ytdlp::cookies_file_path(&state.app_data_dir);
    if let Some(parent) = path.parent() {
        tokio::fs::create_dir_all(parent)
            .await
            .map_err(|e| format!("创建数据目录失败: {}", e))?;
    }
    tokio::fs::write(&path, trimmed.as_bytes())
        .await
        .map_err(|e| format!("写入 Cookie 文件失败: {}", e))?;
    let mut guard = state.persisted.lock().await;
    guard.settings.ytdlp_cookie_source = "file".to_string();
    storage::save_state_atomic(&state.state_path, &guard)?;
    ytdlp::clear_bot_block_cache();
    crate::diag::log("ytdlp", &format!("saved cookies.txt ({} bytes)", trimmed.len()));
    Ok(())
}

#[tauri::command]
pub async fn clear_ytdlp_cookies(state: State<'_, AppState>) -> Result<(), String> {
    let path = ytdlp::cookies_file_path(&state.app_data_dir);
    if path.exists() {
        let _ = tokio::fs::remove_file(&path).await;
    }
    let mut guard = state.persisted.lock().await;
    guard.settings.ytdlp_cookie_source = "none".to_string();
    storage::save_state_atomic(&state.state_path, &guard)?;
    ytdlp::clear_bot_block_cache();
    crate::diag::log("ytdlp", "cleared cookies.txt");
    Ok(())
}

#[tauri::command]
pub fn log_frontend_diag(window_label: String, message: String) {
    crate::diag::log(&format!("fe:{}", window_label), &message);
}

#[tauri::command]
pub fn quit_app(app: AppHandle) {
    crate::exit_app_cleanly(&app);
}
