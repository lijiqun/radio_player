use crate::models::{Chapter, OpmlCandidate, PodcastEpisodeItem, PodcastFeed};
use crate::youtube::client::build_http_client_with_connect_timeout;
use once_cell::sync::Lazy;
use regex::Regex;
use roxmltree::{Document, Node};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex as StdMutex};
use std::time::{SystemTime, UNIX_EPOCH};
use tokio::sync::Semaphore;

static DIRECT_PODCAST_CLIENT: Lazy<reqwest::Client> = Lazy::new(|| {
    build_http_client_with_connect_timeout(None, 3, 10)
        .unwrap_or_else(|_| reqwest::Client::new())
});
static PROXY_PODCAST_CLIENTS: Lazy<StdMutex<HashMap<String, reqwest::Client>>> =
    Lazy::new(|| StdMutex::new(HashMap::new()));

fn get_pooled_podcast_client(proxy: Option<&str>) -> Result<reqwest::Client, String> {
    let Some(p) = proxy else {
        return Ok(DIRECT_PODCAST_CLIENT.clone());
    };
    {
        if let Ok(guard) = PROXY_PODCAST_CLIENTS.lock() {
            if let Some(c) = guard.get(p) {
                return Ok(c.clone());
            }
        }
    }
    let built = build_http_client_with_connect_timeout(Some(p), 5, 12)?;
    if let Ok(mut guard) = PROXY_PODCAST_CLIENTS.lock() {
        if guard.len() >= 8 {
            guard.clear();
        }
        guard.insert(p.to_string(), built.clone());
    }
    Ok(built)
}

pub const MAX_EPISODES_PER_FEED: usize = 100;
pub const MAX_CACHED_EPISODES_PER_FEED: usize = 2000;
pub const RECENT_TIMELINE_LIMIT: usize = 200;
pub const REFRESH_COOLDOWN_SECS: u64 = 1800;

static RE_YT_ID: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"(?:[?&]v=|youtu\.be/|shorts/|live/|embed/|i\.ytimg\.com/vi/)([\w-]{11})").unwrap()
});
static RE_BVID: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"(BV[0-9A-Za-z]{10})").unwrap());
static RE_HTML_TAG: Lazy<Regex> = Lazy::new(|| Regex::new(r"<[^>]+>").unwrap());
static RE_CHAPTER_LINE: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"(?m)^\s*(?:\[)?(\d{1,2}:\d{2}(?::\d{2})?)(?:\])?\s*[-–—:：·]?\s*(.+?)\s*$")
        .unwrap()
});
static RE_RSS_LINK: Lazy<Regex> = Lazy::new(|| {
    Regex::new(
        r#"(?is)<link[^>]+type=["']application/(?:rss|atom)\+xml["'][^>]+href=["']([^"']+)["']|<link[^>]+href=["']([^"']+)["'][^>]+type=["']application/(?:rss|atom)\+xml["']"#,
    )
    .unwrap()
});
static RE_NEXT_DATA: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r#"(?is)<script[^>]+id=["']__NEXT_DATA__["'][^>]*>(.*?)</script>"#).unwrap()
});
static RE_OG_AUDIO: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r#"(?is)<meta[^>]+property=["']og:audio(?::url)?["'][^>]+content=["']([^"']+)["']"#)
        .unwrap()
});
static RE_OG_TITLE: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r#"(?is)<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']"#).unwrap()
});
static RE_OG_IMAGE: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r#"(?is)<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']"#).unwrap()
});
static RE_XYZ_EP: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"xiaoyuzhoufm\.com/episode/([0-9a-zA-Z]+)").unwrap());
static RE_XYZ_POD: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"xiaoyuzhoufm\.com/podcast/([0-9a-zA-Z]+)").unwrap());

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct PodcastCache {
    #[serde(default)]
    pub feeds: HashMap<String, Vec<PodcastEpisodeItem>>,
}

pub fn cache_file_path(app_data_dir: &Path) -> PathBuf {
    app_data_dir.join("podcast_cache.json")
}

pub fn load_cache(app_data_dir: &Path) -> PodcastCache {
    let path = cache_file_path(app_data_dir);
    fs::read_to_string(path)
        .ok()
        .and_then(|s| serde_json::from_str::<PodcastCache>(&s).ok())
        .unwrap_or_default()
}

pub fn save_cache_atomic(app_data_dir: &Path, cache: &PodcastCache) -> Result<(), String> {
    let path = cache_file_path(app_data_dir);
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("创建缓存目录失败: {}", e))?;
    }
    let tmp = path.with_extension("json.tmp");
    let json = serde_json::to_string(cache).map_err(|e| format!("序列化播客缓存失败: {}", e))?;
    fs::write(&tmp, json).map_err(|e| format!("写入播客缓存失败: {}", e))?;
    if path.exists() {
        let _ = fs::remove_file(&path);
    }
    fs::rename(&tmp, &path).map_err(|e| format!("保存播客缓存失败: {}", e))
}

pub fn unix_now_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

pub fn fnv1a_hex(input: &str) -> String {
    let mut hash: u64 = 0xcbf29ce484222325;
    for byte in input.trim().to_ascii_lowercase().as_bytes() {
        hash ^= u64::from(*byte);
        hash = hash.wrapping_mul(0x100000001b3);
    }
    format!("{:016x}", hash)
}

pub fn feed_id_for_url(url: &str) -> String {
    format!("feed:{}", fnv1a_hex(url))
}

pub fn is_youtube_url(url: &str) -> bool {
    let u = url.to_ascii_lowercase();
    u.contains("youtube.com") || u.contains("youtu.be")
}

pub fn is_xiaoyuzhou_episode_url(raw: &str) -> bool {
    RE_XYZ_EP.is_match(raw)
}

pub fn is_xiaoyuzhou_podcast_url(raw: &str) -> bool {
    RE_XYZ_POD.is_match(raw)
}

pub fn parse_duration_str(raw: &str) -> u64 {
    let s = raw.trim();
    if s.is_empty() {
        return 0;
    }
    if let Ok(n) = s.parse::<u64>() {
        return n;
    }
    let parts: Vec<u64> = s.split(':').filter_map(|p| p.trim().parse::<u64>().ok()).collect();
    match parts.len() {
        2 => parts[0] * 60 + parts[1],
        3 => parts[0] * 3600 + parts[1] * 60 + parts[2],
        _ => 0,
    }
}

pub fn format_duration(secs: u64) -> String {
    if secs == 0 {
        return String::new();
    }
    let h = secs / 3600;
    let m = (secs % 3600) / 60;
    let s = secs % 60;
    if h > 0 {
        format!("{}:{:02}:{:02}", h, m, s)
    } else {
        format!("{}:{:02}", m, s)
    }
}

