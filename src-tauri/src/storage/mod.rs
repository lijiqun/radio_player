use crate::models::{AppSettings, CollectionProgress, LastSession, PersistedState, Track};
use std::fs;
use std::path::{Path, PathBuf};

pub fn state_file_path(app_data_dir: &Path) -> PathBuf {
    app_data_dir.join("state.json")
}

pub fn load_state_from_path(path: &Path) -> PersistedState {
    match fs::read_to_string(path) {
        Ok(text) => serde_json::from_str::<PersistedState>(&text).unwrap_or_default(),
        Err(_) => PersistedState::default(),
    }
}

pub fn save_state_atomic(path: &Path, state: &PersistedState) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("创建数据目录失败: {}", e))?;
    }
    let tmp = path.with_extension("json.tmp");
    let json = serde_json::to_string_pretty(state).map_err(|e| format!("序列化状态失败: {}", e))?;
    fs::write(&tmp, json).map_err(|e| format!("写入临时文件失败: {}", e))?;
    if path.exists() {
        // Windows 覆盖 rename 前先移除或使用 rename 替换
        let _ = fs::remove_file(path);
    }
    fs::rename(&tmp, path).map_err(|e| format!("保存状态文件失败: {}", e))?;
    Ok(())
}

/// 按显式 video_id 保存播放进度，彻底防止换曲瞬间串键
pub fn set_progress(state: &mut PersistedState, video_id: &str, seconds: u64) {
    let id = video_id.trim();
    if id.is_empty() {
        return;
    }
    if seconds == 0 {
        state.progress_map.remove(id);
    } else {
        state.progress_map.insert(id.to_string(), seconds);
    }
}

pub fn clear_progress(state: &mut PersistedState, video_id: &str) {
    state.progress_map.remove(video_id.trim());
}

pub fn clear_all_progress(state: &mut PersistedState) -> usize {
    let count = state.progress_map.len() + state.collection_progress.len();
    state.progress_map.clear();
    state.collection_progress.clear();
    count
}

pub fn set_collection_progress(
    state: &mut PersistedState,
    key: &str,
    progress: Option<CollectionProgress>,
) {
    let k = key.trim();
    if k.is_empty() {
        return;
    }
    match progress {
        Some(p) => {
            state.collection_progress.insert(k.to_string(), p);
        }
        None => {
            state.collection_progress.remove(k);
        }
    }
}

pub fn set_queue(state: &mut PersistedState, queue: Vec<Track>, q_index: i32) {
    state.queue = queue.into_iter().filter(|t| !t.video_id.is_empty()).collect();
    if state.queue.is_empty() {
        state.q_index = -1;
    } else if q_index >= state.queue.len() as i32 {
        state.q_index = 0;
    } else {
        state.q_index = q_index;
    }
}

pub fn set_favorites(state: &mut PersistedState, favorites: Vec<Track>) {
    state.favorites = favorites
        .into_iter()
        .filter(|t| !t.video_id.is_empty())
        .collect();
}

pub const RECENT_HISTORY_LIMIT: usize = 80;

pub fn set_recent_history(state: &mut PersistedState, history: Vec<Track>) {
    let mut seen = std::collections::HashSet::new();
    let mut out = Vec::new();
    for t in history {
        let id = t.video_id.trim();
        if id.is_empty() {
            continue;
        }
        let key = if t.single_episode == Some(true) {
            format!(
                "{}:{}#p{}",
                t.source.to_lowercase(),
                id,
                t.page.unwrap_or(1).max(1)
            )
        } else {
            format!("{}:{}", t.source.to_lowercase(), id)
        };
        if seen.insert(key) {
            out.push(t);
            if out.len() >= RECENT_HISTORY_LIMIT {
                break;
            }
        }
    }
    state.recent_history = out;
}

