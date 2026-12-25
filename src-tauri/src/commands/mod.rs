use crate::models::{
    AppSettings, BootstrapPayload, PlaybackSnapshot, ProxyTestResult, SearchResponse, Track,
    VideoDetail,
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
        ctx.source = "youtube".to_string();
        ctx.q = q.to_string();
        ctx.mode = "scrape".to_string();
        ctx.token = token;
        ctx.api_key = api_key;
        ctx.client_ver = client_ver;
        ctx.api_token.clear();
        ctx.bili_page = 1;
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
    // 仅向当前已创建且可见的窗口定向广播快照，隐藏窗口零 IPC 唤醒与反序列化开销
    for label in ["panel", "hud", "tray_menu"] {
        if let Some(win) = app.get_webview_window(label) {
            if win.is_visible().unwrap_or(false) {
                let _ = app.emit_to(label, "player:snapshot", &snapshot);
            }
        }
    }
    Ok(())
}

#[tauri::command]
pub async fn search_videos(
    state: State<'_, AppState>,
    q: String,
    source: Option<String>,
) -> Result<SearchResponse, String> {
    let query = q.trim().to_string();
    if query.is_empty() {
        return Ok(SearchResponse {
            items: Vec::new(),
            has_more: false,
            mode: "scrape".to_string(),
        });
    }
    let (api_key, proxy, default_src) = {
        let guard = state.persisted.lock().await;
        (
            guard.settings.api_key.trim().to_string(),
            resolve_effective_proxy(&guard.settings),
            guard.settings.source.clone(),
        )
    };
    let active_src = source
        .map(|s| s.trim().to_lowercase())
        .filter(|s| s == "youtube" || s == "bilibili")
        .unwrap_or_else(|| {
            if default_src == "youtube" {
                "youtube".to_string()
            } else {
                "bilibili".to_string()
            }
        });

    if active_src == "bilibili" {
        let (items, has_more) =
            crate::bilibili::search_videos(&state.bili_session, &query, 1, None, proxy.as_deref())
                .await?;
        {
            let mut ctx = state.search_ctx.lock().await;
            ctx.source = "bilibili".to_string();
            ctx.q = query;
            ctx.mode = "bilibili".to_string();
            ctx.token.clear();
            ctx.api_token.clear();
            ctx.bili_page = 1;
            ctx.done = !has_more;
        }
        return Ok(SearchResponse {
            items,
            has_more,
            mode: "bilibili".to_string(),
        });
    }

    if !api_key.is_empty() {
        if let Ok((items, next_token)) = api_v3::search_api_v3(&query, &api_key, "", proxy.as_deref()).await {
            let has_more = !next_token.is_empty();
            {
                let mut ctx = state.search_ctx.lock().await;
                ctx.source = "youtube".to_string();
                ctx.q = query;
                ctx.mode = "api".to_string();
                ctx.token.clear();
                ctx.api_key = api_key;
                ctx.client_ver.clear();
                ctx.api_token = next_token;
                ctx.bili_page = 1;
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
    let (source, mode, q, api_key, api_token, bili_page, done) = {
        let ctx = state.search_ctx.lock().await;
        (
            ctx.source.clone(),
            ctx.mode.clone(),
            ctx.q.clone(),
            ctx.api_key.clone(),
            ctx.api_token.clone(),
            ctx.bili_page,
            ctx.done,
        )
    };
    if done || q.is_empty() {
        return Ok(SearchResponse {
            items: Vec::new(),
            has_more: false,
            mode,
        });
    }
    if source == "bilibili" {
        let next_page = bili_page.saturating_add(1).max(2);
        let (items, has_more) = crate::bilibili::search_videos(
            &state.bili_session,
            &q,
            next_page,
            None,
            proxy.as_deref(),
        )
        .await?;
        let mut ctx = state.search_ctx.lock().await;
        ctx.bili_page = next_page;
        ctx.done = !has_more;
        return Ok(SearchResponse {
            items,
            has_more,
            mode: "bilibili".to_string(),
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
pub async fn search_suggest(
    state: State<'_, AppState>,
    q: String,
    source: Option<String>,
) -> Result<Vec<String>, String> {
    let (proxy, default_src) = {
        let guard = state.persisted.lock().await;
        (
            resolve_effective_proxy(&guard.settings),
            guard.settings.source.clone(),
        )
    };
    let active_src = source
        .map(|s| s.trim().to_lowercase())
        .filter(|s| s == "youtube" || s == "bilibili")
        .unwrap_or_else(|| {
            if default_src == "youtube" {
                "youtube".to_string()
            } else {
                "bilibili".to_string()
            }
        });
    if active_src == "bilibili" {
        return crate::bilibili::fetch_suggest(q.trim(), proxy.as_deref()).await;
    }
    suggest::fetch_suggest(q.trim(), proxy.as_deref()).await
}

#[tauri::command]
pub async fn get_video_detail(
    state: State<'_, AppState>,
    video_id: String,
    source: Option<String>,
) -> Result<VideoDetail, String> {
    let proxy = {
        let guard = state.persisted.lock().await;
        resolve_effective_proxy(&guard.settings)
    };
    if source.as_deref() == Some("podcast") || video_id.starts_with("pod:") {
        let dir = state.app_data_dir.clone();
        let vid = video_id.clone();
        let chapters = tokio::task::spawn_blocking(move || {
            let cache = crate::sources::podcast::load_cache(&dir);
            for list in cache.feeds.values() {
                if let Some(found) = list.iter().find(|it| it.video_id == vid) {
                    return found.chapters.clone();
                }
            }
            Vec::new()
        })
        .await
        .unwrap_or_default();
        return Ok(VideoDetail {
            video_id,
            chapters,
            channel_id: None,
            duration: None,
            title: None,
            channel: None,
            thumb: None,
            episodes: Vec::new(),
            collection_kind: String::new(),
            collection_key: String::new(),
            collection_title: None,
        });
    }
    if source.as_deref() == Some("local") || video_id.starts_with("local:") {
        return Ok(VideoDetail {
            video_id,
            chapters: Vec::new(),
            channel_id: None,
            duration: None,
            title: None,
            channel: None,
            thumb: None,
            episodes: Vec::new(),
            collection_kind: String::new(),
            collection_key: String::new(),
            collection_title: None,
        });
    }
    if source.as_deref() == Some("bilibili") || crate::bilibili::is_bvid(&video_id) {
        return crate::bilibili::get_video_detail(&state.bili_session, &video_id, proxy.as_deref())
            .await;
    }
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
        title: None,
        channel: None,
        thumb: None,
        episodes: Vec::new(),
        collection_kind: String::new(),
        collection_key: String::new(),
        collection_title: None,
    })
}

#[tauri::command]
pub async fn get_author_videos(
    state: State<'_, AppState>,
    video_id: String,
    author: String,
    prefer_hot: bool,
    source: Option<String>,
) -> Result<Vec<Track>, String> {
    let proxy = {
        let guard = state.persisted.lock().await;
        resolve_effective_proxy(&guard.settings)
    };

    if source.as_deref() == Some("podcast") || video_id.starts_with("pod:") {
        return Err("播客暂不支持作者作品检索，请前往「播客」Tab 查看该节目".to_string());
    }
    if source.as_deref() == Some("local") || video_id.starts_with("local:") {
        return Err("本地音频不支持作者作品检索".to_string());
    }
    if source.as_deref() == Some("bilibili") || crate::bilibili::is_bvid(&video_id) {
        return crate::bilibili::get_author_videos(
            &state.bili_session,
            &video_id,
            &author,
            prefer_hot,
            proxy.as_deref(),
        )
        .await;
    }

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

async fn search_youtube_readonly(q: &str, proxy: Option<&str>) -> Vec<Track> {
    let trimmed = q.trim();
    if trimmed.is_empty() {
        return Vec::new();
    }
    let url = format!(
        "https://www.youtube.com/results?search_query={}&hl=zh-CN&gl=US",
        urlencoding::encode(trimmed)
    );
    let Ok(html) = fetch_html(&url, proxy).await else {
        return Vec::new();
    };
    let Some(data) = parser::extract_initial_data(&html) else {
        return Vec::new();
    };
    let mut raws = Vec::new();
    parser::collect_video_renderers(&data, &mut raws, 0);
    parser::map_video_renders(&raws).into_iter().take(20).collect()
}

#[tauri::command]
pub async fn get_similar_videos(
    state: State<'_, AppState>,
    video_id: String,
    title: String,
    channel: String,
    source: Option<String>,
) -> Result<crate::models::SimilarResponse, String> {
    let vid = video_id.trim().to_string();
    if vid.is_empty() {
        return Err("缺少当前曲目 ID".to_string());
    }
    let src = if source.as_deref() == Some("bilibili") || crate::bilibili::is_bvid(&vid) {
        "bilibili"
    } else if source.as_deref() == Some("podcast") || vid.starts_with("pod:") {
        return Err("播客暂不支持搜相似，请前往「播客」Tab 浏览订阅".to_string());
    } else if source.as_deref() == Some("local") || vid.starts_with("local:") {
        return Err("本地音频暂不支持搜相似".to_string());
    } else {
        "youtube"
    };

    let (proxy, profile, seed_dur_hint) = {
        let guard = state.persisted.lock().await;
        let p = resolve_effective_proxy(&guard.settings);
        let prof = crate::recommend::TasteProfile::from_state(&guard, src);
        let dur_hint = guard
            .queue
            .iter()
            .chain(guard.favorites.iter())
            .chain(guard.recent_history.iter())
            .find(|t| t.video_id == vid && !t.duration.is_empty())
            .map(|t| crate::recommend::parse_duration_to_secs(&t.duration))
            .unwrap_or(0);
        (p, prof, dur_hint)
    };

    let mut candidates: Vec<crate::recommend::SimilarCandidate> = Vec::new();
    let mut official_tags: Vec<String> = Vec::new();
    let mut seed_duration_secs = seed_dur_hint;
    let seed_title = if title.trim().is_empty() {
        channel.trim().to_string()
    } else {
        title.trim().to_string()
    };

    if src == "bilibili" {
        let cookie = crate::bilibili::get_cookie_header(&state.bili_session, proxy.as_deref()).await;
        let (rel_res, tags) = tokio::join!(
            crate::bilibili::get_related_videos(&vid, &cookie, proxy.as_deref()),
            crate::bilibili::get_video_tags(&vid, &cookie, proxy.as_deref())
        );
        official_tags = tags;
        if let Ok(rel_list) = rel_res {
            for (rank, track) in rel_list.into_iter().enumerate() {
                candidates.push(crate::recommend::SimilarCandidate {
                    track,
                    origin: crate::recommend::CandidateOrigin::OfficialRelated,
                    origin_rank: rank,
                });
            }
        }
        let expand_q = crate::recommend::build_expansion_query(&official_tags, &seed_title);
        if !expand_q.is_empty() {
            if let Ok((searched, _)) = crate::bilibili::search_videos(
                &state.bili_session,
                &expand_q,
                1,
                None,
                proxy.as_deref(),
            )
            .await
            {
                for (rank, track) in searched.into_iter().take(20).enumerate() {
                    candidates.push(crate::recommend::SimilarCandidate {
                        track,
                        origin: crate::recommend::CandidateOrigin::KeywordSearch,
                        origin_rank: rank,
                    });
                }
            }
        }
    } else {
        let watch_url = format!(
            "https://www.youtube.com/watch?v={}&hl=zh-CN",
            urlencoding::encode(&vid)
        );
        if let Ok(html) = fetch_html(&watch_url, proxy.as_deref()).await {
            if seed_duration_secs == 0 {
                if let Some(d_str) = parser::extract_duration_from_watch(&html) {
                    seed_duration_secs = crate::recommend::parse_duration_to_secs(&d_str);
                }
            }
            official_tags = parser::extract_watch_keywords(&html);
            for (rank, track) in parser::extract_related_videos(&html).into_iter().enumerate() {
                candidates.push(crate::recommend::SimilarCandidate {
                    track,
                    origin: crate::recommend::CandidateOrigin::OfficialRelated,
                    origin_rank: rank,
                });
            }
        }
        let expand_q = crate::recommend::build_expansion_query(&official_tags, &seed_title);
        if !expand_q.is_empty() {
            for (rank, track) in search_youtube_readonly(&expand_q, proxy.as_deref())
                .await
                .into_iter()
                .enumerate()
            {
                candidates.push(crate::recommend::SimilarCandidate {
                    track,
                    origin: crate::recommend::CandidateOrigin::KeywordSearch,
                    origin_rank: rank,
                });
            }
        }
    }

    let display_tags = crate::recommend::build_display_tags(&official_tags, &seed_title, 6);
    let (items, filtered_known) = crate::recommend::rank_similar_candidates(
        &vid,
        &seed_title,
        seed_duration_secs,
        &official_tags,
        candidates,
        &profile,
        30,
    );

    if items.is_empty() && filtered_known == 0 {
        return Err("暂未找到相似推荐，请检查网络或稍后重试".to_string());
    }

    Ok(crate::models::SimilarResponse {
        items,
        tags: display_tags,
        source: src.to_string(),
        seed_title,
        filtered_known,
    })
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
        .filter(|s| !s.is_empty() && !s.starts_with("local:") && !s.starts_with("pod:"))
        .take(24)
        .collect();
    if unique.is_empty() {
        return Ok(std::collections::HashMap::new());
    }

    let has_bili = unique.iter().any(|id| crate::bilibili::is_bvid(id));
    let bili_cookie = if has_bili {
        crate::bilibili::get_cookie_header(&state.bili_session, proxy.as_deref()).await
    } else {
        String::new()
    };

    let sem = std::sync::Arc::new(Semaphore::new(3));
    let mut handles = Vec::new();
    for id in unique {
        let p = proxy.clone();
        let s = sem.clone();
        let c = bili_cookie.clone();
        handles.push(tokio::spawn(async move {
            let _permit = s.acquire().await.ok()?;
            if crate::bilibili::is_bvid(&id) {
                let detail =
                    crate::bilibili::get_video_detail_with_cookie(&id, &c, p.as_deref())
                        .await
                        .ok()?;
                let dur = detail.duration?;
                return Some((id, dur));
            }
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
pub async fn save_playlists(
    state: State<'_, AppState>,
    playlists: Vec<crate::models::Playlist>,
) -> Result<Vec<crate::models::Playlist>, String> {
    let mut guard = state.persisted.lock().await;
    storage::set_playlists(&mut guard, playlists);
    storage::save_state_atomic(&state.state_path, &guard)?;
    Ok(guard.playlists.clone())
}

#[tauri::command]
pub async fn export_playlist_file(
    app: AppHandle,
    state: State<'_, AppState>,
    playlist_id: String,
) -> Result<bool, String> {
    use tauri_plugin_dialog::DialogExt;
    let pl = {
        let guard = state.persisted.lock().await;
        guard
            .playlists
            .iter()
            .find(|p| p.id == playlist_id.trim())
            .cloned()
            .ok_or_else(|| "未找到要导出的歌单".to_string())?
    };
    let json = storage::serialize_playlist_export(&pl)?;
    let safe_name: String = pl
        .name
        .chars()
        .map(|c| match c {
            '\\' | '/' | ':' | '*' | '?' | '"' | '<' | '>' | '|' => '_',
            _ => c,
        })
        .collect::<String>()
        .trim()
        .trim_matches('.')
        .to_string();
    let filename = if safe_name.is_empty() {
        "playlist.json".to_string()
    } else {
        format!("{}.json", safe_name)
    };
    let _guard = PanelBlurGuard::new(app.clone(), &state);
    let (tx, rx) = tokio::sync::oneshot::channel();
    app.dialog()
        .file()
        .set_title("导出歌单 JSON")
        .add_filter("JSON", &["json"])
        .set_file_name(&filename)
        .save_file(move |file| {
            let _ = tx.send(file);
        });
    let Some(picked) = rx.await.ok().flatten() else {
        return Ok(false);
    };
    let path = picked
        .into_path()
        .map_err(|_| "无法获取保存路径".to_string())?;
    std::fs::write(&path, json).map_err(|e| format!("写入歌单文件失败: {}", e))?;
    Ok(true)
}

#[tauri::command]
pub async fn import_playlist_file(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<Option<crate::models::Playlist>, String> {
    use tauri_plugin_dialog::DialogExt;
    let _guard = PanelBlurGuard::new(app.clone(), &state);
    let (tx, rx) = tokio::sync::oneshot::channel();
    app.dialog()
        .file()
        .set_title("导入歌单 JSON")
        .add_filter("JSON", &["json"])
        .pick_file(move |file| {
            let _ = tx.send(file);
        });
    let Some(picked) = rx.await.ok().flatten() else {
        return Ok(None);
    };
    let path = picked
        .into_path()
        .map_err(|_| "无法读取所选文件路径".to_string())?;
    let text = std::fs::read_to_string(&path).map_err(|e| format!("读取歌单文件失败: {}", e))?;
    let now_ms = window::now_ms();
    let new_id = format!("pl:{}", now_ms);
    let pl = storage::parse_playlist_import(&text, new_id, now_ms / 1000)?;
    let mut guard = state.persisted.lock().await;
    if guard.playlists.len() >= storage::MAX_PLAYLISTS {
        return Err(format!("最多支持 {} 个自定义歌单", storage::MAX_PLAYLISTS));
    }
    let mut next = guard.playlists.clone();
    next.push(pl.clone());
    storage::set_playlists(&mut guard, next);
    storage::save_state_atomic(&state.state_path, &guard)?;
    Ok(Some(pl))
}

#[tauri::command]
pub async fn save_podcast_played_ids(
    app: AppHandle,
    state: State<'_, AppState>,
    ids: Vec<String>,
) -> Result<Vec<String>, String> {
    let updated = {
        let mut guard = state.persisted.lock().await;
        storage::set_podcast_played_ids(&mut guard, ids);
        storage::save_state_atomic(&state.state_path, &guard)?;
        guard.podcast_played_ids.clone()
    };
    let _ = app.emit("podcast:played-updated", &updated);
    Ok(updated)
}

#[tauri::command]
pub async fn mark_podcast_episode_played(
    app: AppHandle,
    state: State<'_, AppState>,
    video_id: String,
    played: bool,
) -> Result<Vec<String>, String> {
    let (changed, updated) = {
        let mut guard = state.persisted.lock().await;
        let ch = storage::mark_podcast_played(&mut guard, &video_id, played);
        if ch {
            storage::save_state_atomic(&state.state_path, &guard)?;
        }
        (ch, guard.podcast_played_ids.clone())
    };
    if changed {
        let _ = app.emit("podcast:played-updated", &updated);
    }
    Ok(updated)
}

#[tauri::command]
pub async fn save_recent_history(
    state: State<'_, AppState>,
    history: Vec<Track>,
) -> Result<(), String> {
    let mut guard = state.persisted.lock().await;
    storage::set_recent_history(&mut guard, history);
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
pub async fn save_collection_progress(
    state: State<'_, AppState>,
    key: String,
    progress: Option<crate::models::CollectionProgress>,
) -> Result<(), String> {
    let mut guard = state.persisted.lock().await;
    storage::set_collection_progress(&mut guard, &key, progress);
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
    let prev_autostart;
    let prev_enable_smtc;
    let prev_enable_loudness_norm;
    let prev_enable_audio_fade;
    let prev_enable_pet_easter_eggs;
    let prev_enable_spectrum;
    let merged = {
        let mut guard = state.persisted.lock().await;
        prev_theme = guard.settings.theme.clone();
        prev_autostart = guard.settings.autostart;
        prev_enable_smtc = guard.settings.enable_smtc;
        prev_enable_loudness_norm = guard.settings.enable_loudness_norm;
        prev_enable_audio_fade = guard.settings.enable_audio_fade;
        prev_enable_pet_easter_eggs = guard.settings.enable_pet_easter_eggs;
        prev_enable_spectrum = guard.settings.enable_spectrum;
        let mut next = settings;
        // 保留由托盘菜单/后端窗口管理的字段，防止主面板保存主题/代理/播放模式时覆盖
        next.show_tray_icon = guard.settings.show_tray_icon;
        next.tray_icon = guard.settings.tray_icon.clone();
        next.pet_style = guard.settings.pet_style.clone();
        next.pet_x = guard.settings.pet_x;
        next.pet_y = guard.settings.pet_y;
        next.pet_edge_docked = guard.settings.pet_edge_docked;
        next.autostart = guard.settings.autostart;
        storage::set_settings(&mut guard, next.clone());
        storage::save_state_atomic(&state.state_path, &guard)?;
        next
    };

    if merged.theme != prev_theme {
        let _ = app.emit("theme:changed", &merged.theme);
    }
    if merged.autostart != prev_autostart {
        let _ = crate::system::hotkey::apply_autostart(&app, merged.autostart);
        crate::system::tray::sync_tray_checks(&app, merged.autostart);
    }
    if merged.enable_smtc != prev_enable_smtc {
        if let Err(e) = state.smtc.set_enabled(&app, merged.enable_smtc) {
            crate::diag::log("smtc", &format!("set_enabled({}) failed: {}", merged.enable_smtc, e));
        } else if merged.enable_smtc {
            let snap = state.playback.lock().await.clone();
            let title = snap.item.as_ref().map(|i| i.title.as_str()).unwrap_or("");
            let artist = snap.item.as_ref().map(|i| i.channel.as_str()).unwrap_or("");
            state.smtc.update(title, artist, &snap.status);
        }
    }
    if merged.enable_loudness_norm != prev_enable_loudness_norm
        || merged.enable_audio_fade != prev_enable_audio_fade
    {
        let _ = app.emit(
            "settings:audio-changed",
            json!({
                "enableLoudnessNorm": merged.enable_loudness_norm,
                "enableAudioFade": merged.enable_audio_fade,
            }),
        );
    }
    if merged.enable_pet_easter_eggs != prev_enable_pet_easter_eggs {
        let _ = app.emit("settings:pet-easter-changed", merged.enable_pet_easter_eggs);
    }
    if merged.enable_spectrum != prev_enable_spectrum {
        let _ = app.emit("settings:spectrum-changed", merged.enable_spectrum);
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
    crate::system::tray::sync_tray_checks(&app, parsed.settings.autostart);
    let _ = state.smtc.set_enabled(&app, parsed.settings.enable_smtc);
    if parsed.settings.enable_smtc {
        let snap = state.playback.lock().await.clone();
        let title = snap.item.as_ref().map(|i| i.title.as_str()).unwrap_or("");
        let artist = snap.item.as_ref().map(|i| i.channel.as_str()).unwrap_or("");
        state.smtc.update(title, artist, &snap.status);
    }
    let _ = crate::system::tray::set_tray_visible(
        &app,
        parsed.settings.show_tray_icon,
        &parsed.settings.tray_icon,
    );
    let _ = app.emit("theme:changed", &parsed.settings.theme);
    let _ = app.emit("state:reloaded", &parsed);
    Ok(parsed)
}

#[tauri::command]
pub async fn toggle_panel(app: AppHandle) {
    window::toggle_panel_visibility(&app);
}

#[tauri::command]
pub fn hide_panel(app: AppHandle) {
    window::hide_panel(&app);
}

#[tauri::command]
pub fn resize_and_anchor_panel(app: AppHandle, height: f64) {
    window::resize_panel_if_visible(&app, height);
}

#[tauri::command]
pub async fn show_hud(app: AppHandle) {
    window::show_hud(&app);
}

#[tauri::command]
pub fn hide_hud(app: AppHandle) {
    if let Some(hud) = app.get_webview_window("hud") {
        let _ = hud.hide();
        let _ = app.emit("hud:visibility-changed", false);
    }
}

#[tauri::command]
pub async fn hide_tray_menu(app: AppHandle) {
    window::hide_tray_menu(&app);
}

#[tauri::command]
pub async fn open_tray_menu_at_cursor(app: AppHandle) {
    let cursor = app
        .get_webview_window("pet")
        .and_then(|p| p.cursor_position().ok());
    if let Some(pos) = cursor {
        window::toggle_tray_menu_at(&app, pos.x, pos.y);
    } else if let Some(pet) = app.get_webview_window("pet") {
        if let (Ok(pos), Ok(size)) = (pet.outer_position(), pet.outer_size()) {
            window::toggle_tray_menu_at(
                &app,
                pos.x as f64 + size.width as f64 / 2.0,
                pos.y as f64,
            );
        }
    }
}

#[tauri::command]
pub async fn tray_menu_action(
    app: AppHandle,
    state: State<'_, AppState>,
    action: String,
) -> Result<(), String> {
    if action != "toggle_autostart"
        && action != "toggle_pet_style"
        && action != "toggle_tray_visible"
        && !action.starts_with("set_tray_icon:")
    {
        window::hide_tray_menu(&app);
    }
    match action.as_str() {
        "toggle_panel" => {
            crate::diag::log("tray", "menu toggle_panel");
            window::toggle_panel_visibility(&app);
        }
        "toggle_pet" => {
            window::toggle_pet_visibility(&app);
        }
        "toggle_tray_visible" => {
            let (next_visible, tray_icon) = {
                let mut guard = state.persisted.lock().await;
                guard.settings.show_tray_icon = !guard.settings.show_tray_icon;
                let vis = guard.settings.show_tray_icon;
                let icon = guard.settings.tray_icon.clone();
                let _ = storage::save_state_atomic(&state.state_path, &guard);
                (vis, icon)
            };
            crate::system::tray::set_tray_visible(&app, next_visible, &tray_icon)?;
            if !next_visible {
                if let Some(pet) = app.get_webview_window("pet") {
                    if !pet.is_visible().unwrap_or(true) {
                        let _ = pet.unminimize();
                        let _ = pet.show();
                        let _ = pet.set_always_on_top(true);
                        let _ = app.emit("pet:visibility-changed", true);
                    }
                }
            }
        }
        "toggle_pet_style" => {
            let (next_style, edge_docked) = {
                let guard = state.persisted.lock().await;
                let next = if guard.settings.pet_style == "full" {
                    "mini".to_string()
                } else {
                    "full".to_string()
                };
                (next, guard.settings.pet_edge_docked)
            };
            let new_pos = window::apply_pet_style_resize(&app, &next_style, edge_docked);
            {
                let mut guard = state.persisted.lock().await;
                guard.settings.pet_style = next_style.clone();
                if let Some((x, y)) = new_pos {
                    guard.settings.pet_x = Some(x);
                    guard.settings.pet_y = Some(y);
                }
                let _ = storage::save_state_atomic(&state.state_path, &guard);
            }
            let _ = app.emit("pet:style-changed", &next_style);
        }
        s if s.starts_with("set_tray_icon:") => {
            let target = s.trim_start_matches("set_tray_icon:");
            let normalized = crate::system::tray::set_tray_icon(&app, target)?;
            {
                let mut guard = state.persisted.lock().await;
                guard.settings.tray_icon = normalized.clone();
                let _ = storage::save_state_atomic(&state.state_path, &guard);
            }
        }
        "reset_pet" => {
            crate::diag::log("tray", "menu reset_pet");
            let pet_style = {
                let guard = state.persisted.lock().await;
                guard.settings.pet_style.clone()
            };
            let _ = window::reset_pet_position(&app, &pet_style);
            let mut guard = state.persisted.lock().await;
            guard.settings.pet_x = None;
            guard.settings.pet_y = None;
            guard.settings.pet_edge_docked = false;
            let _ = storage::save_state_atomic(&state.state_path, &guard);
        }
        "open_search" => {
            window::show_panel_for_search(&app);
        }
        "play_pause" => {
            let _ = app.emit("player:media-command", "toggle");
        }
        "next_episode" => {
            let _ = app.emit("player:media-command", "next_episode");
        }
        "next_track" => {
            let _ = app.emit("player:media-command", "next");
        }
        "proxy_settings" => {
            window::show_panel_for_settings(&app);
        }
        "youtube_login" => {
            let _ = crate::engine::web_player::open_login_window(&app);
        }
        "bilibili_login" => {
            let _ = crate::engine::web_player::open_bilibili_login(&app);
        }
        "open_data_dir" => {
            let dir = state.app_data_dir.clone();
            let _ = std::fs::create_dir_all(&dir);
            #[cfg(windows)]
            let _ = std::process::Command::new("explorer").arg(&dir).spawn();
            #[cfg(not(windows))]
            let _ = std::process::Command::new("xdg-open").arg(&dir).spawn();
        }
        "toggle_autostart" => {
            let next_val = {
                let mut guard = state.persisted.lock().await;
                guard.settings.autostart = !guard.settings.autostart;
                let val = guard.settings.autostart;
                let _ = storage::save_state_atomic(&state.state_path, &guard);
                val
            };
            let _ = crate::system::hotkey::apply_autostart(&app, next_val);
            crate::system::tray::sync_tray_checks(&app, next_val);
        }
        "quit" => {
            crate::exit_app_cleanly(&app);
        }
        _ => {}
    }
    Ok(())
}

#[tauri::command]
pub fn get_pet_drag_origin(app: AppHandle) -> Option<(i32, i32)> {
    window::get_pet_drag_origin(&app)
}

#[tauri::command]
pub async fn expand_pet_for_drag(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<Option<(i32, i32)>, String> {
    let pet_style = {
        let guard = state.persisted.lock().await;
        guard.settings.pet_style.clone()
    };
    Ok(window::expand_pet_for_drag(&app, &pet_style))
}

#[tauri::command]
pub fn move_pet_window(app: AppHandle, offset_x: i32, offset_y: i32) {
    window::move_pet_window(&app, offset_x, offset_y);
}

#[tauri::command]
pub async fn finish_pet_drag(app: AppHandle, state: State<'_, AppState>) -> Result<bool, String> {
    let pet_style = {
        let guard = state.persisted.lock().await;
        guard.settings.pet_style.clone()
    };
    let Some((x, y, docked)) = window::should_edge_dock_after_drag(&app, &pet_style) else {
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
    let pet_style = {
        let guard = state.persisted.lock().await;
        guard.settings.pet_style.clone()
    };
    let (x, y, docked) = window::set_pet_edge_dock(&app, dock, &pet_style);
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
pub async fn resolve_bili_audio(
    state: State<'_, AppState>,
    video_id: String,
    page: Option<u32>,
) -> Result<crate::models::BiliAudioStream, String> {
    if state.audio_proxy_port == 0 {
        return Err("本地纯音频代理未启动".to_string());
    }
    let fallback_proxy = {
        let guard = state.persisted.lock().await;
        resolve_effective_proxy(&guard.settings)
    };
    let page_num = page.unwrap_or(1).max(1);
    let (urls, mime_type, duration, cid) = crate::bilibili::resolve_audio_stream(
        &state.bili_session,
        video_id.trim(),
        page_num,
        fallback_proxy.as_deref(),
    )
    .await?;
    let url_count = urls.len();
    let created_at = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let token = state
        .audio_proxy
        .register(crate::engine::audio_proxy::ProxiedAudio {
            urls,
            mime_type: mime_type.clone(),
            fallback_proxy,
            created_at,
        })
        .await;
    let stream_url = format!("http://127.0.0.1:{}/bili?token={}", state.audio_proxy_port, token);
    crate::diag::log(
        "bili_audio",
        &format!(
            "resolved vid={} p={} cid={} urls={} dur={}",
            video_id.trim(),
            page_num,
            cid,
            url_count,
            duration
        ),
    );
    Ok(crate::models::BiliAudioStream {
        stream_url,
        duration,
        cid,
        mime_type,
    })
}

struct PanelBlurGuard<'a> {
    app: AppHandle,
    flag: &'a std::sync::atomic::AtomicBool,
}

impl<'a> PanelBlurGuard<'a> {
    fn new(app: AppHandle, state: &'a AppState) -> Self {
        state
            .suppress_panel_blur
            .store(true, std::sync::atomic::Ordering::SeqCst);
        Self {
            app,
            flag: &state.suppress_panel_blur,
        }
    }
}

impl Drop for PanelBlurGuard<'_> {
    fn drop(&mut self) {
        self.flag
            .store(false, std::sync::atomic::Ordering::SeqCst);
        if let Some(st) = self.app.try_state::<AppState>() {
            *st.last_panel_show_ms.lock().unwrap() = window::now_ms();
        }
        if let Some(panel) = self.app.get_webview_window("panel") {
            let _ = panel.show();
            let _ = panel.set_focus();
        }
    }
}

pub async fn merge_local_paths(
    state: &AppState,
    paths: Vec<std::path::PathBuf>,
) -> Result<crate::models::LocalImportResult, String> {
    let scanned = tokio::task::spawn_blocking(move || {
        let entries = crate::sources::local::scan_audio_entries(&paths);
        let mut tracks = Vec::new();
        for (p, folder) in entries {
            if let Some(mut t) = crate::sources::local::track_from_local_path(&p) {
                t.local_folder = Some(folder);
                tracks.push(t);
            }
        }
        tracks
    })
    .await
    .map_err(|e| format!("扫描本地音频失败: {}", e))?;

    let mut guard = state.persisted.lock().await;
    let mut index_by_id: std::collections::HashMap<String, usize> = guard
        .local_library
        .iter()
        .enumerate()
        .map(|(i, t)| (t.video_id.clone(), i))
        .collect();
    let mut added = 0usize;
    let mut skipped = 0usize;
    let mut dirty = false;
    for t in scanned {
        if let Some(&idx) = index_by_id.get(&t.video_id) {
            let incoming_folder = t.local_folder.as_deref().unwrap_or("");
            let existing = &mut guard.local_library[idx];
            let existing_empty = existing
                .local_folder
                .as_deref()
                .map(|s| s.is_empty())
                .unwrap_or(true);
            if existing_empty && !incoming_folder.is_empty() {
                existing.local_folder = Some(incoming_folder.to_string());
                dirty = true;
            }
            skipped += 1;
        } else {
            index_by_id.insert(t.video_id.clone(), guard.local_library.len());
            guard.local_library.push(t);
            added += 1;
            dirty = true;
        }
    }
    if dirty {
        storage::save_state_atomic(&state.state_path, &guard)?;
    }
    Ok(crate::models::LocalImportResult {
        added,
        skipped,
        library: guard.local_library.clone(),
    })
}

#[tauri::command]
pub async fn pick_local_files(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<crate::models::LocalImportResult, String> {
    use tauri_plugin_dialog::DialogExt;
    let _guard = PanelBlurGuard::new(app.clone(), &state);
    let (tx, rx) = tokio::sync::oneshot::channel();
    app.dialog()
        .file()
        .set_title("选择本地音频文件")
        .add_filter("音频文件", crate::sources::local::SUPPORTED_EXTENSIONS)
        .pick_files(move |files| {
            let _ = tx.send(files);
        });
    let picked = rx.await.ok().flatten().unwrap_or_default();
    if picked.is_empty() {
        let lib = state.persisted.lock().await.local_library.clone();
        return Ok(crate::models::LocalImportResult {
            added: 0,
            skipped: 0,
            library: lib,
        });
    }
    let paths: Vec<std::path::PathBuf> = picked.into_iter().filter_map(|fp| fp.into_path().ok()).collect();
    merge_local_paths(&state, paths).await
}

#[tauri::command]
pub async fn pick_local_folder(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<crate::models::LocalImportResult, String> {
    use tauri_plugin_dialog::DialogExt;
    let _guard = PanelBlurGuard::new(app.clone(), &state);
    let (tx, rx) = tokio::sync::oneshot::channel();
    app.dialog()
        .file()
        .set_title("选择本地音乐文件夹")
        .pick_folder(move |folder| {
            let _ = tx.send(folder);
        });
    let Some(folder) = rx.await.ok().flatten() else {
        let lib = state.persisted.lock().await.local_library.clone();
        return Ok(crate::models::LocalImportResult {
            added: 0,
            skipped: 0,
            library: lib,
        });
    };
    let Ok(path) = folder.into_path() else {
        let lib = state.persisted.lock().await.local_library.clone();
        return Ok(crate::models::LocalImportResult {
            added: 0,
            skipped: 0,
            library: lib,
        });
    };
    merge_local_paths(&state, vec![path]).await
}

#[tauri::command]
pub async fn import_local_paths(
    state: State<'_, AppState>,
    paths: Vec<String>,
) -> Result<crate::models::LocalImportResult, String> {
    let pbs: Vec<std::path::PathBuf> = paths
        .into_iter()
        .map(|s| std::path::PathBuf::from(s.trim()))
        .collect();
    merge_local_paths(&state, pbs).await
}

#[tauri::command]
pub async fn remove_local_track(
    state: State<'_, AppState>,
    video_id: String,
) -> Result<Vec<Track>, String> {
    let mut guard = state.persisted.lock().await;
    guard.local_library.retain(|t| t.video_id != video_id);
    storage::save_state_atomic(&state.state_path, &guard)?;
    Ok(guard.local_library.clone())
}

#[tauri::command]
pub async fn remove_local_tracks(
    state: State<'_, AppState>,
    video_ids: Vec<String>,
) -> Result<Vec<Track>, String> {
    let targets: std::collections::HashSet<String> = video_ids
        .into_iter()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .collect();
    let mut guard = state.persisted.lock().await;
    if !targets.is_empty() {
        let before = guard.local_library.len();
        guard.local_library.retain(|t| !targets.contains(&t.video_id));
        if guard.local_library.len() != before {
            storage::save_state_atomic(&state.state_path, &guard)?;
        }
    }
    Ok(guard.local_library.clone())
}

#[tauri::command]
pub async fn check_local_missing(state: State<'_, AppState>) -> Result<Vec<String>, String> {
    let lib = state.persisted.lock().await.local_library.clone();
    tokio::task::spawn_blocking(move || crate::sources::local::check_missing_ids(&lib))
        .await
        .map_err(|e| format!("检查本地文件状态失败: {}", e))
}

#[tauri::command]
pub async fn prune_local_missing(
    state: State<'_, AppState>,
) -> Result<crate::models::LocalImportResult, String> {
    let lib = state.persisted.lock().await.local_library.clone();
    let missing: std::collections::HashSet<String> =
        tokio::task::spawn_blocking(move || crate::sources::local::check_missing_ids(&lib))
            .await
            .map_err(|e| format!("检查失效文件失败: {}", e))?
            .into_iter()
            .collect();
    let mut guard = state.persisted.lock().await;
    let before = guard.local_library.len();
    guard.local_library.retain(|t| !missing.contains(&t.video_id));
    let removed = before.saturating_sub(guard.local_library.len());
    if removed > 0 {
        storage::save_state_atomic(&state.state_path, &guard)?;
    }
    Ok(crate::models::LocalImportResult {
        added: 0,
        skipped: removed,
        library: guard.local_library.clone(),
    })
}

#[tauri::command]
pub async fn resolve_local_audio(
    state: State<'_, AppState>,
    local_path: String,
) -> Result<crate::models::DirectAudioStream, String> {
    if state.audio_proxy_port == 0 {
        return Err("本地音频代理未启动".to_string());
    }
    let path = std::path::PathBuf::from(local_path.trim());
    if !path.is_file() {
        return Err("本地音频文件不存在或已被移动".to_string());
    }
    let mime_type = crate::sources::local::mime_type_for_path(&path).to_string();
    let p_dur = path.clone();
    let duration = tokio::task::spawn_blocking(move || crate::sources::local::read_duration_secs(&p_dur))
        .await
        .unwrap_or(0);
    let token = state
        .audio_proxy
        .register_local(path, mime_type.clone())
        .await;
    let stream_url = format!("http://127.0.0.1:{}/local?token={}", state.audio_proxy_port, token);
    Ok(crate::models::DirectAudioStream {
        stream_url,
        duration,
        mime_type,
    })
}

#[tauri::command]
pub async fn reveal_local_file(local_path: String) -> Result<(), String> {
    let trimmed = local_path.trim();
    let path = std::path::Path::new(trimmed);
    if !path.exists() {
        return Err("本地音频文件不存在或已被移动".to_string());
    }
    #[cfg(windows)]
    {
        std::process::Command::new("explorer.exe")
            .arg("/select,")
            .arg(trimmed)
            .spawn()
            .map_err(|e| format!("打开资源管理器失败: {}", e))?;
        Ok(())
    }
    #[cfg(not(windows))]
    {
        let target = path.parent().unwrap_or(path);
        std::process::Command::new("xdg-open")
            .arg(target)
            .spawn()
            .map_err(|e| format!("打开目录失败: {}", e))?;
        Ok(())
    }
}

fn build_podcast_overview(
    feeds: &[crate::models::PodcastFeed],
    cache: &crate::sources::podcast::PodcastCache,
) -> crate::models::PodcastOverview {
    let mut recent: Vec<crate::models::PodcastEpisodeItem> = Vec::new();
    for list in cache.feeds.values() {
        recent.extend(list.iter().cloned());
    }
    recent.sort_by(|a, b| b.pub_ts.cmp(&a.pub_ts));
    let mut seen = std::collections::HashSet::new();
    recent.retain(|ep| seen.insert(ep.video_id.clone()));
    recent.truncate(crate::sources::podcast::RECENT_TIMELINE_LIMIT);
    let mut sorted_feeds = feeds.to_vec();
    crate::sources::podcast::sort_podcast_feeds(&mut sorted_feeds);
    crate::models::PodcastOverview {
        feeds: sorted_feeds,
        recent_items: recent,
    }
}

#[tauri::command]
pub async fn clear_local_library(state: State<'_, AppState>) -> Result<usize, String> {
    let mut guard = state.persisted.lock().await;
    let count = guard.local_library.len();
    if count > 0 {
        guard.local_library.clear();
        storage::save_state_atomic(&state.state_path, &guard)?;
    }
    Ok(count)
}

#[tauri::command]
pub async fn get_podcast_overview(
    state: State<'_, AppState>,
) -> Result<crate::models::PodcastOverview, String> {
    let dir = state.app_data_dir.clone();
    let (cache, repaired) = tokio::task::spawn_blocking(move || {
        let mut c = crate::sources::podcast::load_cache(&dir);
        let changed = crate::sources::podcast::repair_cache(&mut c);
        if changed {
            let _ = crate::sources::podcast::save_cache_atomic(&dir, &c);
        }
        (c, changed)
    })
    .await
    .unwrap_or_default();

    let mut guard = state.persisted.lock().await;
    if repaired {
        let mut state_dirty = false;
        for f in &mut guard.podcast_feeds {
            if let Some(list) = cache.feeds.get(&f.id) {
                if f.item_count != list.len() {
                    f.item_count = list.len();
                    state_dirty = true;
                }
            }
        }
        if state_dirty {
            let _ = storage::save_state_atomic(&state.state_path, &guard);
        }
    }
    Ok(build_podcast_overview(&guard.podcast_feeds, &cache))
}

#[tauri::command]
pub async fn get_podcast_feed_episodes(
    state: State<'_, AppState>,
    feed_id: String,
) -> Result<Vec<crate::models::PodcastEpisodeItem>, String> {
    let dir = state.app_data_dir.clone();
    let fid = feed_id.trim().to_string();
    let items = tokio::task::spawn_blocking(move || {
        let mut cache = crate::sources::podcast::load_cache(&dir);
        if crate::sources::podcast::repair_cache(&mut cache) {
            let _ = crate::sources::podcast::save_cache_atomic(&dir, &cache);
        }
        cache.feeds.get(&fid).cloned().unwrap_or_default()
    })
    .await
    .unwrap_or_default();
    Ok(items)
}

#[tauri::command]
pub async fn resolve_xiaoyuzhou_episode(
    state: State<'_, AppState>,
    url: String,
) -> Result<crate::models::PodcastEpisodeItem, String> {
    let proxy = {
        let guard = state.persisted.lock().await;
        resolve_effective_proxy(&guard.settings)
    };
    crate::sources::podcast::fetch_xiaoyuzhou_episode(url.trim(), proxy.as_deref()).await
}

#[tauri::command]
pub async fn subscribe_podcast_input(
    state: State<'_, AppState>,
    input: String,
) -> Result<crate::models::PodcastOverview, String> {
    let raw = input.trim().to_string();
    if raw.is_empty() {
        return Err("请输入 RSS / 小宇宙节目 / 播客官网链接".to_string());
    }
    if crate::sources::podcast::is_xiaoyuzhou_episode_url(&raw) {
        return Err("这是小宇宙单集链接，可直接点击播放或粘贴到搜索框直播".to_string());
    }
    let normalized = if raw.starts_with("http://") || raw.starts_with("https://") {
        raw
    } else {
        format!("https://{}", raw)
    };
    let proxy = {
        let guard = state.persisted.lock().await;
        resolve_effective_proxy(&guard.settings)
    };
    let Some((feed, items)) =
        crate::sources::podcast::fetch_and_parse_feed(&normalized, "", proxy.as_deref(), None, None)
            .await?
    else {
        return Err("未能获取订阅内容，请确认地址有效".to_string());
    };

    let dir = state.app_data_dir.clone();
    let fid = feed.id.clone();
    let items_clone = items.clone();
    let (cache, had_prev_cache, added_count, merged_len, merged_latest_pub_ts) =
        tokio::task::spawn_blocking(move || {
            let mut c = crate::sources::podcast::load_cache(&dir);
            let existing_items = c.feeds.get(&fid).map(|v| v.as_slice()).unwrap_or(&[]);
            let had_prev = !existing_items.is_empty();
            let (merged, added) =
                crate::sources::podcast::merge_feed_episodes(existing_items, items_clone);
            let m_len = merged.len();
            let m_latest = merged.iter().map(|i| i.pub_ts).max().unwrap_or(0);
            c.feeds.insert(fid, merged);
            let _ = crate::sources::podcast::save_cache_atomic(&dir, &c);
            (c, had_prev, added, m_len, m_latest)
        })
        .await
        .map_err(|e| format!("保存播客缓存失败: {}", e))?;

    let mut guard = state.persisted.lock().await;
    let mut updated = feed;
    updated.item_count = merged_len;
    updated.latest_pub_ts = merged_latest_pub_ts.max(updated.latest_pub_ts);
    if let Some(existing) = guard
        .podcast_feeds
        .iter_mut()
        .find(|f| f.id == updated.id || f.feed_url == updated.feed_url)
    {
        let had_baseline = had_prev_cache || existing.last_fetched_at > 0;
        updated.unread_count = crate::sources::podcast::compute_updated_unread_count(
            existing.unread_count,
            had_baseline,
            added_count,
            merged_len,
        );
        *existing = updated;
    } else {
        guard.podcast_feeds.insert(0, updated);
    }
    storage::save_state_atomic(&state.state_path, &guard)?;
    Ok(build_podcast_overview(&guard.podcast_feeds, &cache))
}

#[tauri::command]
pub async fn refresh_podcasts(
    app: AppHandle,
    state: State<'_, AppState>,
    feed_id: Option<String>,
    force: bool,
) -> Result<crate::models::PodcastRefreshResult, String> {
    let (all_feeds, proxy) = {
        let guard = state.persisted.lock().await;
        (
            guard.podcast_feeds.clone(),
            resolve_effective_proxy(&guard.settings),
        )
    };
    let targets: Vec<crate::models::PodcastFeed> = if let Some(ref fid) = feed_id {
        all_feeds.iter().filter(|f| &f.id == fid).cloned().collect()
    } else {
        all_feeds.clone()
    };

    let dir = state.app_data_dir.clone();
    let mut cache = tokio::task::spawn_blocking(move || crate::sources::podcast::load_cache(&dir))
        .await
        .unwrap_or_default();

    if targets.is_empty() {
        return Ok(crate::models::PodcastRefreshResult {
            updated_feeds: 0,
            failed_feeds: 0,
            skipped_304: 0,
            new_items: 0,
            overview: build_podcast_overview(&all_feeds, &cache),
        });
    }

    let (total, mut rx) =
        crate::sources::podcast::spawn_refresh_feeds_stream(targets, proxy, force);
    if total == 0 {
        return Ok(crate::models::PodcastRefreshResult {
            updated_feeds: 0,
            failed_feeds: 0,
            skipped_304: 0,
            new_items: 0,
            overview: build_podcast_overview(&all_feeds, &cache),
        });
    }

    let mut updated_feeds = 0usize;
    let mut failed_feeds = 0usize;
    let mut skipped_304 = 0usize;
    let mut new_items = 0usize;
    let mut done = 0usize;

    while let Some((fid, outcome)) = rx.recv().await {
        done += 1;
        let now = crate::sources::podcast::unix_now_secs();
        let mut feed_new_count = 0usize;
        let mut cache_dirty = false;

        let overview = {
            let mut guard = state.persisted.lock().await;
            let mut state_dirty = false;
            match outcome {
                Ok(None) => {
                    skipped_304 += 1;
                    if let Some(f) = guard.podcast_feeds.iter_mut().find(|x| x.id == fid) {
                        f.last_fetched_at = now;
                        state_dirty = true;
                    }
                }
                Ok(Some((new_feed, items))) => {
                    let exists = guard.podcast_feeds.iter().any(|x| x.id == fid);
                    if exists {
                        let (merged, cnt, had_prev_cache) = {
                            let existing_items =
                                cache.feeds.get(&fid).map(|v| v.as_slice()).unwrap_or(&[]);
                            let had_prev = !existing_items.is_empty();
                            let (m, c) =
                                crate::sources::podcast::merge_feed_episodes(existing_items, items);
                            (m, c, had_prev)
                        };
                        feed_new_count = cnt;
                        new_items += cnt;
                        let merged_len = merged.len();
                        let merged_latest_pub_ts = merged
                            .iter()
                            .map(|i| i.pub_ts)
                            .max()
                            .unwrap_or(new_feed.latest_pub_ts);
                        if let Some(f) = guard.podcast_feeds.iter_mut().find(|x| x.id == fid) {
                            let had_baseline = had_prev_cache || f.last_fetched_at > 0;
                            f.title = if !new_feed.title.is_empty() {
                                new_feed.title
                            } else {
                                f.title.clone()
                            };
                            f.kind = new_feed.kind;
                            f.author = new_feed.author;
                            if !new_feed.thumb.is_empty() {
                                f.thumb = new_feed.thumb;
                            }
                            f.last_fetched_at = now;
                            if new_feed.etag.is_some() {
                                f.etag = new_feed.etag;
                            }
                            if new_feed.last_modified.is_some() {
                                f.last_modified = new_feed.last_modified;
                            }
                            f.latest_pub_ts = merged_latest_pub_ts;
                            f.item_count = merged_len;
                            f.unread_count = crate::sources::podcast::compute_updated_unread_count(
                                f.unread_count,
                                had_baseline,
                                cnt,
                                merged_len,
                            );
                            state_dirty = true;
                        }
                        cache.feeds.insert(fid.clone(), merged);
                        cache_dirty = true;
                        updated_feeds += 1;
                    }
                }
                Err(e) => {
                    failed_feeds += 1;
                    crate::diag::log("podcast", &format!("refresh failed feed={}: {}", fid, e));
                }
            }
            if state_dirty {
                let _ = storage::save_state_atomic(&state.state_path, &guard);
            }
            build_podcast_overview(&guard.podcast_feeds, &cache)
        };

        if cache_dirty {
            let dir_save = state.app_data_dir.clone();
            let cache_snap = cache.clone();
            let _ = tokio::task::spawn_blocking(move || {
                crate::sources::podcast::save_cache_atomic(&dir_save, &cache_snap)
            })
            .await;
        }

        let _ = app.emit(
            "podcast:refresh-progress",
            &crate::models::PodcastRefreshProgress {
                feed_id: fid,
                done,
                total,
                new_items: feed_new_count,
                overview,
            },
        );
    }

    let final_feeds = state.persisted.lock().await.podcast_feeds.clone();
    let final_overview = build_podcast_overview(&final_feeds, &cache);

    Ok(crate::models::PodcastRefreshResult {
        updated_feeds,
        failed_feeds,
        skipped_304,
        new_items,
        overview: final_overview,
    })
}

#[tauri::command]
pub async fn clear_podcast_cache(
    state: State<'_, AppState>,
) -> Result<crate::models::PodcastOverview, String> {
    let feeds = {
        let mut guard = state.persisted.lock().await;
        for f in &mut guard.podcast_feeds {
            f.item_count = 0;
            f.unread_count = 0;
            f.latest_pub_ts = 0;
            f.etag = None;
            f.last_modified = None;
            f.last_fetched_at = 0;
        }
        storage::save_state_atomic(&state.state_path, &guard)?;
        guard.podcast_feeds.clone()
    };

    let dir = state.app_data_dir.clone();
    let empty_cache = crate::sources::podcast::PodcastCache::default();
    let cache_to_save = empty_cache.clone();
    tokio::task::spawn_blocking(move || {
        crate::sources::podcast::save_cache_atomic(&dir, &cache_to_save)
    })
    .await
    .map_err(|e| format!("清空播客缓存失败: {}", e))??;

    Ok(build_podcast_overview(&feeds, &empty_cache))
}

#[tauri::command]
pub async fn clear_podcast_feeds(
    state: State<'_, AppState>,
) -> Result<crate::models::PodcastOverview, String> {
    {
        let mut guard = state.persisted.lock().await;
        guard.podcast_feeds.clear();
        storage::save_state_atomic(&state.state_path, &guard)?;
    }

    let dir = state.app_data_dir.clone();
    tokio::task::spawn_blocking(move || {
        crate::sources::podcast::save_cache_atomic(&dir, &crate::sources::podcast::PodcastCache::default())
    })
    .await
    .map_err(|e| format!("清空播客缓存失败: {}", e))??;

    Ok(crate::models::PodcastOverview {
        feeds: Vec::new(),
        recent_items: Vec::new(),
    })
}

#[tauri::command]
pub async fn mark_podcast_feed_read(
    state: State<'_, AppState>,
    feed_id: String,
) -> Result<crate::models::PodcastOverview, String> {
    let fid = feed_id.trim().to_string();
    let feeds = {
        let mut guard = state.persisted.lock().await;
        let mut dirty = false;
        if let Some(f) = guard.podcast_feeds.iter_mut().find(|x| x.id == fid) {
            if f.unread_count > 0 {
                f.unread_count = 0;
                dirty = true;
            }
        }
        if dirty {
            storage::save_state_atomic(&state.state_path, &guard)?;
        }
        guard.podcast_feeds.clone()
    };
    let dir = state.app_data_dir.clone();
    let cache = tokio::task::spawn_blocking(move || crate::sources::podcast::load_cache(&dir))
        .await
        .unwrap_or_default();
    Ok(build_podcast_overview(&feeds, &cache))
}

#[tauri::command]
pub async fn remove_podcast_feed(
    state: State<'_, AppState>,
    feed_id: String,
) -> Result<crate::models::PodcastOverview, String> {
    let mut guard = state.persisted.lock().await;
    guard.podcast_feeds.retain(|f| f.id != feed_id);
    storage::save_state_atomic(&state.state_path, &guard)?;
    let feeds = guard.podcast_feeds.clone();
    drop(guard);

    let dir = state.app_data_dir.clone();
    let fid = feed_id;
    let cache = tokio::task::spawn_blocking(move || {
        let mut c = crate::sources::podcast::load_cache(&dir);
        c.feeds.remove(&fid);
        let _ = crate::sources::podcast::save_cache_atomic(&dir, &c);
        c
    })
    .await
    .unwrap_or_default();
    Ok(build_podcast_overview(&feeds, &cache))
}

#[tauri::command]
pub async fn pick_opml_file(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<Vec<crate::models::OpmlCandidate>, String> {
    use tauri_plugin_dialog::DialogExt;
    let _guard = PanelBlurGuard::new(app.clone(), &state);
    let (tx, rx) = tokio::sync::oneshot::channel();
    app.dialog()
        .file()
        .set_title("导入 OPML 订阅文件")
        .add_filter("OPML / XML", &["opml", "xml"])
        .pick_file(move |file| {
            let _ = tx.send(file);
        });
    let Some(picked) = rx.await.ok().flatten() else {
        return Ok(Vec::new());
    };
    let path = picked
        .into_path()
        .map_err(|_| "无法读取所选文件路径".to_string())?;
    let text = std::fs::read_to_string(&path).map_err(|e| format!("读取 OPML 文件失败: {}", e))?;
    crate::sources::podcast::parse_opml(&text)
}

#[tauri::command]
pub async fn import_opml_feeds(
    app: AppHandle,
    state: State<'_, AppState>,
    items: Vec<crate::models::OpmlCandidate>,
) -> Result<crate::models::PodcastRefreshResult, String> {
    let mut added_feeds = Vec::new();
    {
        let mut guard = state.persisted.lock().await;
        let mut existing: std::collections::HashSet<String> = guard
            .podcast_feeds
            .iter()
            .map(|f| f.feed_url.to_ascii_lowercase())
            .collect();
        for c in items {
            let url = c.feed_url.trim().to_string();
            if url.is_empty() || !existing.insert(url.to_ascii_lowercase()) {
                continue;
            }
            let feed = crate::models::PodcastFeed {
                id: crate::sources::podcast::feed_id_for_url(&url),
                title: if !c.title.trim().is_empty() {
                    c.title.trim().to_string()
                } else {
                    url.clone()
                },
                feed_url: url,
                kind: if !c.kind.is_empty() { c.kind } else { "rss".to_string() },
                author: String::new(),
                thumb: String::new(),
                last_fetched_at: 0,
                etag: None,
                last_modified: None,
                latest_pub_ts: 0,
                item_count: 0,
                unread_count: 0,
            };
            added_feeds.push(feed.clone());
            guard.podcast_feeds.push(feed);
        }
        storage::save_state_atomic(&state.state_path, &guard)?;
    }

    if added_feeds.is_empty() {
        let feeds = state.persisted.lock().await.podcast_feeds.clone();
        let dir = state.app_data_dir.clone();
        let cache = tokio::task::spawn_blocking(move || crate::sources::podcast::load_cache(&dir))
            .await
            .unwrap_or_default();
        return Ok(crate::models::PodcastRefreshResult {
            updated_feeds: 0,
            failed_feeds: 0,
            skipped_304: 0,
            new_items: 0,
            overview: build_podcast_overview(&feeds, &cache),
        });
    }

    refresh_podcasts(app, state, None, true).await
}

#[tauri::command]
pub async fn resolve_podcast_audio(
    state: State<'_, AppState>,
    audio_url: String,
) -> Result<crate::models::DirectAudioStream, String> {
    if state.audio_proxy_port == 0 {
        return Err("本地音频代理未启动".to_string());
    }
    let url = audio_url.trim().to_string();
    if !(url.starts_with("http://") || url.starts_with("https://")) {
        return Err("播客音频地址无效".to_string());
    }
    if crate::sources::podcast::is_image_url(&url) {
        return Err("该条目的媒体链接是图片而非音频流，请刷新订阅源后重试".to_string());
    }
    let fallback_proxy = {
        let guard = state.persisted.lock().await;
        resolve_effective_proxy(&guard.settings)
    };
    let lower = url.to_ascii_lowercase();
    let mime_type = if lower.contains(".m4a") || lower.contains(".mp4") {
        "audio/mp4"
    } else if lower.contains(".flac") {
        "audio/flac"
    } else if lower.contains(".wav") {
        "audio/wav"
    } else {
        "audio/mpeg"
    }
    .to_string();
    let token = state
        .audio_proxy
        .register_podcast(crate::engine::audio_proxy::PodcastAudioEntry {
            url,
            mime_type: mime_type.clone(),
            fallback_proxy,
            created_at: crate::sources::podcast::unix_now_secs(),
        })
        .await;
    let stream_url = format!("http://127.0.0.1:{}/podcast?token={}", state.audio_proxy_port, token);
    Ok(crate::models::DirectAudioStream {
        stream_url,
        duration: 0,
        mime_type,
    })
}

#[tauri::command]
pub async fn web_player_load(
    app: AppHandle,
    state: State<'_, AppState>,
    video_id: String,
    start_seconds: u64,
    volume: u8,
    muted: bool,
    source: Option<String>,
    page: Option<u32>,
) -> Result<(), String> {
    let enable_fade = {
        let guard = state.persisted.lock().await;
        guard.settings.enable_audio_fade
    };
    let src = source.as_deref().unwrap_or("youtube");
    crate::engine::web_player::load_video(
        &app,
        src,
        video_id.trim(),
        start_seconds,
        volume,
        muted,
        page.unwrap_or(1),
        enable_fade,
    )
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
pub async fn open_bilibili_login(app: AppHandle) -> Result<(), String> {
    crate::engine::web_player::open_bilibili_login(&app)
}

#[tauri::command]
pub async fn open_data_dir(state: State<'_, AppState>) -> Result<(), String> {
    let dir = state.app_data_dir.clone();
    std::fs::create_dir_all(&dir).map_err(|e| format!("创建数据目录失败: {}", e))?;
    #[cfg(windows)]
    std::process::Command::new("explorer")
        .arg(&dir)
        .spawn()
        .map_err(|e| format!("打开诊断日志目录失败: {}", e))?;
    #[cfg(not(windows))]
    std::process::Command::new("xdg-open")
        .arg(&dir)
        .spawn()
        .map_err(|e| format!("打开诊断日志目录失败: {}", e))?;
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