fn days_from_civil(y: i64, m: i64, d: i64) -> i64 {
    let y = y - if m <= 2 { 1 } else { 0 };
    let era = if y >= 0 { y } else { y - 399 } / 400;
    let yoe = y - era * 400;
    let mp = m + if m > 2 { -3 } else { 9 };
    let doy = (153 * mp + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146097 + doe - 719468
}

/// 轻量 RFC 2822 / RFC 3339 时间戳解析（零外部日期库依赖）
pub fn parse_pub_date_ts(raw: &str) -> u64 {
    let s = raw.trim();
    if s.is_empty() {
        return 0;
    }
    // ISO 8601 / RFC 3339: 2026-12-23T08:30:00Z
    if s.len() >= 10 && s.as_bytes()[4] == b'-' && s.as_bytes()[7] == b'-' {
        let y = s[0..4].parse::<i64>().ok();
        let m = s[5..7].parse::<i64>().ok();
        let d = s[8..10].parse::<i64>().ok();
        if let (Some(y), Some(m), Some(d)) = (y, m, d) {
            let (hh, mm, ss) = if s.len() >= 19 && (s.as_bytes()[10] == b'T' || s.as_bytes()[10] == b' ') {
                (
                    s[11..13].parse::<i64>().unwrap_or(0),
                    s[14..16].parse::<i64>().unwrap_or(0),
                    s[17..19].parse::<i64>().unwrap_or(0),
                )
            } else {
                (0, 0, 0)
            };
            let secs = days_from_civil(y, m, d) * 86400 + hh * 3600 + mm * 60 + ss;
            return secs.max(0) as u64;
        }
    }
    // RFC 2822: Wed, 23 Dec 2026 08:30:00 +0800
    let body = s.split_once(',').map(|(_, r)| r.trim()).unwrap_or(s);
    let toks: Vec<&str> = body.split_whitespace().collect();
    if toks.len() >= 4 {
        let d = toks[0].parse::<i64>().ok();
        let m = match toks[1].to_ascii_lowercase().as_str() {
            "jan" => Some(1),
            "feb" => Some(2),
            "mar" => Some(3),
            "apr" => Some(4),
            "may" => Some(5),
            "jun" => Some(6),
            "jul" => Some(7),
            "aug" => Some(8),
            "sep" => Some(9),
            "oct" => Some(10),
            "nov" => Some(11),
            "dec" => Some(12),
            _ => None,
        };
        let y = toks[2].parse::<i64>().ok();
        let (hh, mm, ss) = if toks[3].contains(':') {
            let tp: Vec<i64> = toks[3].split(':').filter_map(|p| p.parse().ok()).collect();
            (
                *tp.first().unwrap_or(&0),
                *tp.get(1).unwrap_or(&0),
                *tp.get(2).unwrap_or(&0),
            )
        } else {
            (0, 0, 0)
        };
        let mut tz_offset = 0i64;
        if let Some(tz) = toks.get(4) {
            if tz.len() == 5 && (tz.starts_with('+') || tz.starts_with('-')) {
                let sign = if tz.starts_with('-') { -1 } else { 1 };
                let zh = tz[1..3].parse::<i64>().unwrap_or(0);
                let zm = tz[3..5].parse::<i64>().unwrap_or(0);
                tz_offset = sign * (zh * 3600 + zm * 60);
            }
        }
        if let (Some(y), Some(m), Some(d)) = (y, m, d) {
            let secs = days_from_civil(y, m, d) * 86400 + hh * 3600 + mm * 60 + ss - tz_offset;
            return secs.max(0) as u64;
        }
    }
    0
}

pub fn relative_pub_text(ts: u64) -> String {
    if ts == 0 {
        return String::new();
    }
    let now = unix_now_secs();
    if ts >= now {
        return "刚刚".to_string();
    }
    let diff = now - ts;
    if diff < 3600 {
        return format!("{}分钟前", (diff / 60).max(1));
    }
    if diff < 86400 {
        return format!("{}小时前", diff / 3600);
    }
    if diff < 30 * 86400 {
        return format!("{}天前", diff / 86400);
    }
    if diff < 365 * 86400 {
        return format!("{}个月前", diff / (30 * 86400));
    }
    format!("{}年前", diff / (365 * 86400))
}

fn unescape_html_entities(s: &str) -> String {
    s.replace("&nbsp;", " ")
        .replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
}

pub fn extract_chapters_from_text(raw: &str) -> Vec<Chapter> {
    if raw.trim().is_empty() {
        return Vec::new();
    }
    let with_newlines = raw
        .replace("<br>", "\n")
        .replace("<br/>", "\n")
        .replace("<br />", "\n")
        .replace("</p>", "\n")
        .replace("</li>", "\n");
    let stripped = unescape_html_entities(&RE_HTML_TAG.replace_all(&with_newlines, ""));
    let mut chapters = Vec::new();
    let mut seen_t = HashSet::new();
    for cap in RE_CHAPTER_LINE.captures_iter(&stripped) {
        let t = parse_duration_str(&cap[1]);
        let title = cap[2].trim().chars().take(60).collect::<String>();
        if !title.is_empty() && seen_t.insert(t) {
            chapters.push(Chapter { t, title });
            if chapters.len() >= 80 {
                break;
            }
        }
    }
    chapters.sort_by_key(|c| c.t);
    chapters
}

fn child_text<'a>(node: Node<'a, 'a>, local_name: &str) -> String {
    node.children()
        .find(|n| n.is_element() && n.tag_name().name() == local_name)
        .and_then(|n| n.text())
        .map(|s| s.trim().to_string())
        .unwrap_or_default()
}

fn child_attr(node: Node<'_, '_>, local_name: &str, attr: &str) -> String {
    node.children()
        .find(|n| n.is_element() && n.tag_name().name() == local_name)
        .and_then(|n| n.attribute(attr))
        .map(|s| s.trim().to_string())
        .unwrap_or_default()
}

pub fn is_image_url(url: &str) -> bool {
    let base = url
        .trim()
        .split('#')
        .next()
        .unwrap_or("")
        .split('?')
        .next()
        .unwrap_or("")
        .to_ascii_lowercase();
    [
        ".jpg", ".jpeg", ".png", ".webp", ".gif", ".bmp", ".svg", ".avif", ".ico",
    ]
    .iter()
    .any(|ext| base.ends_with(ext))
}

pub fn is_playable_enclosure(url: &str, mime_type: &str) -> bool {
    let u = url.trim();
    if u.is_empty() {
        return false;
    }
    let mt = mime_type
        .trim()
        .split(';')
        .next()
        .unwrap_or("")
        .trim()
        .to_ascii_lowercase();
    if !mt.is_empty() {
        if mt.starts_with("audio/") || mt.starts_with("video/") || mt == "application/ogg" {
            return true;
        }
        if mt.starts_with("image/") || mt.starts_with("text/") || mt == "application/pdf" {
            return false;
        }
    }
    !is_image_url(u)
}

pub fn extract_yt_id(raw: &str) -> Option<String> {
    RE_YT_ID.captures(raw).map(|c| c[1].to_string())
}

pub fn guess_kind(feed_url: &str, xml_hint: &str) -> &'static str {
    let u = feed_url.to_ascii_lowercase();
    if u.contains("youtube.com/feeds/videos.xml")
        || u.contains("/youtube/")
        || xml_hint.contains("yt:videoId")
    {
        return "youtube";
    }
    if u.contains("bilibili") || u.contains("/bili/") {
        return "bilibili";
    }
    if u.contains("xiaoyuzhou") {
        return "xiaoyuzhou";
    }
    "rss"
}

