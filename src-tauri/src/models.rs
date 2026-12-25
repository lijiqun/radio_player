use serde::{Deserialize, Serialize};
use std::collections::HashMap;

fn default_source() -> String {
    "youtube".to_string()
}
fn default_page() -> u32 {
    1
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Track {
    pub video_id: String,
    pub title: String,
    #[serde(default)]
    pub channel: String,
    #[serde(default)]
    pub duration: String,
    #[serde(default)]
    pub vc: u64,
    #[serde(default, rename = "pub")]
    pub pub_text: String,
    #[serde(default = "default_source")]
    pub source: String,
    #[serde(default)]
    pub thumb: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub page: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub single_episode: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub local_path: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub local_folder: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub audio_url: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub feed_url: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Episode {
    pub index: u32,
    pub video_id: String,
    pub page: u32,
    pub title: String,
    pub duration: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CollectionProgress {
    pub video_id: String,
    pub page: u32,
    pub seconds: u64,
    #[serde(default)]
    pub title: String,
    #[serde(default)]
    pub updated_at: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct BiliAudioStream {
    pub stream_url: String,
    pub duration: u64,
    pub cid: u64,
    pub mime_type: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct DirectAudioStream {
    pub stream_url: String,
    pub duration: u64,
    pub mime_type: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalImportResult {
    pub added: usize,
    pub skipped: usize,
    pub library: Vec<Track>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PodcastFeed {
    pub id: String,
    pub title: String,
    pub feed_url: String,
    /// rss | youtube | bilibili | xiaoyuzhou
    #[serde(default)]
    pub kind: String,
    #[serde(default)]
    pub author: String,
    #[serde(default)]
    pub thumb: String,
    #[serde(default)]
    pub last_fetched_at: u64,
    #[serde(default)]
    pub etag: Option<String>,
    #[serde(default)]
    pub last_modified: Option<String>,
    #[serde(default)]
    pub latest_pub_ts: u64,
    #[serde(default)]
    pub item_count: usize,
    #[serde(default)]
    pub unread_count: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PodcastEpisodeItem {
    pub video_id: String,
    pub title: String,
    #[serde(default)]
    pub feed_id: String,
    #[serde(default)]
    pub feed_title: String,
    #[serde(default)]
    pub channel: String,
    #[serde(default)]
    pub duration: String,
    #[serde(default)]
    pub duration_secs: u64,
    #[serde(default)]
    pub pub_text: String,
    #[serde(default)]
    pub pub_ts: u64,
    #[serde(default)]
    pub source: String,
    #[serde(default)]
    pub audio_url: String,
    #[serde(default)]
    pub feed_url: String,
    #[serde(default)]
    pub thumb: String,
    #[serde(default)]
    pub chapters: Vec<Chapter>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OpmlCandidate {
    pub title: String,
    pub feed_url: String,
    #[serde(default)]
    pub kind: String,
    #[serde(default)]
    pub category: String,
    #[serde(default)]
    pub selected: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PodcastOverview {
    pub feeds: Vec<PodcastFeed>,
    pub recent_items: Vec<PodcastEpisodeItem>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PodcastRefreshResult {
    pub updated_feeds: usize,
    pub failed_feeds: usize,
    pub skipped_304: usize,
    pub new_items: usize,
    pub overview: PodcastOverview,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PodcastRefreshProgress {
    pub feed_id: String,
    pub done: usize,
    pub total: usize,
    pub new_items: usize,
    pub overview: PodcastOverview,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Chapter {
    pub t: u64,
    pub title: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchResponse {
    pub items: Vec<Track>,
    pub has_more: bool,
    pub mode: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SimilarResponse {
    pub items: Vec<Track>,
    pub tags: Vec<String>,
    pub source: String,
    pub seed_title: String,
    pub filtered_known: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VideoDetail {
    pub video_id: String,
    pub chapters: Vec<Chapter>,
    pub channel_id: Option<String>,
    pub duration: Option<String>,
    #[serde(default)]
    pub title: Option<String>,
    #[serde(default)]
    pub channel: Option<String>,
    #[serde(default)]
    pub thumb: Option<String>,
    #[serde(default)]
    pub episodes: Vec<Episode>,
    #[serde(default)]
    pub collection_kind: String,
    #[serde(default)]
    pub collection_key: String,
    #[serde(default)]
    pub collection_title: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LastSession {
    pub item: Track,
    pub ts: u64,
}

fn default_theme() -> String {
    "dark".to_string()
}
fn default_play_mode() -> String {
    "seq".to_string()
}
fn default_artist_sort() -> String {
    "hot".to_string()
}
fn default_engine_mode() -> String {
    "auto".to_string()
}
fn default_proxy_mode() -> String {
    "system".to_string()
}
fn default_volume() -> u8 {
    100
}
fn default_settings_source() -> String {
    "bilibili".to_string()
}
fn default_tray_icon() -> String {
    "10".to_string()
}
fn default_pet_style() -> String {
    "mini".to_string()
}
fn default_episode_play_mode() -> String {
    "seq".to_string()
}
fn default_true() -> bool {
    true
}
fn default_ambient_master() -> u8 {
    72
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AmbientSettings {
    #[serde(default)]
    pub rain: u8,
    #[serde(default)]
    pub wind: u8,
    #[serde(default)]
    pub fire: u8,
    #[serde(default)]
    pub vinyl: u8,
    #[serde(default = "default_ambient_master")]
    pub master: u8,
    #[serde(default)]
    pub muted: bool,
}

impl Default for AmbientSettings {
    fn default() -> Self {
        Self {
            rain: 0,
            wind: 0,
            fire: 0,
            vinyl: 0,
            master: default_ambient_master(),
            muted: false,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppSettings {
    #[serde(default = "default_theme")]
    pub theme: String,
    #[serde(default = "default_play_mode")]
    pub play_mode: String,
    #[serde(default = "default_artist_sort")]
    pub artist_sort: String,
    #[serde(default = "default_engine_mode")]
    pub engine_mode: String,
    #[serde(default = "default_proxy_mode")]
    pub proxy_mode: String,
    #[serde(default)]
    pub custom_proxy: String,
    #[serde(default)]
    pub api_key: String,
    #[serde(default = "default_volume")]
    pub volume: u8,
    #[serde(default)]
    pub autostart: bool,
    #[serde(default)]
    pub pet_x: Option<f64>,
    #[serde(default)]
    pub pet_y: Option<f64>,
    #[serde(default)]
    pub pet_edge_docked: bool,
    #[serde(default)]
    pub ytdlp_cookie_source: String,
    #[serde(default = "default_settings_source")]
    pub source: String,
    #[serde(default = "default_tray_icon")]
    pub tray_icon: String,
    #[serde(default)]
    pub show_tray_icon: bool,
    #[serde(default = "default_pet_style")]
    pub pet_style: String,
    #[serde(default)]
    pub episode_shuffle: bool,
    #[serde(default = "default_episode_play_mode")]
    pub episode_play_mode: String,
    #[serde(default)]
    pub enable_smtc: bool,
    #[serde(default = "default_true")]
    pub enable_loudness_norm: bool,
    #[serde(default = "default_true")]
    pub enable_audio_fade: bool,
    #[serde(default = "default_true")]
    pub enable_pet_easter_eggs: bool,
    #[serde(default = "default_true")]
    pub enable_spectrum: bool,
    #[serde(default)]
    pub ambient: AmbientSettings,
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            theme: default_theme(),
            play_mode: default_play_mode(),
            artist_sort: default_artist_sort(),
            engine_mode: default_engine_mode(),
            proxy_mode: default_proxy_mode(),
            custom_proxy: String::new(),
            api_key: String::new(),
            volume: default_volume(),
            autostart: false,
            pet_x: None,
            pet_y: None,
            pet_edge_docked: false,
            ytdlp_cookie_source: String::new(),
            source: default_settings_source(),
            tray_icon: default_tray_icon(),
            show_tray_icon: false,
            pet_style: default_pet_style(),
            episode_shuffle: false,
            episode_play_mode: default_episode_play_mode(),
            enable_smtc: false,
            enable_loudness_norm: true,
            enable_audio_fade: true,
            enable_pet_easter_eggs: true,
            enable_spectrum: true,
            ambient: AmbientSettings::default(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Playlist {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub color: String,
    #[serde(default)]
    pub items: Vec<Track>,
    #[serde(default)]
    pub created_at: u64,
    #[serde(default)]
    pub updated_at: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PersistedState {
    #[serde(default)]
    pub settings: AppSettings,
    #[serde(default)]
    pub queue: Vec<Track>,
    #[serde(default = "default_q_index")]
    pub q_index: i32,
    #[serde(default)]
    pub favorites: Vec<Track>,
    #[serde(default)]
    pub playlists: Vec<Playlist>,
    #[serde(default)]
    pub recent_history: Vec<Track>,
    #[serde(default)]
    pub local_library: Vec<Track>,
    #[serde(default)]
    pub podcast_feeds: Vec<PodcastFeed>,
    #[serde(default)]
    pub podcast_played_ids: Vec<String>,
    #[serde(default)]
    pub progress_map: HashMap<String, u64>,
    #[serde(default)]
    pub collection_progress: HashMap<String, CollectionProgress>,
    #[serde(default)]
    pub search_history: Vec<String>,
    #[serde(default)]
    pub last_session: Option<LastSession>,
}

fn default_q_index() -> i32 {
    -1
}

impl Default for PersistedState {
    fn default() -> Self {
        Self {
            settings: AppSettings::default(),
            queue: Vec::new(),
            q_index: -1,
            favorites: Vec::new(),
            playlists: Vec::new(),
            recent_history: Vec::new(),
            local_library: Vec::new(),
            podcast_feeds: Vec::new(),
            podcast_played_ids: Vec::new(),
            progress_map: HashMap::new(),
            collection_progress: HashMap::new(),
            search_history: Vec::new(),
            last_session: None,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BootstrapPayload {
    pub state: PersistedState,
    pub effective_proxy: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlaybackSnapshot {
    pub item: Option<Track>,
    /// idle | loading | playing | paused
    pub status: String,
    pub current_time: f64,
    pub duration: f64,
    pub volume: u8,
    pub muted: bool,
    /// stream | iframe
    pub engine: String,
    pub chapters: Vec<Chapter>,
    #[serde(default)]
    pub episodes: Vec<Episode>,
    #[serde(default)]
    pub active_episode_video_id: String,
    #[serde(default = "default_page")]
    pub active_episode_page: u32,
    #[serde(default)]
    pub collection_kind: String,
    #[serde(default)]
    pub collection_title: String,
}

impl Default for PlaybackSnapshot {
    fn default() -> Self {
        Self {
            item: None,
            status: "idle".to_string(),
            current_time: 0.0,
            duration: 0.0,
            volume: 100,
            muted: false,
            engine: "iframe".to_string(),
            chapters: Vec::new(),
            episodes: Vec::new(),
            active_episode_video_id: String::new(),
            active_episode_page: 1,
            collection_kind: String::new(),
            collection_title: String::new(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProxyTestResult {
    pub ok: bool,
    pub latency_ms: u64,
    pub effective_proxy: Option<String>,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchCtx {
    pub source: String,
    pub q: String,
    pub mode: String,
    pub token: String,
    pub api_key: String,
    pub client_ver: String,
    pub api_token: String,
    pub bili_page: u32,
    pub done: bool,
}

impl Default for SearchCtx {
    fn default() -> Self {
        Self {
            source: String::new(),
            q: String::new(),
            mode: String::new(),
            token: String::new(),
            api_key: String::new(),
            client_ver: String::new(),
            api_token: String::new(),
            bili_page: 1,
            done: true,
        }
    }
}