pub fn set_local_library(state: &mut PersistedState, items: Vec<Track>) {
    let mut seen = std::collections::HashSet::new();
    let mut out = Vec::new();
    for t in items {
        let id = t.video_id.trim();
        if id.is_empty() {
            continue;
        }
        if seen.insert(id.to_string()) {
            out.push(t);
        }
    }
    state.local_library = out;
}

pub fn set_search_history(state: &mut PersistedState, history: Vec<String>) {
    state.search_history = history
        .into_iter()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .take(10)
        .collect();
}

pub fn set_settings(state: &mut PersistedState, settings: AppSettings) {
    state.settings = settings;
}

pub fn set_last_session(state: &mut PersistedState, item: Option<Track>, ts: u64) {
    state.last_session = item.map(|i| LastSession { item: i, ts });
}

pub fn repair_persisted_state(state: &mut PersistedState) -> bool {
    let mut dirty = false;
    for t in &mut state.queue {
        if crate::sources::podcast::repair_track(t) {
            dirty = true;
        }
    }
    for t in &mut state.favorites {
        if crate::sources::podcast::repair_track(t) {
            dirty = true;
        }
    }
    for t in &mut state.recent_history {
        if crate::sources::podcast::repair_track(t) {
            dirty = true;
        }
    }
    if let Some(ref mut ls) = state.last_session {
        if crate::sources::podcast::repair_track(&mut ls.item) {
            dirty = true;
        }
    }
    for f in &mut state.podcast_feeds {
        if f.kind == "rss" {
            let guessed = crate::sources::podcast::guess_kind(&f.feed_url, "");
            if guessed != "rss" {
                f.kind = guessed.to_string();
                f.etag = None;
                f.last_modified = None;
                f.last_fetched_at = 0;
                dirty = true;
            }
        }
    }
    dirty
}