pub fn parse_feed_xml(
    xml_raw: &str,
    feed_url: &str,
    fallback_title: &str,
) -> Result<(PodcastFeed, Vec<PodcastEpisodeItem>), String> {
    let clean = xml_raw.trim_start_matches('\u{feff}').trim();
    let doc = Document::parse(clean).map_err(|e| format!("XML 解析失败: {}", e))?;
    let root = doc.root_element();
    let feed_id = feed_id_for_url(feed_url);
    let mut feed_kind = guess_kind(feed_url, clean).to_string();

    let (feed_title, feed_author, feed_thumb, mut items) = if root.tag_name().name() == "feed" {
        // Atom (含 YouTube 频道/播放列表 RSS)
        let title = {
            let t = child_text(root, "title");
            if !t.is_empty() {
                t
            } else if !fallback_title.is_empty() {
                fallback_title.to_string()
            } else {
                feed_url.to_string()
            }
        };
        let author = root
            .children()
            .find(|n| n.is_element() && n.tag_name().name() == "author")
            .map(|a| child_text(a, "name"))
            .unwrap_or_default();
        let thumb = child_text(root, "icon");

        let mut list = Vec::new();
        for entry in root.children().filter(|n| n.is_element() && n.tag_name().name() == "entry") {
            let e_title = child_text(entry, "title");
            let e_author = entry
                .children()
                .find(|n| n.is_element() && n.tag_name().name() == "author")
                .map(|a| child_text(a, "name"))
                .filter(|s| !s.is_empty())
                .unwrap_or_else(|| {
                    if !author.is_empty() {
                        author.clone()
                    } else {
                        title.clone()
                    }
                });
            let published = {
                let p = child_text(entry, "published");
                if !p.is_empty() { p } else { child_text(entry, "updated") }
            };
            let pub_ts = parse_pub_date_ts(&published);
            let link_href = entry
                .children()
                .find(|n| {
                    n.is_element()
                        && n.tag_name().name() == "link"
                        && n.attribute("rel").unwrap_or("alternate") == "alternate"
                })
                .and_then(|n| n.attribute("href"))
                .unwrap_or("")
                .to_string();
            let mut enc_url = String::new();
            let mut img_enc_url = String::new();
            for link in entry.children().filter(|n| {
                n.is_element()
                    && n.tag_name().name() == "link"
                    && n.attribute("rel") == Some("enclosure")
            }) {
                let href = link.attribute("href").unwrap_or("").trim();
                let ltype = link.attribute("type").unwrap_or("");
                if href.is_empty() {
                    continue;
                }
                if is_playable_enclosure(href, ltype) {
                    if enc_url.is_empty() {
                        enc_url = href.to_string();
                    }
                } else if (ltype.to_ascii_lowercase().starts_with("image/") || is_image_url(href))
                    && img_enc_url.is_empty()
                {
                    img_enc_url = href.to_string();
                }
            }
            let summary = {
                let s = child_text(entry, "content");
                if !s.is_empty() { s } else { child_text(entry, "summary") }
            };
            let entry_id = child_text(entry, "id");
            let ep_thumb = if !img_enc_url.is_empty() {
                img_enc_url.clone()
            } else {
                thumb.clone()
            };
            let yt_vid = {
                let explicit = child_text(entry, "videoId");
                if !explicit.is_empty() {
                    explicit
                } else if is_youtube_url(&link_href) || feed_kind == "youtube" {
                    extract_yt_id(&link_href)
                        .or_else(|| extract_yt_id(&entry_id))
                        .or_else(|| extract_yt_id(&img_enc_url))
                        .unwrap_or_default()
                } else {
                    extract_yt_id(&img_enc_url).unwrap_or_default()
                }
            };
            let bvid = RE_BVID
                .captures(&link_href)
                .or_else(|| RE_BVID.captures(&entry_id))
                .or_else(|| RE_BVID.captures(&summary))
                .map(|c| format!("BV{}", &c[1][2..]))
                .unwrap_or_default();

            if !enc_url.is_empty() {
                list.push(PodcastEpisodeItem {
                    video_id: format!("pod:{}", fnv1a_hex(&enc_url)),
                    title: e_title,
                    feed_id: feed_id.clone(),
                    feed_title: title.clone(),
                    channel: e_author,
                    duration: String::new(),
                    duration_secs: 0,
                    pub_text: relative_pub_text(pub_ts),
                    pub_ts,
                    source: "podcast".to_string(),
                    audio_url: enc_url,
                    feed_url: feed_url.to_string(),
                    thumb: ep_thumb,
                    chapters: extract_chapters_from_text(&summary),
                });
            } else if !yt_vid.is_empty() {
                feed_kind = "youtube".to_string();
                list.push(PodcastEpisodeItem {
                    video_id: yt_vid,
                    title: e_title,
                    feed_id: feed_id.clone(),
                    feed_title: title.clone(),
                    channel: e_author,
                    duration: String::new(),
                    duration_secs: 0,
                    pub_text: relative_pub_text(pub_ts),
                    pub_ts,
                    source: "youtube".to_string(),
                    audio_url: String::new(),
                    feed_url: feed_url.to_string(),
                    thumb: ep_thumb,
                    chapters: extract_chapters_from_text(&summary),
                });
            } else if !bvid.is_empty() {
                feed_kind = "bilibili".to_string();
                list.push(PodcastEpisodeItem {
                    video_id: bvid,
                    title: e_title,
                    feed_id: feed_id.clone(),
                    feed_title: title.clone(),
                    channel: e_author,
                    duration: String::new(),
                    duration_secs: 0,
                    pub_text: relative_pub_text(pub_ts),
                    pub_ts,
                    source: "bilibili".to_string(),
                    audio_url: String::new(),
                    feed_url: feed_url.to_string(),
                    thumb: ep_thumb,
                    chapters: extract_chapters_from_text(&summary),
                });
            }
        }
        (title, author, thumb, list)
    } else {
        // RSS 2.0
        let channel = root
            .children()
            .find(|n| n.is_element() && n.tag_name().name() == "channel")
            .unwrap_or(root);
        let title = {
            let t = child_text(channel, "title");
            if !t.is_empty() {
                t
            } else if !fallback_title.is_empty() {
                fallback_title.to_string()
            } else {
                feed_url.to_string()
            }
        };
        let author = child_text(channel, "author");
        let thumb = {
            let it_img = child_attr(channel, "image", "href");
            if !it_img.is_empty() {
                it_img
            } else {
                channel
                    .children()
                    .find(|n| n.is_element() && n.tag_name().name() == "image")
                    .map(|img| child_text(img, "url"))
                    .unwrap_or_default()
            }
        };

        let mut list = Vec::new();
        for item in channel.children().filter(|n| n.is_element() && n.tag_name().name() == "item") {
            let i_title = child_text(item, "title");
            let i_link = child_text(item, "link");
            let i_guid = child_text(item, "guid");
            let i_author = {
                let a = child_text(item, "author");
                if !a.is_empty() {
                    a
                } else if !author.is_empty() {
                    author.clone()
                } else {
                    title.clone()
                }
            };
            let pub_ts = parse_pub_date_ts(&child_text(item, "pubDate"));
            let desc = {
                let c = child_text(item, "encoded");
                if !c.is_empty() {
                    c
                } else {
                    let d = child_text(item, "description");
                    if !d.is_empty() { d } else { child_text(item, "summary") }
                }
            };
            let mut playable_enc_url = String::new();
            let mut image_enc_url = String::new();
            for enc in item
                .children()
                .filter(|n| n.is_element() && n.tag_name().name() == "enclosure")
            {
                let url = enc.attribute("url").unwrap_or("").trim();
                let enc_type = enc.attribute("type").unwrap_or("");
                if url.is_empty() {
                    continue;
                }
                if is_playable_enclosure(url, enc_type) {
                    if playable_enc_url.is_empty() {
                        playable_enc_url = url.to_string();
                    }
                } else if (enc_type.to_ascii_lowercase().starts_with("image/") || is_image_url(url))
                    && image_enc_url.is_empty()
                {
                    image_enc_url = url.to_string();
                }
            }
            let ep_thumb = {
                let it = child_attr(item, "image", "href");
                if !it.is_empty() {
                    it
                } else if !image_enc_url.is_empty() {
                    image_enc_url.clone()
                } else {
                    thumb.clone()
                }
            };
            let dur_secs = parse_duration_str(&child_text(item, "duration"));

            let yt_vid = extract_yt_id(&i_link)
                .or_else(|| extract_yt_id(&i_guid))
                .or_else(|| extract_yt_id(&image_enc_url))
                .or_else(|| {
                    if feed_kind == "youtube" {
                        extract_yt_id(&desc)
                    } else {
                        None
                    }
                })
                .unwrap_or_default();
            let bvid = RE_BVID
                .captures(&i_link)
                .or_else(|| RE_BVID.captures(&i_guid))
                .or_else(|| {
                    if feed_kind == "bilibili" {
                        RE_BVID.captures(&desc)
                    } else {
                        None
                    }
                })
                .map(|c| format!("BV{}", &c[1][2..]))
                .unwrap_or_default();

            if !playable_enc_url.is_empty() {
                let id_basis = if !i_guid.is_empty() {
                    &i_guid
                } else {
                    &playable_enc_url
                };
                list.push(PodcastEpisodeItem {
                    video_id: format!("pod:{}", fnv1a_hex(id_basis)),
                    title: i_title,
                    feed_id: feed_id.clone(),
                    feed_title: title.clone(),
                    channel: i_author,
                    duration: format_duration(dur_secs),
                    duration_secs: dur_secs,
                    pub_text: relative_pub_text(pub_ts),
                    pub_ts,
                    source: "podcast".to_string(),
                    audio_url: playable_enc_url,
                    feed_url: feed_url.to_string(),
                    thumb: ep_thumb,
                    chapters: extract_chapters_from_text(&desc),
                });
            } else if !yt_vid.is_empty() {
                feed_kind = "youtube".to_string();
                list.push(PodcastEpisodeItem {
                    video_id: yt_vid,
                    title: i_title,
                    feed_id: feed_id.clone(),
                    feed_title: title.clone(),
                    channel: i_author,
                    duration: format_duration(dur_secs),
                    duration_secs: dur_secs,
                    pub_text: relative_pub_text(pub_ts),
                    pub_ts,
                    source: "youtube".to_string(),
                    audio_url: String::new(),
                    feed_url: feed_url.to_string(),
                    thumb: ep_thumb,
                    chapters: extract_chapters_from_text(&desc),
                });
            } else if !bvid.is_empty() {
                feed_kind = "bilibili".to_string();
                list.push(PodcastEpisodeItem {
                    video_id: bvid,
                    title: i_title,
                    feed_id: feed_id.clone(),
                    feed_title: title.clone(),
                    channel: i_author,
                    duration: format_duration(dur_secs),
                    duration_secs: dur_secs,
                    pub_text: relative_pub_text(pub_ts),
                    pub_ts,
                    source: "bilibili".to_string(),
                    audio_url: String::new(),
                    feed_url: feed_url.to_string(),
                    thumb: ep_thumb,
                    chapters: extract_chapters_from_text(&desc),
                });
            }
        }
        (title, author, thumb, list)
    };

    items.sort_by(|a, b| b.pub_ts.cmp(&a.pub_ts));
    items.truncate(MAX_EPISODES_PER_FEED);
    let latest_pub_ts = items.iter().map(|i| i.pub_ts).max().unwrap_or(0);
    let feed = PodcastFeed {
        id: feed_id,
        title: feed_title,
        feed_url: feed_url.to_string(),
        kind: feed_kind,
        author: feed_author,
        thumb: feed_thumb,
        last_fetched_at: unix_now_secs(),
        etag: None,
        last_modified: None,
        latest_pub_ts,
        item_count: items.len(),
        unread_count: 0,
    };
    Ok((feed, items))
}

