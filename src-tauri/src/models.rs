use serde::{Deserialize, Serialize};
use std::collections::HashMap;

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
pub struct VideoDetail {
    pub video_id: String,
    pub chapters: Vec<Chapter>,
    pub channel_id: Option<String>,
    pub duration: Option<String>,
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
        }
    }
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
    pub progress_map: HashMap<String, u64>,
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
            progress_map: HashMap::new(),
            search_history: Vec::new(),
            last_session: None,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BootstrapPayload {
    pub state: PersistedState,
    pub local_server_port: u16,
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
            engine: "stream".to_string(),
            chapters: Vec::new(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct YtdlpStatus {
    pub installed: bool,
    pub path: Option<String>,
    pub version: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StreamResolveResult {
    /// stream | iframe
    pub engine: String,
    pub stream_url: Option<String>,
    pub title: Option<String>,
    pub channel: Option<String>,
    pub duration: Option<u64>,
    pub fallback_reason: Option<String>,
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
    pub q: String,
    pub mode: String,
    pub token: String,
    pub api_key: String,
    pub client_ver: String,
    pub api_token: String,
    pub done: bool,
}

impl Default for SearchCtx {
    fn default() -> Self {
        Self {
            q: String::new(),
            mode: String::new(),
            token: String::new(),
            api_key: String::new(),
            client_ver: String::new(),
            api_token: String::new(),
            done: true,
        }
    }
}