pub fn apply_duration_to_lists(state: &mut PersistedState, video_id: &str, duration: &str) -> bool {
    let mut dirty = false;
    for t in &mut state.queue {
        if t.video_id == video_id && t.single_episode != Some(true) && t.duration != duration {
            t.duration = duration.to_string();
            dirty = true;
        }
    }
    for t in &mut state.favorites {
        if t.video_id == video_id && t.single_episode != Some(true) && t.duration != duration {
            t.duration = duration.to_string();
            dirty = true;
        }
    }
    for t in &mut state.recent_history {
        if t.video_id == video_id && t.single_episode != Some(true) && t.duration != duration {
            t.duration = duration.to_string();
            dirty = true;
        }
    }
    for t in &mut state.local_library {
        if t.video_id == video_id && t.duration != duration {
            t.duration = duration.to_string();
            dirty = true;
        }
    }
    if let Some(ref mut ls) = state.last_session {
        if ls.item.video_id == video_id
            && ls.item.single_episode != Some(true)
            && ls.item.duration != duration
        {
            ls.item.duration = duration.to_string();
            dirty = true;
        }
    }
    dirty
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    #[test]
    fn progress_saved_by_explicit_video_id_no_cross_contamination() {
        let mut st = PersistedState::default();
        set_progress(&mut st, "oldVideo123", 125);
        set_progress(&mut st, "newVideo456", 0);
        assert_eq!(st.progress_map.get("oldVideo123").copied(), Some(125));
        assert_eq!(st.progress_map.get("newVideo456"), None);
        clear_progress(&mut st, "oldVideo123");
        assert!(st.progress_map.is_empty());
    }

    #[test]
    fn atomic_save_and_reload_roundtrip() {
        let nonce = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let path = std::env::temp_dir().join(format!("radio_player_test_{}.json", nonce));
        let mut st = PersistedState::default();
        st.settings.theme = "vinyl-hi-fi".to_string();
        st.queue.push(Track {
            video_id: "dQw4w9WgXcQ".to_string(),
            title: "Test Track".to_string(),
            channel: "Artist".to_string(),
            duration: "3:33".to_string(),
            vc: 1000,
            pub_text: "1年前".to_string(),
            source: "youtube".to_string(),
            thumb: String::new(),
            page: None,
            single_episode: None,
            local_path: None,
            local_folder: None,
            audio_url: None,
            feed_url: None,
        });
        st.q_index = 0;
        set_progress(&mut st, "dQw4w9WgXcQ", 42);

        save_state_atomic(&path, &st).unwrap();
        let loaded = load_state_from_path(&path);
        let _ = fs::remove_file(&path);

        assert_eq!(loaded.settings.theme, "vinyl-hi-fi");
        assert_eq!(loaded.queue.len(), 1);
        assert_eq!(loaded.q_index, 0);
        assert_eq!(loaded.progress_map.get("dQw4w9WgXcQ").copied(), Some(42));
    }

    #[test]
    fn collection_progress_roundtrip_and_clear() {
        let nonce = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let path = std::env::temp_dir().join(format!("radio_player_col_test_{}.json", nonce));
        let mut st = PersistedState::default();
        set_progress(&mut st, "single123", 15);
        set_collection_progress(
            &mut st,
            "BV17o4y1K7m1",
            Some(CollectionProgress {
                video_id: "BV17o4y1K7m1".to_string(),
                page: 35,
                seconds: 102,
                title: "青花瓷".to_string(),
                updated_at: 1700000000,
            }),
        );
        save_state_atomic(&path, &st).unwrap();
        let mut loaded = load_state_from_path(&path);
        let _ = fs::remove_file(&path);

        let cp = loaded
            .collection_progress
            .get("BV17o4y1K7m1")
            .expect("missing collection progress");
        assert_eq!(cp.page, 35);
        assert_eq!(cp.seconds, 102);
        assert_eq!(cp.title, "青花瓷");

        set_collection_progress(&mut loaded, "BV17o4y1K7m1", None);
        assert!(loaded.collection_progress.is_empty());

        set_collection_progress(
            &mut loaded,
            "season:2410056",
            Some(CollectionProgress {
                video_id: "BV1VMwbztE2e".to_string(),
                page: 1,
                seconds: 88,
                title: "第二集".to_string(),
                updated_at: 1700000100,
            }),
        );
        let cleared = clear_all_progress(&mut loaded);
        assert_eq!(cleared, 2);
        assert!(loaded.progress_map.is_empty());
        assert!(loaded.collection_progress.is_empty());
    }

    #[test]
    fn audio_settings_default_true_and_persist_false() {
        let legacy_json = r#"{"settings":{"theme":"dark"}}"#;
        let parsed: PersistedState = serde_json::from_str(legacy_json).expect("legacy json");
        assert!(parsed.settings.enable_loudness_norm);
        assert!(parsed.settings.enable_audio_fade);

        let nonce = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let path = std::env::temp_dir().join(format!("radio_player_audio_cfg_{}.json", nonce));
        let mut st = PersistedState::default();
        assert!(st.settings.enable_loudness_norm);
        assert!(st.settings.enable_audio_fade);
        st.settings.enable_loudness_norm = false;
        st.settings.enable_audio_fade = false;
        save_state_atomic(&path, &st).unwrap();
        let loaded = load_state_from_path(&path);
        let _ = fs::remove_file(&path);
        assert!(!loaded.settings.enable_loudness_norm);
        assert!(!loaded.settings.enable_audio_fade);
    }

    #[test]
    fn recent_history_dedup_limit_and_duration_backfill() {
        let legacy_json = r#"{"settings":{"theme":"dark"}}"#;
        let parsed: PersistedState = serde_json::from_str(legacy_json).expect("legacy json");
        assert!(parsed.settings.enable_pet_easter_eggs);
        assert!(parsed.recent_history.is_empty());

        let mut st = PersistedState::default();
        let make_track = |id: &str, src: &str| Track {
            video_id: id.to_string(),
            title: format!("Title {}", id),
            channel: "Artist".to_string(),
            duration: String::new(),
            vc: 0,
            pub_text: String::new(),
            source: src.to_string(),
            thumb: String::new(),
            page: None,
            single_episode: None,
            local_path: None,
            local_folder: None,
            audio_url: None,
            feed_url: None,
        };

        let mut items = vec![
            make_track("BV1dup000001", "bilibili"),
            make_track("BV1dup000001", "Bilibili"),
            make_track("yt123456789", "youtube"),
        ];
        for i in 0..90 {
            items.push(make_track(&format!("BV1idx{:06}", i), "bilibili"));
        }
        set_recent_history(&mut st, items);
        assert_eq!(st.recent_history.len(), RECENT_HISTORY_LIMIT);
        assert_eq!(st.recent_history[0].video_id, "BV1dup000001");
        assert_eq!(st.recent_history[1].video_id, "yt123456789");

        assert!(apply_duration_to_lists(&mut st, "BV1dup000001", "4:12"));
        assert_eq!(st.recent_history[0].duration, "4:12");

        let nonce = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let path = std::env::temp_dir().join(format!("radio_player_recent_{}.json", nonce));
        st.settings.enable_pet_easter_eggs = false;
        save_state_atomic(&path, &st).unwrap();
        let loaded = load_state_from_path(&path);
        let _ = fs::remove_file(&path);
        assert_eq!(loaded.recent_history.len(), RECENT_HISTORY_LIMIT);
        assert_eq!(loaded.recent_history[0].duration, "4:12");
        assert!(!loaded.settings.enable_pet_easter_eggs);
    }

    #[test]
    fn local_library_dedup_and_legacy_compat() {
        let legacy_json = r#"{"settings":{"theme":"dark"}}"#;
        let parsed: PersistedState = serde_json::from_str(legacy_json).expect("legacy json");
        assert!(parsed.local_library.is_empty());

        let mut st = PersistedState::default();
        let t1 = Track {
            video_id: "local:0001".to_string(),
            title: "Song A".to_string(),
            channel: "本地音频".to_string(),
            duration: String::new(),
            vc: 0,
            pub_text: String::new(),
            source: "local".to_string(),
            thumb: String::new(),
            page: None,
            single_episode: None,
            local_path: Some("C:/Music/a.mp3".to_string()),
            local_folder: None,
            audio_url: None,
            feed_url: None,
        };
        set_local_library(&mut st, vec![t1.clone(), t1]);
        assert_eq!(st.local_library.len(), 1);
        assert!(apply_duration_to_lists(&mut st, "local:0001", "3:15"));
        assert_eq!(st.local_library[0].duration, "3:15");
    }

    #[test]
    fn single_episode_history_and_duration_isolation() {
        let mut st = PersistedState::default();
        let whole = Track {
            video_id: "BV1multi00001".to_string(),
            title: "合集全集".to_string(),
            channel: "UP".to_string(),
            duration: String::new(),
            vc: 0,
            pub_text: String::new(),
            source: "bilibili".to_string(),
            thumb: String::new(),
            page: None,
            single_episode: None,
            local_path: None,
            local_folder: None,
            audio_url: None,
            feed_url: None,
        };
        let ep12 = Track {
            title: "第12P".to_string(),
            duration: "04:20".to_string(),
            page: Some(12),
            single_episode: Some(true),
            ..whole.clone()
        };
        let ep12_dup = Track {
            title: "第12P 更新".to_string(),
            ..ep12.clone()
        };
        set_recent_history(&mut st, vec![ep12_dup, whole.clone(), ep12.clone()]);
        assert_eq!(st.recent_history.len(), 2);
        assert_eq!(st.recent_history[0].page, Some(12));
        assert_eq!(st.recent_history[1].single_episode, None);

        st.favorites = vec![whole.clone(), ep12.clone()];
        assert!(apply_duration_to_lists(&mut st, "BV1multi00001", "2:30:00"));
        assert_eq!(st.favorites[0].duration, "2:30:00");
        assert_eq!(st.favorites[1].duration, "04:20");
        assert_eq!(st.recent_history[0].duration, "04:20");
        assert_eq!(st.recent_history[1].duration, "2:30:00");
    }
}