fn collect_opml_outlines(node: Node<'_, '_>, category: &str, out: &mut Vec<OpmlCandidate>, seen: &mut HashSet<String>) {
    for child in node.children().filter(|n| n.is_element() && n.tag_name().name() == "outline") {
        let xml_url = child
            .attribute("xmlUrl")
            .or_else(|| child.attribute("xmlurl"))
            .unwrap_or("")
            .trim();
        let label = child
            .attribute("title")
            .or_else(|| child.attribute("text"))
            .unwrap_or("")
            .trim();

        if !xml_url.is_empty() {
            let key = xml_url.to_ascii_lowercase();
            if seen.insert(key) {
                let kind = guess_kind(xml_url, "");
                let lower_all = format!("{} {} {}", label, xml_url, category).to_ascii_lowercase();
                let likely_media = kind == "youtube"
                    || kind == "bilibili"
                    || kind == "xiaoyuzhou"
                    || lower_all.contains("podcast")
                    || lower_all.contains("播客")
                    || lower_all.contains("音频")
                    || lower_all.contains("radio")
                    || lower_all.contains("电台")
                    || lower_all.contains("fm");
                out.push(OpmlCandidate {
                    title: if !label.is_empty() {
                        label.to_string()
                    } else {
                        xml_url.to_string()
                    },
                    feed_url: xml_url.to_string(),
                    kind: kind.to_string(),
                    category: category.to_string(),
                    selected: likely_media,
                });
            }
        } else {
            let next_cat = if !label.is_empty() { label } else { category };
            collect_opml_outlines(child, next_cat, out, seen);
        }
    }
}

pub fn parse_opml(xml_raw: &str) -> Result<Vec<OpmlCandidate>, String> {
    let clean = xml_raw.trim_start_matches('\u{feff}').trim();
    let doc = Document::parse(clean).map_err(|e| format!("OPML 解析失败: {}", e))?;
    let root = doc.root_element();
    let body = root
        .children()
        .find(|n| n.is_element() && n.tag_name().name() == "body")
        .unwrap_or(root);
    let mut out = Vec::new();
    let mut seen = HashSet::new();
    collect_opml_outlines(body, "", &mut out, &mut seen);
    if out.is_empty() {
        return Err("OPML 中未找到任何订阅源（缺少 xmlUrl）".to_string());
    }
    Ok(out)
}

pub enum FetchResult {
    NotModified,
    Body {
        text: String,
        etag: Option<String>,
        last_modified: Option<String>,
    },
}

async fn send_fetch_once(
    url: &str,
    proxy: Option<&str>,
    etag: Option<&str>,
    last_modified: Option<&str>,
) -> Result<FetchResult, String> {
    let client = get_pooled_podcast_client(proxy)?;
    let mut req = client
        .get(url)
        .header("Accept", "application/rss+xml, application/atom+xml, application/xml, text/xml, text/html;q=0.9, */*;q=0.8");
    if let Some(et) = etag {
        if !et.is_empty() {
            req = req.header("If-None-Match", et);
        }
    }
    if let Some(lm) = last_modified {
        if !lm.is_empty() {
            req = req.header("If-Modified-Since", lm);
        }
    }
    let resp = req.send().await.map_err(|e| e.to_string())?;
    if resp.status().as_u16() == 304 {
        return Ok(FetchResult::NotModified);
    }
    if !resp.status().is_success() {
        return Err(format!("HTTP {}", resp.status().as_u16()));
    }
    let next_etag = resp
        .headers()
        .get("etag")
        .and_then(|v| v.to_str().ok())
        .map(|s| s.to_string());
    let next_lm = resp
        .headers()
        .get("last-modified")
        .and_then(|v| v.to_str().ok())
        .map(|s| s.to_string());
    let text = resp.text().await.map_err(|e| e.to_string())?;
    Ok(FetchResult::Body {
        text,
        etag: next_etag,
        last_modified: next_lm,
    })
}

fn is_transient_fetch_error(err: &str) -> bool {
    let low = err.to_ascii_lowercase();
    low.contains("error sending request")
        || low.contains("error decoding response body")
        || low.contains("timed out")
        || low.contains("timeout")
        || low.contains("connection reset")
        || low.contains("broken pipe")
}

