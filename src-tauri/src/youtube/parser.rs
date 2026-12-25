use crate::models::{Chapter, Track};
use once_cell::sync::Lazy;
use regex::Regex;
use serde_json::Value;

static RE_INITIAL_DATA: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"(?s)var ytInitialData\s*=\s*(\{.+?\});\s*</script>").unwrap());
static RE_PLAYER_RESPONSE: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"(?s)var ytInitialPlayerResponse\s*=\s*(\{.+?\});\s*</script>").unwrap()
});
static RE_API_KEY: Lazy<Regex> =
    Lazy::new(|| Regex::new(r#""INNERTUBE_API_KEY"\s*:\s*"([^"]+)""#).unwrap());
static RE_CLIENT_VER: Lazy<Regex> =
    Lazy::new(|| Regex::new(r#""clientVersion"\s*:\s*"([\d.]+)""#).unwrap());
static RE_CHANNEL_ID: Lazy<Regex> =
    Lazy::new(|| Regex::new(r#""channelId":"(UC[\w-]{22})""#).unwrap());
static RE_LENGTH_SECONDS: Lazy<Regex> =
    Lazy::new(|| Regex::new(r#""lengthSeconds":"(\d+)""#).unwrap());
static RE_VIEW_COUNT: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"(?i)([\d.]+)\s*(万|亿|k|m|b)?").unwrap());
static RE_VIDEO_ID: Lazy<Regex> = Lazy::new(|| Regex::new(r"^[\w-]{11}$").unwrap());
static RE_DESC_CHAPTER: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"(?m)^\s*(\d{1,2}:\d{2}(?::\d{2})?)\s+([^\r\n]+)").unwrap());
static RE_ISO_DUR: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$").unwrap());

pub fn fmt_duration(seconds: u64) -> String {
    let h = seconds / 3600;
    let m = (seconds % 3600) / 60;
    let s = seconds % 60;
    if h > 0 {
        format!("{}:{:02}:{:02}", h, m, s)
    } else {
        format!("{}:{:02}", m, s)
    }
}

pub fn iso_duration(iso: &str) -> String {
    if let Some(caps) = RE_ISO_DUR.captures(iso) {
        let h: u64 = caps.get(1).and_then(|m| m.as_str().parse().ok()).unwrap_or(0);
        let mi: u64 = caps.get(2).and_then(|m| m.as_str().parse().ok()).unwrap_or(0);
        let s: u64 = caps.get(3).and_then(|m| m.as_str().parse().ok()).unwrap_or(0);
        let total = h * 3600 + mi * 60 + s;
        if total > 0 {
            return fmt_duration(total);
        }
    }
    String::new()
}

/// 观看数文本 → 数字："108,471,713次观看" / "1.2万次观看" / "1.2M views"
pub fn parse_view_count(text: &str) -> u64 {
    let cleaned = text.replace(',', "");
    if let Some(caps) = RE_VIEW_COUNT.captures(&cleaned) {
        let mut n: f64 = caps.get(1).and_then(|m| m.as_str().parse().ok()).unwrap_or(0.0);
        if n <= 0.0 {
            return 0;
        }
        let u = caps.get(2).map(|m| m.as_str().to_lowercase()).unwrap_or_default();
        match u.as_str() {
            "万" => n *= 1e4,
            "亿" => n *= 1e8,
            "k" => n *= 1e3,
            "m" => n *= 1e6,
            "b" => n *= 1e9,
            _ => {}
        }
        return n.round() as u64;
    }
    0
}

fn read_text_field(val: Option<&Value>) -> String {
    let Some(v) = val else {
        return String::new();
    };
    if let Some(s) = v.get("simpleText").and_then(|x| x.as_str()) {
        return s.to_string();
    }
    if let Some(runs) = v.get("runs").and_then(|x| x.as_array()) {
        let mut out = String::new();
        for r in runs {
            if let Some(t) = r.get("text").and_then(|x| x.as_str()) {
                out.push_str(t);
            }
        }
        return out;
    }
    String::new()
}

pub fn extract_initial_data(html: &str) -> Option<Value> {
    let caps = RE_INITIAL_DATA.captures(html)?;
    serde_json::from_str(caps.get(1)?.as_str()).ok()
}

pub fn extract_player_response(html: &str) -> Option<Value> {
    let caps = RE_PLAYER_RESPONSE.captures(html)?;
    serde_json::from_str(caps.get(1)?.as_str()).ok()
}

pub fn extract_innertube_credentials(html: &str) -> (String, String) {
    let api_key = RE_API_KEY
        .captures(html)
        .and_then(|c| c.get(1))
        .map(|m| m.as_str().to_string())
        .unwrap_or_default();
    let client_ver = RE_CLIENT_VER
        .captures(html)
        .and_then(|c| c.get(1))
        .map(|m| m.as_str().to_string())
        .unwrap_or_else(|| "2.20240101.00.00".to_string());
    (api_key, client_ver)
}

pub fn extract_channel_id(html: &str) -> Option<String> {
    RE_CHANNEL_ID
        .captures(html)
        .and_then(|c| c.get(1))
        .map(|m| m.as_str().to_string())
}

pub fn extract_duration_from_watch(html: &str) -> Option<String> {
    let sec: u64 = RE_LENGTH_SECONDS
        .captures(html)
        .and_then(|c| c.get(1))
        .and_then(|m| m.as_str().parse().ok())?;
    if sec == 0 {
        None
    } else {
        Some(fmt_duration(sec))
    }
}

pub fn collect_video_renderers<'a>(node: &'a Value, out: &mut Vec<&'a Value>, depth: usize) {
    if depth > 30 {
        return;
    }
    match node {
        Value::Array(arr) => {
            for item in arr {
                collect_video_renderers(item, out, depth + 1);
            }
        }
        Value::Object(map) => {
            if let Some(vr) = map.get("videoRenderer") {
                out.push(vr);
            }
            for v in map.values() {
                if v.is_object() || v.is_array() {
                    collect_video_renderers(v, out, depth + 1);
                }
            }
        }
        _ => {}
    }
}

pub fn collect_continuations(node: &Value, out: &mut Vec<String>, depth: usize) {
    if depth > 30 {
        return;
    }
    match node {
        Value::Array(arr) => {
            for item in arr {
                collect_continuations(item, out, depth + 1);
            }
        }
        Value::Object(map) => {
            if let Some(tok) = map
                .get("continuationItemRenderer")
                .and_then(|x| x.get("continuationEndpoint"))
                .and_then(|x| x.get("continuationCommand"))
                .and_then(|x| x.get("token"))
                .and_then(|x| x.as_str())
            {
                out.push(tok.to_string());
            }
            for v in map.values() {
                if v.is_object() || v.is_array() {
                    collect_continuations(v, out, depth + 1);
                }
            }
        }
        _ => {}
    }
}

pub fn map_video_renders(raws: &[&Value]) -> Vec<Track> {
    let mut items = Vec::with_capacity(raws.len());
    for v in raws {
        let Some(video_id) = v.get("videoId").and_then(|x| x.as_str()) else {
            continue;
        };
        if !RE_VIDEO_ID.is_match(video_id) {
            continue;
        }
        let title = read_text_field(v.get("title"));
        if title.is_empty() {
            continue;
        }
        let channel = {
            let c1 = read_text_field(v.get("ownerText"));
            if !c1.is_empty() {
                c1
            } else {
                read_text_field(v.get("longBylineText"))
            }
        };
        let duration = read_text_field(v.get("lengthText"));
        let vct = read_text_field(v.get("viewCountText"));
        let vc = parse_view_count(&vct);
        let pub_text = read_text_field(v.get("publishedTimeText"));
        items.push(Track {
            video_id: video_id.to_string(),
            title,
            channel,
            duration,
            vc,
            pub_text,
            source: "youtube".to_string(),
            thumb: String::new(),
            page: None,
            single_episode: None,
            local_path: None,
            local_folder: None,
            audio_url: None,
            feed_url: None,
        });
    }
    items
}

fn collect_chapter_renderers<'a>(node: &'a Value, out: &mut Vec<&'a Value>, depth: usize) {
    if depth > 30 {
        return;
    }
    match node {
        Value::Array(arr) => {
            for item in arr {
                collect_chapter_renderers(item, out, depth + 1);
            }
        }
        Value::Object(map) => {
            if let Some(ch) = map.get("chapterRenderer") {
                out.push(ch);
            }
            for v in map.values() {
                if v.is_object() || v.is_array() {
                    collect_chapter_renderers(v, out, depth + 1);
                }
            }
        }
        _ => {}
    }
}

pub fn parse_chapters_from_description(desc: &str) -> Vec<Chapter> {
    let mut out = Vec::new();
    for caps in RE_DESC_CHAPTER.captures_iter(desc) {
        let ts = caps.get(1).map(|m| m.as_str()).unwrap_or("");
        let title = caps.get(2).map(|m| m.as_str().trim()).unwrap_or("");
        if title.is_empty() {
            continue;
        }
        let parts: Vec<u64> = ts.split(':').filter_map(|p| p.parse().ok()).collect();
        let sec = match parts.as_slice() {
            [h, m, s] => h * 3600 + m * 60 + s,
            [m, s] => m * 60 + s,
            _ => continue,
        };
        out.push(Chapter {
            t: sec,
            title: title.to_string(),
        });
    }
    out
}

pub fn extract_chapters(html: &str) -> Vec<Chapter> {
    let mut chapters = Vec::new();
    if let Some(data) = extract_initial_data(html) {
        let mut raws = Vec::new();
        collect_chapter_renderers(&data, &mut raws, 0);
        for cr in raws {
            let t_ms = cr
                .get("timeRangeStartMillis")
                .and_then(|x| x.as_u64())
                .unwrap_or(0);
            let title = read_text_field(cr.get("title"));
            if !title.is_empty() {
                chapters.push(Chapter {
                    t: (t_ms as f64 / 1000.0).round() as u64,
                    title,
                });
            }
        }
    }
    if chapters.is_empty() {
        if let Some(pr) = extract_player_response(html) {
            if let Some(desc) = pr
                .get("videoDetails")
                .and_then(|x| x.get("shortDescription"))
                .and_then(|x| x.as_str())
            {
                chapters = parse_chapters_from_description(desc);
            }
        }
    }
    chapters.sort_by_key(|c| c.t);
    chapters.dedup_by_key(|c| c.t);
    if chapters.len() >= 2 {
        chapters
    } else {
        Vec::new()
    }
}

fn collect_keyed_objects<'a>(
    node: &'a Value,
    key: &str,
    out: &mut Vec<&'a Value>,
    depth: usize,
) {
    if depth > 30 {
        return;
    }
    match node {
        Value::Array(arr) => {
            for item in arr {
                collect_keyed_objects(item, key, out, depth + 1);
            }
        }
        Value::Object(map) => {
            if let Some(found) = map.get(key) {
                out.push(found);
            }
            for v in map.values() {
                if v.is_object() || v.is_array() {
                    collect_keyed_objects(v, key, out, depth + 1);
                }
            }
        }
        _ => {}
    }
}

fn parse_lockup_duration(lvm: &Value) -> String {
    let Some(overlays) = lvm
        .get("contentImage")
        .and_then(|x| x.get("thumbnailViewModel"))
        .and_then(|x| x.get("overlays"))
        .and_then(|x| x.as_array())
    else {
        return String::new();
    };
    for ov in overlays {
        let Some(badges) = ov
            .get("thumbnailBottomOverlayViewModel")
            .and_then(|x| x.get("badges"))
            .and_then(|x| x.as_array())
        else {
            continue;
        };
        for b in badges {
            if let Some(txt) = b
                .get("thumbnailBadgeViewModel")
                .and_then(|x| x.get("text"))
                .and_then(|x| x.as_str())
            {
                let t = txt.trim();
                if t.contains(':') {
                    return t.to_string();
                }
            }
        }
    }
    String::new()
}

fn parse_lockup_view_model(lvm: &Value) -> Option<Track> {
    let ctype = lvm.get("contentType").and_then(|x| x.as_str()).unwrap_or("");
    if !ctype.is_empty() && ctype != "LOCKUP_CONTENT_TYPE_VIDEO" {
        return None;
    }
    let video_id = lvm.get("contentId").and_then(|x| x.as_str())?.trim();
    if !RE_VIDEO_ID.is_match(video_id) {
        return None;
    }
    let lm = lvm.get("metadata").and_then(|x| x.get("lockupMetadataViewModel"))?;
    let title = lm
        .get("title")
        .and_then(|x| x.get("content"))
        .and_then(|x| x.as_str())
        .unwrap_or("")
        .trim()
        .to_string();
    if title.is_empty() {
        return None;
    }

    let rows = lm
        .get("metadata")
        .and_then(|x| x.get("contentMetadataViewModel"))
        .and_then(|x| x.get("metadataRows"))
        .and_then(|x| x.as_array());

    let mut channel = String::new();
    let mut vc = 0_u64;
    let mut pub_text = String::new();

    if let Some(rows_arr) = rows {
        if let Some(r0) = rows_arr.first().and_then(|x| x.get("metadataParts")).and_then(|x| x.as_array()) {
            if let Some(s) = r0.first().and_then(|x| x.get("text")).and_then(|x| x.get("content")).and_then(|x| x.as_str()) {
                channel = s.trim().to_string();
            }
        }
        if let Some(r1) = rows_arr.get(1).and_then(|x| x.get("metadataParts")).and_then(|x| x.as_array()) {
            if let Some(p0) = r1.first() {
                let txt = p0
                    .get("text")
                    .and_then(|x| x.get("content"))
                    .and_then(|x| x.as_str())
                    .unwrap_or("");
                vc = parse_view_count(txt);
            }
            if let Some(p1) = r1.get(1) {
                pub_text = p1
                    .get("text")
                    .and_then(|x| x.get("content"))
                    .and_then(|x| x.as_str())
                    .unwrap_or("")
                    .trim()
                    .to_string();
            }
        }
    }

    if channel.is_empty() {
        if let Some(lbl) = lm
            .get("image")
            .and_then(|x| x.get("decoratedAvatarViewModel"))
            .and_then(|x| x.get("a11yLabel"))
            .and_then(|x| x.as_str())
        {
            channel = lbl
                .trim_start_matches("前往频道：")
                .trim_start_matches("前往頻道：")
                .trim_start_matches("Go to channel ")
                .trim()
                .to_string();
        }
    }

    let duration = parse_lockup_duration(lvm);
    Some(Track {
        video_id: video_id.to_string(),
        title,
        channel,
        duration,
        vc,
        pub_text,
        source: "youtube".to_string(),
        thumb: String::new(),
        page: None,
        single_episode: None,
        local_path: None,
        local_folder: None,
        audio_url: None,
        feed_url: None,
    })
}

fn parse_compact_video_renderer(cvr: &Value) -> Option<Track> {
    let video_id = cvr.get("videoId").and_then(|x| x.as_str())?.trim();
    if !RE_VIDEO_ID.is_match(video_id) {
        return None;
    }
    let title = read_text_field(cvr.get("title"));
    if title.is_empty() {
        return None;
    }
    let channel = read_text_field(cvr.get("longBylineText").or_else(|| cvr.get("shortBylineText")));
    let duration = read_text_field(cvr.get("lengthText"));
    let vc = parse_view_count(&read_text_field(cvr.get("viewCountText")));
    let pub_text = read_text_field(cvr.get("publishedTimeText"));
    Some(Track {
        video_id: video_id.to_string(),
        title,
        channel,
        duration,
        vc,
        pub_text,
        source: "youtube".to_string(),
        thumb: String::new(),
        page: None,
        single_episode: None,
        local_path: None,
        local_folder: None,
        audio_url: None,
        feed_url: None,
    })
}

pub fn extract_related_videos(html: &str) -> Vec<Track> {
    let Some(data) = extract_initial_data(html) else {
        return Vec::new();
    };
    let mut out = Vec::new();
    let mut seen = std::collections::HashSet::new();

    let mut lockups = Vec::new();
    collect_keyed_objects(&data, "lockupViewModel", &mut lockups, 0);
    for lvm in lockups {
        if let Some(tr) = parse_lockup_view_model(lvm) {
            if seen.insert(tr.video_id.clone()) {
                out.push(tr);
            }
        }
    }

    let mut compacts = Vec::new();
    collect_keyed_objects(&data, "compactVideoRenderer", &mut compacts, 0);
    for cvr in compacts {
        if let Some(tr) = parse_compact_video_renderer(cvr) {
            if seen.insert(tr.video_id.clone()) {
                out.push(tr);
            }
        }
    }

    out
}

pub fn extract_watch_keywords(html: &str) -> Vec<String> {
    let default_noise = [
        "video", "sharing", "camera phone", "video phone", "free", "upload",
        "视频", "分享", "拍照手机", "视频手机", "免费", "上传",
    ];
    let mut out = Vec::new();
    let mut seen = std::collections::HashSet::new();

    if let Some(data) = extract_initial_data(html) {
        let mut primaries = Vec::new();
        collect_keyed_objects(&data, "videoPrimaryInfoRenderer", &mut primaries, 0);
        for p in primaries {
            if let Some(runs) = p
                .get("superTitleLink")
                .and_then(|x| x.get("runs"))
                .and_then(|x| x.as_array())
            {
                for r in runs {
                    if let Some(txt) = r.get("text").and_then(|x| x.as_str()) {
                        let t = txt.trim().trim_start_matches('#').trim();
                        if t.chars().count() >= 2 && seen.insert(t.to_ascii_lowercase()) {
                            out.push(t.to_string());
                        }
                    }
                }
            }
        }
    }

    if let Some(pr) = extract_player_response(html) {
        if let Some(arr) = pr
            .get("videoDetails")
            .and_then(|x| x.get("keywords"))
            .and_then(|x| x.as_array())
        {
            for kw in arr {
                let Some(raw) = kw.as_str() else {
                    continue;
                };
                let t = raw.trim().trim_start_matches('#').trim();
                let lower = t.to_ascii_lowercase();
                if t.chars().count() < 2
                    || t.chars().count() > 14
                    || default_noise.contains(&lower.as_str())
                {
                    continue;
                }
                if seen.insert(lower) {
                    out.push(t.to_string());
                    if out.len() >= 10 {
                        break;
                    }
                }
            }
        }
    }

    out.truncate(10);
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_view_counts_and_durations() {
        assert_eq!(parse_view_count("108,471,713次观看"), 108471713);
        assert_eq!(parse_view_count("2968万次观看"), 29680000);
        assert_eq!(parse_view_count("1.1亿次观看"), 110000000);
        assert_eq!(parse_view_count("1.5M views"), 1500000);
        assert_eq!(parse_view_count("42K views"), 42000);
        assert_eq!(fmt_duration(278), "4:38");
        assert_eq!(fmt_duration(3725), "1:02:05");
        assert_eq!(iso_duration("PT4M32S"), "4:32");
        assert_eq!(iso_duration("PT1H2M5S"), "1:02:05");
    }

    #[test]
    fn extracts_video_renderers_and_continuations() {
        let html = r#"<script>var ytInitialData = {"contents":{"a":[{"videoRenderer":{"videoId":"dQw4w9WgXcQ","title":{"runs":[{"text":"Never Gonna Give You Up"}]},"ownerText":{"runs":[{"text":"Rick Astley"}]},"lengthText":{"simpleText":"3:33"},"viewCountText":{"simpleText":"1.5B views"},"publishedTimeText":{"simpleText":"15年前"}}},{"continuationItemRenderer":{"continuationEndpoint":{"continuationCommand":{"token":"TOK_123"}}}}]}};</script><script>"INNERTUBE_API_KEY":"KEY_ABC","clientVersion":"2.20260101.00.00"</script>"#;
        let data = extract_initial_data(html).unwrap();
        let mut raws = Vec::new();
        collect_video_renderers(&data, &mut raws, 0);
        let items = map_video_renders(&raws);
        assert_eq!(items.len(), 1);
        assert_eq!(items[0].video_id, "dQw4w9WgXcQ");
        assert_eq!(items[0].channel, "Rick Astley");
        assert_eq!(items[0].duration, "3:33");
        assert_eq!(items[0].vc, 1_500_000_000);

        let mut toks = Vec::new();
        collect_continuations(&data, &mut toks, 0);
        assert_eq!(toks, vec!["TOK_123"]);
        let (k, v) = extract_innertube_credentials(html);
        assert_eq!(k, "KEY_ABC");
        assert_eq!(v, "2.20260101.00.00");
    }

    #[test]
    fn extracts_chapters_from_description_fallback() {
        let desc = "Album notes\n0:00 Intro\n1:15 Main Theme\n03:10 Coda\n";
        let chapters = parse_chapters_from_description(desc);
        assert_eq!(chapters.len(), 3);
        assert_eq!(chapters[0], Chapter { t: 0, title: "Intro".to_string() });
        assert_eq!(chapters[1], Chapter { t: 75, title: "Main Theme".to_string() });
        assert_eq!(chapters[2], Chapter { t: 190, title: "Coda".to_string() });
    }

    #[test]
    fn extracts_related_videos_from_lockup_view_model() {
        let html = r#"<script>var ytInitialData = {"contents":{"x":[{"lockupViewModel":{"contentId":"02shyeHDzHw","contentType":"LOCKUP_CONTENT_TYPE_VIDEO","contentImage":{"thumbnailViewModel":{"overlays":[{"thumbnailBottomOverlayViewModel":{"badges":[{"thumbnailBadgeViewModel":{"text":"40:32"}}]}}]}},"metadata":{"lockupMetadataViewModel":{"title":{"content":"突然達成協議，背後發生了什麼？"},"metadata":{"contentMetadataViewModel":{"metadataRows":[{"metadataParts":[{"text":{"content":"LT視界"}}]},{"metadataParts":[{"text":{"content":"5.8万"}},{"text":{"content":"11小时前"}}]}]}}}}}}]}};</script>"#;
        let items = extract_related_videos(html);
        assert_eq!(items.len(), 1);
        assert_eq!(items[0].video_id, "02shyeHDzHw");
        assert_eq!(items[0].title, "突然達成協議，背後發生了什麼？");
        assert_eq!(items[0].channel, "LT視界");
        assert_eq!(items[0].duration, "40:32");
        assert_eq!(items[0].vc, 58000);
        assert_eq!(items[0].pub_text, "11小时前");
    }
}