pub async fn fetch_text_smart(
    url: &str,
    fallback_proxy: Option<&str>,
    etag: Option<&str>,
    last_modified: Option<&str>,
) -> Result<FetchResult, String> {
    let prefer_proxy = is_youtube_url(url);
    let first_err = if prefer_proxy {
        match send_fetch_once(url, fallback_proxy, etag, last_modified).await {
            Ok(res) => return Ok(res),
            Err(e) => {
                if is_transient_fetch_error(&e) {
                    tokio::time::sleep(std::time::Duration::from_millis(250)).await;
                    if let Ok(res) = send_fetch_once(url, fallback_proxy, etag, last_modified).await {
                        return Ok(res);
                    }
                }
                e
            }
        }
    } else {
        match send_fetch_once(url, None, etag, last_modified).await {
            Ok(res) => return Ok(res),
            Err(direct_err) => {
                if let Some(p) = fallback_proxy {
                    match send_fetch_once(url, Some(p), etag, last_modified).await {
                        Ok(res) => return Ok(res),
                        Err(_) => direct_err,
                    }
                } else {
                    if is_transient_fetch_error(&direct_err) {
                        tokio::time::sleep(std::time::Duration::from_millis(250)).await;
                        if let Ok(res) = send_fetch_once(url, None, etag, last_modified).await {
                            return Ok(res);
                        }
                    }
                    direct_err
                }
            }
        }
    };
    Err(first_err)
}

pub fn discover_rss_url_from_html(html: &str, base_url: &str) -> Option<String> {
    let cap = RE_RSS_LINK.captures(html)?;
    let href = cap.get(1).or_else(|| cap.get(2))?.as_str().trim();
    if href.is_empty() {
        return None;
    }
    if href.starts_with("http://") || href.starts_with("https://") {
        return Some(href.to_string());
    }
    let parsed_base = tauri::Url::parse(base_url).ok()?;
    parsed_base.join(href).ok().map(|u| u.to_string())
}

fn parse_xyz_episode_json(ep: &Value, page_url: &str, fallback_podcast_title: &str) -> Option<PodcastEpisodeItem> {
    let audio_url = ep
        .get("media")
        .and_then(|m| m.get("source"))
        .and_then(|s| s.get("url"))
        .and_then(|x| x.as_str())
        .or_else(|| ep.get("enclosure").and_then(|e| e.get("url")).and_then(|x| x.as_str()))
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())?;
    let eid = ep.get("eid").and_then(|x| x.as_str()).unwrap_or("");
    let title = ep
        .get("title")
        .and_then(|x| x.as_str())
        .unwrap_or("小宇宙单集")
        .trim()
        .to_string();
    let podcast_title = ep
        .get("podcast")
        .and_then(|p| p.get("title"))
        .and_then(|x| x.as_str())
        .unwrap_or(fallback_podcast_title)
        .trim()
        .to_string();
    let duration_secs = ep
        .get("duration")
        .and_then(|x| x.as_u64().or_else(|| x.as_f64().map(|f| f as u64)))
        .unwrap_or(0);
    let pub_ts = ep
        .get("pubDate")
        .and_then(|x| x.as_str())
        .map(parse_pub_date_ts)
        .unwrap_or(0);
    let shownotes = ep
        .get("shownotes")
        .or_else(|| ep.get("description"))
        .and_then(|x| x.as_str())
        .unwrap_or("");
    let thumb = ep
        .get("image")
        .and_then(|i| i.get("picUrl"))
        .and_then(|x| x.as_str())
        .or_else(|| {
            ep.get("podcast")
                .and_then(|p| p.get("image"))
                .and_then(|i| i.get("picUrl"))
                .and_then(|x| x.as_str())
        })
        .unwrap_or("")
        .to_string();
    let vid = if !eid.is_empty() {
        format!("pod:xyz:{}", eid)
    } else {
        format!("pod:{}", fnv1a_hex(&audio_url))
    };
    Some(PodcastEpisodeItem {
        video_id: vid,
        title,
        feed_id: feed_id_for_url(page_url),
        feed_title: podcast_title.clone(),
        channel: if !podcast_title.is_empty() {
            podcast_title
        } else {
            "小宇宙".to_string()
        },
        duration: format_duration(duration_secs),
        duration_secs,
        pub_text: relative_pub_text(pub_ts),
        pub_ts,
        source: "podcast".to_string(),
        audio_url,
        feed_url: page_url.to_string(),
        thumb,
        chapters: extract_chapters_from_text(shownotes),
    })
}

pub async fn fetch_xiaoyuzhou_episode(
    url: &str,
    fallback_proxy: Option<&str>,
) -> Result<PodcastEpisodeItem, String> {
    let FetchResult::Body { text: html, .. } =
        fetch_text_smart(url, fallback_proxy, None, None).await?
    else {
        return Err("小宇宙页面未返回内容".to_string());
    };
    if let Some(cap) = RE_NEXT_DATA.captures(&html) {
        if let Ok(json) = serde_json::from_str::<Value>(&cap[1]) {
            if let Some(ep) = json
                .get("props")
                .and_then(|p| p.get("pageProps"))
                .and_then(|pp| pp.get("episode"))
            {
                if let Some(item) = parse_xyz_episode_json(ep, url, "小宇宙") {
                    return Ok(item);
                }
            }
        }
    }
    if let Some(aud_cap) = RE_OG_AUDIO.captures(&html) {
        let audio_url = aud_cap[1].trim().to_string();
        let title = RE_OG_TITLE
            .captures(&html)
            .map(|c| unescape_html_entities(c[1].trim()))
            .unwrap_or_else(|| "小宇宙单集".to_string());
        let thumb = RE_OG_IMAGE
            .captures(&html)
            .map(|c| c[1].trim().to_string())
            .unwrap_or_default();
        return Ok(PodcastEpisodeItem {
            video_id: format!("pod:{}", fnv1a_hex(&audio_url)),
            title,
            feed_id: feed_id_for_url(url),
            feed_title: "小宇宙".to_string(),
            channel: "小宇宙".to_string(),
            duration: String::new(),
            duration_secs: 0,
            pub_text: String::new(),
            pub_ts: unix_now_secs(),
            source: "podcast".to_string(),
            audio_url,
            feed_url: url.to_string(),
            thumb,
            chapters: Vec::new(),
        });
    }
    Err("小宇宙页面暂不可解析（可能遇到改版或风控），建议使用标准 RSS 订阅源".to_string())
}

pub async fn fetch_xiaoyuzhou_podcast(
    url: &str,
    fallback_proxy: Option<&str>,
) -> Result<(PodcastFeed, Vec<PodcastEpisodeItem>), String> {
    let FetchResult::Body { text: html, .. } =
        fetch_text_smart(url, fallback_proxy, None, None).await?
    else {
        return Err("小宇宙节目页未返回内容".to_string());
    };
    let Some(cap) = RE_NEXT_DATA.captures(&html) else {
        return Err("小宇宙节目页暂不可解析，建议使用标准 RSS 订阅源".to_string());
    };
    let json = serde_json::from_str::<Value>(&cap[1])
        .map_err(|_| "小宇宙节目数据结构异常，建议使用标准 RSS 订阅源".to_string())?;
    let pod = json
        .get("props")
        .and_then(|p| p.get("pageProps"))
        .and_then(|pp| pp.get("podcast"))
        .ok_or_else(|| "未在小宇宙页面中找到节目信息，建议使用标准 RSS 订阅源".to_string())?;
    let title = pod
        .get("title")
        .and_then(|x| x.as_str())
        .unwrap_or("小宇宙节目")
        .trim()
        .to_string();
    let author = pod
        .get("author")
        .and_then(|x| x.as_str())
        .unwrap_or("小宇宙")
        .trim()
        .to_string();
    let thumb = pod
        .get("image")
        .and_then(|i| i.get("picUrl"))
        .and_then(|x| x.as_str())
        .unwrap_or("")
        .to_string();
    let feed_id = feed_id_for_url(url);
    let mut items = Vec::new();
    if let Some(arr) = pod.get("episodes").and_then(|e| e.as_array()) {
        for ep in arr {
            if let Some(mut item) = parse_xyz_episode_json(ep, url, &title) {
                item.feed_id = feed_id.clone();
                if item.thumb.is_empty() {
                    item.thumb = thumb.clone();
                }
                items.push(item);
            }
        }
    }
    if items.is_empty() {
        return Err("该小宇宙节目暂未解析到公开音频直链，建议使用标准 RSS 订阅源".to_string());
    }
    items.sort_by(|a, b| b.pub_ts.cmp(&a.pub_ts));
    items.truncate(MAX_EPISODES_PER_FEED);
    let latest_pub_ts = items.iter().map(|i| i.pub_ts).max().unwrap_or(0);
    let feed = PodcastFeed {
        id: feed_id,
        title,
        feed_url: url.to_string(),
        kind: "xiaoyuzhou".to_string(),
        author,
        thumb,
        last_fetched_at: unix_now_secs(),
        etag: None,
        last_modified: None,
        latest_pub_ts,
        item_count: items.len(),
        unread_count: 0,
    };
    Ok((feed, items))
}

pub fn merge_feed_episodes(
    existing: &[PodcastEpisodeItem],
    incoming: Vec<PodcastEpisodeItem>,
) -> (Vec<PodcastEpisodeItem>, usize) {
    let prev_ids: HashSet<&str> = existing.iter().map(|i| i.video_id.as_str()).collect();
    let mut seen: HashSet<String> = HashSet::new();
    let mut merged: Vec<PodcastEpisodeItem> = Vec::with_capacity(existing.len() + incoming.len());
    let mut new_count = 0usize;

    // 新拉取的条目优先保留（元数据/链接最新），并统计真正新增条数
    for item in incoming {
        if !seen.insert(item.video_id.clone()) {
            continue;
        }
        if !prev_ids.contains(item.video_id.as_str()) {
            new_count += 1;
        }
        merged.push(item);
    }
    // 追加旧缓存中已被源站挤出的历史单集
    for old in existing {
        if seen.insert(old.video_id.clone()) {
            merged.push(old.clone());
        }
    }
    merged.sort_by(|a, b| b.pub_ts.cmp(&a.pub_ts));
    merged.truncate(MAX_CACHED_EPISODES_PER_FEED);
    (merged, new_count)
}

pub fn compute_updated_unread_count(
    prev_unread: usize,
    had_baseline: bool,
    new_count: usize,
    total_items: usize,
) -> usize {
    if !had_baseline {
        return 0;
    }
    prev_unread.saturating_add(new_count).min(total_items)
}

pub fn sort_podcast_feeds(feeds: &mut [PodcastFeed]) {
    feeds.sort_by(|a, b| {
        (b.unread_count > 0)
            .cmp(&(a.unread_count > 0))
            .then_with(|| b.latest_pub_ts.cmp(&a.latest_pub_ts))
            .then_with(|| a.title.cmp(&b.title))
    });
}

pub async fn fetch_and_parse_feed(
    feed_url: &str,
    fallback_title: &str,
    fallback_proxy: Option<&str>,
    etag: Option<&str>,
    last_modified: Option<&str>,
) -> Result<Option<(PodcastFeed, Vec<PodcastEpisodeItem>)>, String> {
    if is_xiaoyuzhou_podcast_url(feed_url) {
        return fetch_xiaoyuzhou_podcast(feed_url, fallback_proxy)
            .await
            .map(Some);
    }
    match fetch_text_smart(feed_url, fallback_proxy, etag, last_modified).await? {
        FetchResult::NotModified => Ok(None),
        FetchResult::Body {
            text,
            etag: next_etag,
            last_modified: next_lm,
        } => {
            let trimmed = text.trim_start_matches('\u{feff}').trim_start();
            let (mut feed, items) = if trimmed.starts_with('<')
                && (trimmed.contains("<rss") || trimmed.contains("<feed"))
            {
                parse_feed_xml(&text, feed_url, fallback_title)?
            } else if let Some(rss_url) = discover_rss_url_from_html(&text, feed_url) {
                match fetch_text_smart(&rss_url, fallback_proxy, None, None).await? {
                    FetchResult::Body {
                        text: rss_text,
                        etag: r_et,
                        last_modified: r_lm,
                    } => {
                        let (mut f, its) = parse_feed_xml(&rss_text, &rss_url, fallback_title)?;
                        f.etag = r_et;
                        f.last_modified = r_lm;
                        return Ok(Some((f, its)));
                    }
                    FetchResult::NotModified => return Ok(None),
                }
            } else {
                return Err("该链接不是有效的 RSS/Atom，且未在网页中探测到订阅地址".to_string());
            };
            feed.etag = next_etag;
            feed.last_modified = next_lm;
            Ok(Some((feed, items)))
        }
    }
}

pub fn repair_episode_item(item: &mut PodcastEpisodeItem) -> Option<bool> {
    if item.source == "podcast" && is_image_url(&item.audio_url) {
        if let Some(yt_vid) = extract_yt_id(&item.audio_url) {
            if item.thumb.is_empty() {
                item.thumb = item.audio_url.clone();
            }
            item.video_id = yt_vid;
            item.source = "youtube".to_string();
            item.audio_url.clear();
            return Some(true);
        }
        if let Some(cap) = RE_BVID.captures(&item.audio_url) {
            if item.thumb.is_empty() {
                item.thumb = item.audio_url.clone();
            }
            item.video_id = format!("BV{}", &cap[1][2..]);
            item.source = "bilibili".to_string();
            item.audio_url.clear();
            return Some(true);
        }
        return None;
    }
    Some(false)
}

pub fn repair_cache(cache: &mut PodcastCache) -> bool {
    let mut changed = false;
    for list in cache.feeds.values_mut() {
        let mut kept = Vec::with_capacity(list.len());
        for mut item in list.drain(..) {
            match repair_episode_item(&mut item) {
                Some(repaired) => {
                    if repaired {
                        changed = true;
                    }
                    kept.push(item);
                }
                None => {
                    changed = true;
                }
            }
        }
        *list = kept;
    }
    changed
}

pub fn repair_track(track: &mut crate::models::Track) -> bool {
    if track.source != "podcast" {
        return false;
    }
    let Some(audio_url) = track.audio_url.clone() else {
        return false;
    };
    if !is_image_url(&audio_url) {
        return false;
    }
    if let Some(yt_vid) = extract_yt_id(&audio_url) {
        if track.thumb.is_empty() {
            track.thumb = audio_url;
        }
        track.video_id = yt_vid;
        track.source = "youtube".to_string();
        track.audio_url = None;
        return true;
    }
    if let Some(cap) = RE_BVID.captures(&audio_url) {
        track.video_id = format!("BV{}", &cap[1][2..]);
        if track.thumb.is_empty() {
            track.thumb = audio_url;
        }
        track.source = "bilibili".to_string();
        track.audio_url = None;
        return true;
    }
    false
}

pub type FeedRefreshOutcome = (
    String,
    Result<Option<(PodcastFeed, Vec<PodcastEpisodeItem>)>, String>,
);

pub fn spawn_refresh_feeds_stream(
    feeds: Vec<PodcastFeed>,
    fallback_proxy: Option<String>,
    force: bool,
) -> (usize, tokio::sync::mpsc::UnboundedReceiver<FeedRefreshOutcome>) {
    let now = unix_now_secs();
    let targets: Vec<PodcastFeed> = feeds
        .into_iter()
        .filter(|f| {
            force || f.last_fetched_at == 0 || now.saturating_sub(f.last_fetched_at) >= REFRESH_COOLDOWN_SECS
        })
        .collect();
    let total = targets.len();
    let (tx, rx) = tokio::sync::mpsc::unbounded_channel();
    let sem = Arc::new(Semaphore::new(5));
    for f in targets {
        let s = sem.clone();
        let p = fallback_proxy.clone();
        let tx_c = tx.clone();
        tokio::spawn(async move {
            let _permit = s.acquire().await;
            let res = fetch_and_parse_feed(
                &f.feed_url,
                &f.title,
                p.as_deref(),
                f.etag.as_deref(),
                f.last_modified.as_deref(),
            )
            .await;
            let _ = tx_c.send((f.id, res));
        });
    }
    drop(tx);
    (total, rx)
}

#[allow(dead_code)]
pub async fn refresh_feeds_concurrent(
    feeds: Vec<PodcastFeed>,
    fallback_proxy: Option<String>,
    force: bool,
) -> Vec<FeedRefreshOutcome> {
    let (_, mut rx) = spawn_refresh_feeds_stream(feeds, fallback_proxy, force);
    let mut results = Vec::new();
    while let Some(pair) = rx.recv().await {
        results.push(pair);
    }
    results
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parse_standard_podcast_rss_with_chapters() {
        let xml = r#"<?xml version="1.0" encoding="UTF-8"?>
        <rss version="2.0" xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd">
          <channel>
            <title>测试播客</title>
            <itunes:author>主播A</itunes:author>
            <item>
              <title>EP01 聊聊桌面软件</title>
              <guid>ep-01</guid>
              <pubDate>Wed, 23 Dec 2026 08:00:00 +0800</pubDate>
              <itunes:duration>1:02:03</itunes:duration>
              <enclosure url="https://cdn.example.com/ep01.mp3" type="audio/mpeg" length="12345"/>
              <description><![CDATA[<p>00:00 开场</p><p>05:20 架构聊一聊</p>]]></description>
            </item>
          </channel>
        </rss>"#;
        let (feed, items) = parse_feed_xml(xml, "https://example.com/feed.xml", "").unwrap();
        assert_eq!(feed.title, "测试播客");
        assert_eq!(feed.kind, "rss");
        assert_eq!(items.len(), 1);
        assert_eq!(items[0].source, "podcast");
        assert_eq!(items[0].duration_secs, 3723);
        assert_eq!(items[0].duration, "1:02:03");
        assert_eq!(items[0].audio_url, "https://cdn.example.com/ep01.mp3");
        assert_eq!(items[0].chapters.len(), 2);
        assert_eq!(items[0].chapters[1].t, 320);
    }

    #[test]
    fn parse_youtube_atom_feed() {
        let xml = r#"<?xml version="1.0" encoding="UTF-8"?>
        <feed xmlns:yt="http://www.youtube.com/xml/schemas/2015" xmlns="http://www.w3.org/2005/Atom">
          <title>YT Channel</title>
          <author><name>Creator</name></author>
          <entry>
            <yt:videoId>dQw4w9WgXcQ</yt:videoId>
            <title>Test Video</title>
            <published>2026-12-20T10:00:00+00:00</published>
          </entry>
        </feed>"#;
        let (feed, items) =
            parse_feed_xml(xml, "https://www.youtube.com/feeds/videos.xml?channel_id=UC123", "")
                .unwrap();
        assert_eq!(feed.kind, "youtube");
        assert_eq!(items.len(), 1);
        assert_eq!(items[0].source, "youtube");
        assert_eq!(items[0].video_id, "dQw4w9WgXcQ");
    }

    #[test]
    fn parse_bilibili_rsshub_feed() {
        let xml = r#"<?xml version="1.0" encoding="UTF-8"?>
        <rss version="2.0"><channel><title>UP主</title>
          <item>
            <title>新曲发布</title>
            <link>https://www.bilibili.com/video/BV1xx411c7mD</link>
            <pubDate>Tue, 22 Dec 2026 12:00:00 +0800</pubDate>
          </item>
        </channel></rss>"#;
        let (feed, items) =
            parse_feed_xml(xml, "https://rsshub.app/bilibili/user/video/123", "").unwrap();
        assert_eq!(feed.kind, "bilibili");
        assert_eq!(items[0].source, "bilibili");
        assert_eq!(items[0].video_id, "BV1xx411c7mD");
    }

    #[test]
    fn parse_opml_with_categories_and_defaults() {
        let opml = r#"<?xml version="1.0" encoding="UTF-8"?>
        <opml version="2.0"><body>
          <outline text="Podcasts">
            <outline text="某播客" xmlUrl="https://example.com/podcast.xml"/>
          </outline>
          <outline text="YouTube">
            <outline text="某频道" xmlUrl="https://www.youtube.com/feeds/videos.xml?channel_id=UC1"/>
          </outline>
          <outline text="Blog">
            <outline text="纯文字博客" xmlUrl="https://blog.example.com/feed.xml"/>
          </outline>
        </body></opml>"#;
        let list = parse_opml(opml).unwrap();
        assert_eq!(list.len(), 3);
        assert!(list[0].selected);
        assert!(list[1].selected);
        assert_eq!(list[1].kind, "youtube");
        assert!(!list[2].selected);
    }

    #[test]
    fn rsshub_youtube_playlist_with_image_enclosure_maps_to_youtube() {
        let xml = r#"<?xml version="1.0" encoding="UTF-8"?>
        <rss version="2.0"><channel><title>示例 YouTube 播放列表</title>
          <item>
            <title>示例视频标题</title>
            <link>https://www.youtube.com/watch?v=dQw4w9WgXcQ</link>
            <guid isPermaLink="false">dQw4w9WgXcQ</guid>
            <pubDate>Tue, 22 Dec 2026 12:00:00 +0800</pubDate>
            <enclosure url="https://i.ytimg.com/vi/dQw4w9WgXcQ/maxresdefault.jpg" type="image/jpeg"/>
          </item>
        </channel></rss>"#;
        let (feed, items) = parse_feed_xml(
            xml,
            "https://rsshub.example.com/youtube/playlist/PLexample123",
            "",
        )
        .unwrap();
        assert_eq!(feed.kind, "youtube");
        assert_eq!(items.len(), 1);
        assert_eq!(items[0].source, "youtube");
        assert_eq!(items[0].video_id, "dQw4w9WgXcQ");
        assert_eq!(items[0].audio_url, "");
        assert_eq!(
            items[0].thumb,
            "https://i.ytimg.com/vi/dQw4w9WgXcQ/maxresdefault.jpg"
        );
    }

    #[test]
    fn rss_with_image_and_audio_enclosures_picks_audio() {
        let xml = r#"<?xml version="1.0" encoding="UTF-8"?>
        <rss version="2.0"><channel><title>双附件播客</title>
          <item>
            <title>EP02</title>
            <guid>ep-02</guid>
            <pubDate>Wed, 23 Dec 2026 08:00:00 +0800</pubDate>
            <enclosure url="https://cdn.example.com/cover.jpg" type="image/jpeg"/>
            <enclosure url="https://cdn.example.com/ep02.m4a" type="audio/mp4"/>
          </item>
        </channel></rss>"#;
        let (feed, items) = parse_feed_xml(xml, "https://example.com/feed.xml", "").unwrap();
        assert_eq!(feed.kind, "rss");
        assert_eq!(items.len(), 1);
        assert_eq!(items[0].source, "podcast");
        assert_eq!(items[0].audio_url, "https://cdn.example.com/ep02.m4a");
        assert_eq!(items[0].thumb, "https://cdn.example.com/cover.jpg");
    }

    #[test]
    fn repair_corrupted_youtube_podcast_cache_and_track() {
        let mut cache = PodcastCache::default();
        cache.feeds.insert(
            "feed:yt_demo".to_string(),
            vec![
                PodcastEpisodeItem {
                    video_id: "pod:f21b7e5b20c5d1e8".to_string(),
                    title: "示例视频标题".to_string(),
                    feed_id: "feed:yt_demo".to_string(),
                    feed_title: "示例 YouTube 播放列表".to_string(),
                    channel: "示例频道".to_string(),
                    duration: String::new(),
                    duration_secs: 0,
                    pub_text: String::new(),
                    pub_ts: 1,
                    source: "podcast".to_string(),
                    audio_url: "https://i.ytimg.com/vi/dQw4w9WgXcQ/maxresdefault.jpg".to_string(),
                    feed_url: "https://rsshub.example.com/youtube/playlist/PLexample123".to_string(),
                    thumb: String::new(),
                    chapters: vec![],
                },
                PodcastEpisodeItem {
                    video_id: "pod:pureimage".to_string(),
                    title: "纯图条目".to_string(),
                    feed_id: "feed:yt_demo".to_string(),
                    feed_title: "测试".to_string(),
                    channel: "测试".to_string(),
                    duration: String::new(),
                    duration_secs: 0,
                    pub_text: String::new(),
                    pub_ts: 0,
                    source: "podcast".to_string(),
                    audio_url: "https://example.com/only-pic.png?w=600".to_string(),
                    feed_url: "https://example.com/feed.xml".to_string(),
                    thumb: String::new(),
                    chapters: vec![],
                },
            ],
        );
        assert!(repair_cache(&mut cache));
        let fixed = &cache.feeds["feed:yt_demo"];
        assert_eq!(fixed.len(), 1);
        assert_eq!(fixed[0].source, "youtube");
        assert_eq!(fixed[0].video_id, "dQw4w9WgXcQ");
        assert_eq!(fixed[0].audio_url, "");
        assert_eq!(
            fixed[0].thumb,
            "https://i.ytimg.com/vi/dQw4w9WgXcQ/maxresdefault.jpg"
        );

        let mut tr = crate::models::Track {
            video_id: "pod:f21b7e5b20c5d1e8".to_string(),
            title: "示例视频标题".to_string(),
            channel: "示例频道".to_string(),
            duration: String::new(),
            vc: 0,
            pub_text: String::new(),
            source: "podcast".to_string(),
            thumb: String::new(),
            page: None,
            single_episode: None,
            local_path: None,
            local_folder: None,
            audio_url: Some("https://i.ytimg.com/vi/dQw4w9WgXcQ/maxresdefault.jpg".to_string()),
            feed_url: Some("https://rsshub.example.com/youtube/playlist/PLexample123".to_string()),
        };
        assert!(repair_track(&mut tr));
        assert_eq!(tr.source, "youtube");
        assert_eq!(tr.video_id, "dQw4w9WgXcQ");
        assert_eq!(tr.audio_url, None);
        assert_eq!(
            tr.thumb,
            "https://i.ytimg.com/vi/dQw4w9WgXcQ/maxresdefault.jpg"
        );
    }

    #[test]
    fn podcast_cache_roundtrip() {
        let nonce = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("rp_pod_cache_{}", nonce));
        let mut cache = PodcastCache::default();
        cache.feeds.insert("feed:1".to_string(), vec![]);
        save_cache_atomic(&dir, &cache).unwrap();
        let loaded = load_cache(&dir);
        let _ = fs::remove_dir_all(&dir);
        assert!(loaded.feeds.contains_key("feed:1"));
    }

    #[test]
    fn podcast_unread_count_baseline_and_accumulation() {
        assert_eq!(compute_updated_unread_count(0, false, 12, 12), 0);
        assert_eq!(compute_updated_unread_count(0, true, 3, 20), 3);
        assert_eq!(compute_updated_unread_count(3, true, 2, 22), 5);
        assert_eq!(compute_updated_unread_count(8, true, 5, 10), 10);
    }

    #[test]
    fn podcast_feeds_sort_unread_first_then_latest() {
        let mk = |id: &str, title: &str, latest_pub_ts: u64, unread_count: usize| PodcastFeed {
            id: id.to_string(),
            title: title.to_string(),
            feed_url: format!("https://example.com/{}.xml", id),
            kind: "rss".to_string(),
            author: String::new(),
            thumb: String::new(),
            last_fetched_at: 100,
            etag: None,
            last_modified: None,
            latest_pub_ts,
            item_count: 10,
            unread_count,
        };
        let mut feeds = vec![
            mk("a", "最新已读", 500, 0),
            mk("b", "较早未读", 200, 1),
            mk("c", "较新未读", 300, 2),
            mk("d", "旧已读", 100, 0),
        ];
        sort_podcast_feeds(&mut feeds);
        let ids: Vec<&str> = feeds.iter().map(|f| f.id.as_str()).collect();
        assert_eq!(ids, vec!["c", "b", "a", "d"]);

        feeds.iter_mut().find(|f| f.id == "b").unwrap().unread_count = 0;
        sort_podcast_feeds(&mut feeds);
        let ids_after: Vec<&str> = feeds.iter().map(|f| f.id.as_str()).collect();
        assert_eq!(ids_after, vec!["c", "a", "b", "d"]);
    }

    #[test]
    fn podcast_merge_accumulates_history_without_losing_evicted_items() {
        let mk_ep = |idx: u64| PodcastEpisodeItem {
            video_id: format!("ep:{}", idx),
            title: format!("Episode {}", idx),
            feed_id: "feed:1".to_string(),
            feed_title: "Test Feed".to_string(),
            channel: "Host".to_string(),
            duration: "10:00".to_string(),
            duration_secs: 600,
            pub_text: String::new(),
            pub_ts: 1000 + idx,
            source: "podcast".to_string(),
            audio_url: format!("https://example.com/{}.mp3", idx),
            feed_url: "https://example.com/feed.xml".to_string(),
            thumb: String::new(),
            chapters: vec![],
        };
        let day1: Vec<PodcastEpisodeItem> = (1..=15).rev().map(mk_ep).collect();
        let day2: Vec<PodcastEpisodeItem> = (2..=16).rev().map(mk_ep).collect();

        let (merged, new_count) = merge_feed_episodes(&day1, day2);
        assert_eq!(new_count, 1);
        assert_eq!(merged.len(), 16);
        assert_eq!(merged.first().unwrap().video_id, "ep:16");
        assert_eq!(merged.last().unwrap().video_id, "ep:1");
        assert!(merged.windows(2).all(|w| w[0].pub_ts >= w[1].pub_ts));
    }

    #[tokio::test]
    async fn podcast_refresh_stream_filters_cooldown_when_not_forced() {
        let now = unix_now_secs();
        let recent_feed = PodcastFeed {
            id: "feed:recent".to_string(),
            title: "Recent".to_string(),
            feed_url: "https://example.com/recent.xml".to_string(),
            kind: "rss".to_string(),
            author: String::new(),
            thumb: String::new(),
            last_fetched_at: now,
            etag: None,
            last_modified: None,
            latest_pub_ts: now,
            item_count: 1,
            unread_count: 0,
        };
        let (total, mut rx) = spawn_refresh_feeds_stream(vec![recent_feed], None, false);
        assert_eq!(total, 0);
        assert!(rx.recv().await.is_none());
    }
}
