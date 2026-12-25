use crate::models::{Episode, Track, VideoDetail};
use crate::youtube::client::build_http_client_with_connect_timeout;
use once_cell::sync::Lazy;
use serde_json::Value;
use std::collections::{HashMap, HashSet};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex as StdMutex};
use std::time::{SystemTime, UNIX_EPOCH};
use tokio::sync::Mutex as AsyncMutex;

const BILI_PROXY_PREFER_SECS: u64 = 600;
const BILI_VIEW_CACHE_SECS: u64 = 120;

static DIRECT_BILI_CLIENT: Lazy<reqwest::Client> = Lazy::new(|| {
    build_http_client_with_connect_timeout(None, 3, 10)
        .unwrap_or_else(|_| reqwest::Client::new())
});
static PROXY_BILI_CLIENTS: Lazy<StdMutex<HashMap<String, reqwest::Client>>> =
    Lazy::new(|| StdMutex::new(HashMap::new()));
static PREFER_PROXY_UNTIL: AtomicU64 = AtomicU64::new(0);
static SESSION_REFRESH_LOCK: Lazy<AsyncMutex<()>> = Lazy::new(|| AsyncMutex::new(()));

pub fn should_prefer_proxy(prefer_until: u64, now: u64, has_proxy: bool) -> bool {
    has_proxy && prefer_until > now
}

fn get_pooled_bili_client(proxy: Option<&str>) -> Result<reqwest::Client, String> {
    let Some(p) = proxy else {
        return Ok(DIRECT_BILI_CLIENT.clone());
    };
    {
        if let Ok(guard) = PROXY_BILI_CLIENTS.lock() {
            if let Some(c) = guard.get(p) {
                return Ok(c.clone());
            }
        }
    }
    let built = build_http_client_with_connect_timeout(Some(p), 5, 12)?;
    if let Ok(mut guard) = PROXY_BILI_CLIENTS.lock() {
        if guard.len() >= 8 {
            guard.clear();
        }
        guard.insert(p.to_string(), built.clone());
    }
    Ok(built)
}

const MIXIN_KEY_ENC_TAB: [usize; 64] = [
    46, 47, 18, 2, 53, 8, 23, 32, 15, 50, 10, 31, 58, 3, 45, 35,
    27, 43, 5, 49, 33, 9, 42, 19, 29, 28, 14, 39, 12, 38, 41, 13,
    37, 48, 7, 16, 24, 55, 40, 61, 26, 17, 0, 1, 60, 51, 30, 4,
    22, 25, 54, 21, 56, 59, 6, 63, 57, 62, 11, 36, 20, 34, 44, 52,
];

const MD5_S: [u32; 64] = [
    7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22,
    5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20,
    4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23,
    6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21,
];

const MD5_K: [u32; 64] = [
    0xd76aa478, 0xe8c7b756, 0x242070db, 0xc1bdceee, 0xf57c0faf, 0x4787c62a, 0xa8304613, 0xfd469501,
    0x698098d8, 0x8b44f7af, 0xffff5bb1, 0x895cd7be, 0x6b901122, 0xfd987193, 0xa679438e, 0x49b40821,
    0xf61e2562, 0xc040b340, 0x265e5a51, 0xe9b6c7aa, 0xd62f105d, 0x02441453, 0xd8a1e681, 0xe7d3fbc8,
    0x21e1cde6, 0xc33707d6, 0xf4d50d87, 0x455a14ed, 0xa9e3e905, 0xfcefa3f8, 0x676f02d9, 0x8d2a4c8a,
    0xfffa3942, 0x8771f681, 0x6d9d6122, 0xfde5380c, 0xa4beea44, 0x4bdecfa9, 0xf6bb4b60, 0xbebfbc70,
    0x289b7ec6, 0xeaa127fa, 0xd4ef3085, 0x04881d05, 0xd9d4d039, 0xe6db99e5, 0x1fa27cf8, 0xc4ac5665,
    0xf4292244, 0x432aff97, 0xab9423a7, 0xfc93a039, 0x655b59c3, 0x8f0ccc92, 0xffeff47d, 0x85845dd1,
    0x6fa87e4f, 0xfe2ce6e0, 0xa3014314, 0x4e0811a1, 0xf7537e82, 0xbd3af235, 0x2ad7d2bb, 0xeb86d391,
];

#[derive(Default)]
pub struct BiliSession {
    pub cookie_header: String,
    pub img_key: String,
    pub sub_key: String,
    pub wbi_fetched_at: u64,
    pub cid_cache: HashMap<(String, u32), u64>,
    pub view_cache: HashMap<String, (u64, Value)>,
    pub view_locks: HashMap<String, Arc<AsyncMutex<()>>>,
}

fn unix_now_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

/// 纯 Rust RFC 1321 MD5（零额外依赖）
pub fn md5_hex(input: &[u8]) -> String {
    let mut a0: u32 = 0x67452301;
    let mut b0: u32 = 0xefcdab89;
    let mut c0: u32 = 0x98badcfe;
    let mut d0: u32 = 0x10325476;

    let bit_len = (input.len() as u64) * 8;
    let mut msg = input.to_vec();
    msg.push(0x80);
    while (msg.len() % 64) != 56 {
        msg.push(0x00);
    }
    msg.extend_from_slice(&bit_len.to_le_bytes());

    for chunk in msg.chunks_exact(64) {
        let mut m = [0u32; 16];
        for (i, w) in m.iter_mut().enumerate() {
            let off = i * 4;
            *w = u32::from_le_bytes([chunk[off], chunk[off + 1], chunk[off + 2], chunk[off + 3]]);
        }

        let mut a = a0;
        let mut b = b0;
        let mut c = c0;
        let mut d = d0;

        for i in 0..64 {
            let (f, g) = match i {
                0..=15 => ((b & c) | ((!b) & d), i),
                16..=31 => ((d & b) | ((!d) & c), (5 * i + 1) % 16),
                32..=47 => (b ^ c ^ d, (3 * i + 5) % 16),
                _ => (c ^ (b | (!d)), (7 * i) % 16),
            };
            let f = f.wrapping_add(a).wrapping_add(MD5_K[i]).wrapping_add(m[g]);
            a = d;
            d = c;
            c = b;
            b = b.wrapping_add(f.rotate_left(MD5_S[i]));
        }

        a0 = a0.wrapping_add(a);
        b0 = b0.wrapping_add(b);
        c0 = c0.wrapping_add(c);
        d0 = d0.wrapping_add(d);
    }

    let mut digest = [0u8; 16];
    digest[0..4].copy_from_slice(&a0.to_le_bytes());
    digest[4..8].copy_from_slice(&b0.to_le_bytes());
    digest[8..12].copy_from_slice(&c0.to_le_bytes());
    digest[12..16].copy_from_slice(&d0.to_le_bytes());
    let mut out = String::with_capacity(32);
    for b in digest {
        out.push_str(&format!("{:02x}", b));
    }
    out
}

pub fn is_bvid(id: &str) -> bool {
    let s = id.trim();
    if s.len() != 12 {
        return false;
    }
    let bytes = s.as_bytes();
    (bytes[0] == b'B' || bytes[0] == b'b')
        && (bytes[1] == b'V' || bytes[1] == b'v')
        && bytes[2..].iter().all(|b| b.is_ascii_alphanumeric())
}

fn canonical_bvid(id: &str) -> String {
    let s = id.trim();
    if s.len() == 12 {
        format!("BV{}", &s[2..])
    } else {
        s.to_string()
    }
}

fn extract_key_from_url(url: &str) -> String {
    url.rsplit('/')
        .next()
        .unwrap_or("")
        .split('.')
        .next()
        .unwrap_or("")
        .to_string()
}

fn get_mixin_key(img_key: &str, sub_key: &str) -> String {
    let orig: Vec<char> = format!("{}{}", img_key, sub_key).chars().collect();
    let mut out = String::with_capacity(32);
    for &idx in &MIXIN_KEY_ENC_TAB {
        if let Some(&ch) = orig.get(idx) {
            out.push(ch);
            if out.len() >= 32 {
                break;
            }
        }
    }
    out
}

fn sign_wbi_query(params: &[(&str, String)], img_key: &str, sub_key: &str) -> String {
    let mixin = get_mixin_key(img_key, sub_key);
    let mut pairs: Vec<(&str, String)> = params
        .iter()
        .map(|(k, v)| {
            let cleaned: String = v
                .chars()
                .filter(|c| !matches!(c, '!' | '\'' | '(' | ')' | '*'))
                .collect();
            (*k, cleaned)
        })
        .collect();
    pairs.push(("wts", unix_now_secs().to_string()));
    pairs.sort_by(|a, b| a.0.cmp(b.0));

    let query = pairs
        .iter()
        .map(|(k, v)| format!("{}={}", k, urlencoding::encode(v)))
        .collect::<Vec<_>>()
        .join("&");
    let w_rid = md5_hex(format!("{}{}", query, mixin).as_bytes());
    format!("{}&w_rid={}", query, w_rid)
}

pub fn strip_html_and_entities(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    let mut in_tag = false;
    for ch in raw.chars() {
        if ch == '<' {
            in_tag = true;
        } else if ch == '>' {
            in_tag = false;
        } else if !in_tag {
            out.push(ch);
        }
    }
    out.replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
        .replace("&apos;", "'")
        .replace("&nbsp;", " ")
        .trim()
        .to_string()
}

pub fn format_seconds(sec: u64) -> String {
    let h = sec / 3600;
    let m = (sec % 3600) / 60;
    let s = sec % 60;
    if h > 0 {
        format!("{}:{:02}:{:02}", h, m, s)
    } else {
        format!("{}:{:02}", m, s)
    }
}

pub fn normalize_bili_duration(raw: &str) -> String {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return String::new();
    }
    let parts: Vec<u64> = trimmed
        .split(':')
        .filter_map(|p| p.trim().parse::<u64>().ok())
        .collect();
    let total = match parts.len() {
        2 => parts[0] * 60 + parts[1],
        3 => parts[0] * 3600 + parts[1] * 60 + parts[2],
        1 => parts[0],
        _ => return trimmed.to_string(),
    };
    format_seconds(total)
}

fn normalize_pic(raw: &str) -> String {
    let s = raw.trim();
    if s.is_empty() {
        return String::new();
    }
    if s.starts_with("//") {
        format!("https:{}", s)
    } else if let Some(rest) = s.strip_prefix("http://") {
        format!("https://{}", rest)
    } else {
        s.to_string()
    }
}

fn relative_age_cn(pubdate: u64) -> String {
    if pubdate == 0 {
        return String::new();
    }
    let now = unix_now_secs();
    if now <= pubdate {
        return "刚刚".to_string();
    }
    let diff = now - pubdate;
    if diff < 60 {
        format!("{}秒前", diff)
    } else if diff < 3600 {
        format!("{}分钟前", diff / 60)
    } else if diff < 86400 {
        format!("{}小时前", diff / 3600)
    } else if diff < 86400 * 30 {
        format!("{}天前", diff / 86400)
    } else if diff < 86400 * 365 {
        format!("{}个月前", diff / (86400 * 30))
    } else {
        format!("{}年前", diff / (86400 * 365))
    }
}

fn parse_u64_field(v: Option<&Value>) -> u64 {
    match v {
        Some(Value::Number(n)) => n.as_u64().unwrap_or(0),
        Some(Value::String(s)) => s.trim().parse::<u64>().unwrap_or(0),
        _ => 0,
    }
}

async fn bili_get_with_client(
    client: &reqwest::Client,
    url: &str,
    cookie_header: &str,
) -> Result<reqwest::Response, String> {
    let mut req = client
        .get(url)
        .header("Accept", "application/json, text/plain, */*")
        .header("Referer", "https://www.bilibili.com/")
        .header("Origin", "https://www.bilibili.com")
        .header("Accept-Language", "zh-CN,zh;q=0.9,en;q=0.8");
    if !cookie_header.is_empty() {
        req = req.header("Cookie", cookie_header);
    }
    req.send()
        .await
        .map_err(|e| format!("B站网络请求失败: {}", e))
}

async fn bili_get_once(
    url: &str,
    cookie_header: &str,
    proxy: Option<&str>,
) -> Result<reqwest::Response, String> {
    let client = get_pooled_bili_client(proxy)?;
    bili_get_with_client(&client, url, cookie_header).await
}

/// 国内 B 站接口优先直连（3s 短建连超时 + 连接池复用）；直连失败且有代理时回退代理并记忆 10 分钟
async fn bili_get(
    url: &str,
    cookie_header: &str,
    fallback_proxy: Option<&str>,
) -> Result<reqwest::Response, String> {
    let now = unix_now_secs();
    let prefer_until = PREFER_PROXY_UNTIL.load(Ordering::Relaxed);
    if should_prefer_proxy(prefer_until, now, fallback_proxy.is_some()) {
        if let Some(p) = fallback_proxy {
            match bili_get_once(url, cookie_header, Some(p)).await {
                Ok(resp) => return Ok(resp),
                Err(_) => {
                    PREFER_PROXY_UNTIL.store(0, Ordering::Relaxed);
                }
            }
        }
        return bili_get_once(url, cookie_header, None).await;
    }

    match bili_get_once(url, cookie_header, None).await {
        Ok(resp) => Ok(resp),
        Err(direct_err) => {
            if let Some(p) = fallback_proxy {
                match bili_get_once(url, cookie_header, Some(p)).await {
                    Ok(resp) => {
                        PREFER_PROXY_UNTIL
                            .store(unix_now_secs() + BILI_PROXY_PREFER_SECS, Ordering::Relaxed);
                        crate::diag::log(
                            "bili_net",
                            "direct failed, switched to fallback proxy for 10m",
                        );
                        Ok(resp)
                    }
                    Err(_) => Err(direct_err),
                }
            } else if let Ok(fresh_direct) = build_http_client_with_connect_timeout(None, 3, 10) {
                bili_get_with_client(&fresh_direct, url, cookie_header)
                    .await
                    .map_err(|_| direct_err)
            } else {
                Err(direct_err)
            }
        }
    }
}

fn extract_bili_cookies(resp: &reqwest::Response) -> String {
    let mut pairs = Vec::new();
    for val in resp.headers().get_all(reqwest::header::SET_COOKIE) {
        if let Ok(s) = val.to_str() {
            if let Some(kv) = s.split(';').next() {
                let kv = kv.trim();
                if kv.starts_with("buvid3=") || kv.starts_with("b_nut=") {
                    pairs.push(kv.to_string());
                }
            }
        }
    }
    pairs.join("; ")
}

async fn refresh_session(
    session: &AsyncMutex<BiliSession>,
    fallback_proxy: Option<&str>,
    force_cookie: bool,
) -> Result<(String, String, String), String> {
    let existing_cookie = {
        let guard = session.lock().await;
        if force_cookie {
            String::new()
        } else {
            guard.cookie_header.clone()
        }
    };

    let cookie = if existing_cookie.is_empty() {
        let home_resp = bili_get("https://www.bilibili.com/", "", fallback_proxy).await?;
        extract_bili_cookies(&home_resp)
    } else {
        existing_cookie
    };

    let nav_resp = bili_get(
        "https://api.bilibili.com/x/web-interface/nav",
        &cookie,
        fallback_proxy,
    )
    .await?;
    let nav_json: Value = nav_resp
        .json()
        .await
        .map_err(|e| format!("解析 B站 nav 响应失败: {}", e))?;

    let wbi = nav_json
        .get("data")
        .and_then(|d| d.get("wbi_img"))
        .ok_or_else(|| "未能获取 B站 WBI 密钥".to_string())?;
    let img_url = wbi.get("img_url").and_then(|x| x.as_str()).unwrap_or("");
    let sub_url = wbi.get("sub_url").and_then(|x| x.as_str()).unwrap_or("");
    let img_key = extract_key_from_url(img_url);
    let sub_key = extract_key_from_url(sub_url);
    if img_key.is_empty() || sub_key.is_empty() {
        return Err("B站 WBI 密钥为空".to_string());
    }

    let mut guard = session.lock().await;
    if !cookie.is_empty() {
        guard.cookie_header = cookie.clone();
    }
    guard.img_key = img_key.clone();
    guard.sub_key = sub_key.clone();
    guard.wbi_fetched_at = unix_now_secs();

    Ok((guard.cookie_header.clone(), img_key, sub_key))
}

async fn ensure_session(
    session: &AsyncMutex<BiliSession>,
    fallback_proxy: Option<&str>,
) -> Result<(String, String, String), String> {
    let now = unix_now_secs();
    {
        let guard = session.lock().await;
        if !guard.cookie_header.is_empty()
            && !guard.img_key.is_empty()
            && !guard.sub_key.is_empty()
            && now.saturating_sub(guard.wbi_fetched_at) < 4 * 3600
        {
            return Ok((
                guard.cookie_header.clone(),
                guard.img_key.clone(),
                guard.sub_key.clone(),
            ));
        }
    }
    let _refresh_guard = SESSION_REFRESH_LOCK.lock().await;
    let now_after = unix_now_secs();
    {
        let guard = session.lock().await;
        if !guard.cookie_header.is_empty()
            && !guard.img_key.is_empty()
            && !guard.sub_key.is_empty()
            && now_after.saturating_sub(guard.wbi_fetched_at) < 4 * 3600
        {
            return Ok((
                guard.cookie_header.clone(),
                guard.img_key.clone(),
                guard.sub_key.clone(),
            ));
        }
    }
    refresh_session(session, fallback_proxy, false).await
}

async fn force_refresh_session(
    session: &AsyncMutex<BiliSession>,
    fallback_proxy: Option<&str>,
) -> Result<(String, String, String), String> {
    let _refresh_guard = SESSION_REFRESH_LOCK.lock().await;
    refresh_session(session, fallback_proxy, true).await
}

fn should_refresh_cookie_on_detail_error(err: &str, cookie_empty: bool) -> bool {
    cookie_empty || err.contains("412") || err.contains("-352")
}

fn parse_search_items(data: &Value) -> (Vec<Track>, u64) {
    let num_pages = parse_u64_field(data.get("numPages"));
    let mut items = Vec::new();
    if let Some(arr) = data.get("result").and_then(|x| x.as_array()) {
        for r in arr {
            let bvid = r.get("bvid").and_then(|x| x.as_str()).unwrap_or("").trim();
            if bvid.is_empty() {
                continue;
            }
            let title_raw = r.get("title").and_then(|x| x.as_str()).unwrap_or("");
            let title = strip_html_and_entities(title_raw);
            let channel = strip_html_and_entities(
                r.get("author").and_then(|x| x.as_str()).unwrap_or(""),
            );
            let duration = normalize_bili_duration(
                r.get("duration").and_then(|x| x.as_str()).unwrap_or(""),
            );
            let vc = parse_u64_field(r.get("play"));
            let pub_text = relative_age_cn(parse_u64_field(r.get("pubdate")));
            let thumb = normalize_pic(r.get("pic").and_then(|x| x.as_str()).unwrap_or(""));
            items.push(Track {
                video_id: canonical_bvid(bvid),
                title,
                channel,
                duration,
                vc,
                pub_text,
                source: "bilibili".to_string(),
                thumb,
                page: None,
                single_episode: None,
                local_path: None,
                local_folder: None,
                audio_url: None,
                feed_url: None,
            });
        }
    }
    (items, num_pages)
}

pub async fn search_videos(
    session: &AsyncMutex<BiliSession>,
    q: &str,
    page: u32,
    order: Option<&str>,
    fallback_proxy: Option<&str>,
) -> Result<(Vec<Track>, bool), String> {
    let query_text = q.trim();
    if query_text.is_empty() {
        return Ok((Vec::new(), false));
    }

    let (mut cookie, mut img_key, mut sub_key) = ensure_session(session, fallback_proxy).await?;

    for attempt in 0..2 {
        let mut params = vec![
            ("keyword", query_text.to_string()),
            ("search_type", "video".to_string()),
            ("page", page.max(1).to_string()),
            ("page_size", "20".to_string()),
        ];
        if let Some(ord) = order {
            if !ord.is_empty() {
                params.push(("order", ord.to_string()));
            }
        }
        let signed = sign_wbi_query(&params, &img_key, &sub_key);
        let url = format!("https://api.bilibili.com/x/web-interface/wbi/search/type?{}", signed);
        let resp = bili_get(&url, &cookie, fallback_proxy).await?;
        let json: Value = resp
            .json()
            .await
            .map_err(|e| format!("解析 B站搜索结果失败: {}", e))?;
        let code = json.get("code").and_then(|x| x.as_i64()).unwrap_or(-1);
        if (code == -352 || code == -412) && attempt == 0 {
            let refreshed = force_refresh_session(session, fallback_proxy).await?;
            cookie = refreshed.0;
            img_key = refreshed.1;
            sub_key = refreshed.2;
            continue;
        }
        if code != 0 {
            let msg = json.get("message").and_then(|x| x.as_str()).unwrap_or("未知错误");
            return Err(format!("B站搜索失败（code {}）：{}", code, msg));
        }
        let data = json.get("data").cloned().unwrap_or(Value::Null);
        let (items, num_pages) = parse_search_items(&data);
        let has_more = (page as u64) < num_pages && !items.is_empty();
        return Ok((items, has_more));
    }

    Err("B站搜索风控校验失败，请稍后重试".to_string())
}

pub async fn fetch_suggest(q: &str, fallback_proxy: Option<&str>) -> Result<Vec<String>, String> {
    let trimmed = q.trim();
    if trimmed.is_empty() {
        return Ok(Vec::new());
    }
    let url = format!(
        "https://s.search.bilibili.com/main/suggest?term={}&main_ver=v1",
        urlencoding::encode(trimmed)
    );
    let resp = bili_get(&url, "", fallback_proxy).await?;
    let json: Value = resp
        .json()
        .await
        .map_err(|e| format!("解析 B站联想失败: {}", e))?;
    let mut out = Vec::new();
    if let Some(arr) = json
        .get("result")
        .and_then(|r| r.get("tag"))
        .and_then(|t| t.as_array())
    {
        for item in arr.iter().take(8) {
            if let Some(val) = item.get("value").and_then(|x| x.as_str()) {
                let s = strip_html_and_entities(val);
                if !s.is_empty() {
                    out.push(s);
                }
            }
        }
    }
    Ok(out)
}

pub async fn get_cookie_header(
    session: &AsyncMutex<BiliSession>,
    fallback_proxy: Option<&str>,
) -> String {
    match ensure_session(session, fallback_proxy).await {
        Ok((cookie, _, _)) => cookie,
        Err(_) => String::new(),
    }
}

pub fn parse_video_detail_json(cid: &str, data: &Value) -> VideoDetail {
    let dur_secs = parse_u64_field(data.get("duration"));
    let duration = if dur_secs > 0 {
        Some(format_seconds(dur_secs))
    } else {
        None
    };
    let owner = data.get("owner").unwrap_or(&Value::Null);
    let channel_id = parse_u64_field(owner.get("mid"));
    let channel = owner
        .get("name")
        .and_then(|x| x.as_str())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    let title = data
        .get("title")
        .and_then(|x| x.as_str())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    let thumb = data
        .get("pic")
        .and_then(|x| x.as_str())
        .map(normalize_pic)
        .filter(|s| !s.is_empty());

    let mut episodes = Vec::new();
    let mut collection_kind = String::new();
    let mut collection_key = String::new();
    let mut collection_title: Option<String> = None;

    if let Some(pages) = data.get("pages").and_then(|x| x.as_array()) {
        if pages.len() >= 2 {
            for (i, p) in pages.iter().enumerate() {
                let page_num = parse_u64_field(p.get("page")).max((i + 1) as u64) as u32;
                let part_title = p
                    .get("part")
                    .and_then(|x| x.as_str())
                    .map(|s| s.trim())
                    .filter(|s| !s.is_empty())
                    .map(|s| s.to_string())
                    .unwrap_or_else(|| format!("P{}", page_num));
                let ep_dur = parse_u64_field(p.get("duration"));
                episodes.push(Episode {
                    index: (i + 1) as u32,
                    video_id: cid.to_string(),
                    page: page_num,
                    title: part_title,
                    duration: ep_dur,
                });
            }
            collection_kind = "part".to_string();
            collection_key = cid.to_string();
            collection_title = Some("分P选集".to_string());
        }
    }

    if episodes.is_empty() {
        if let Some(season) = data.get("ugc_season") {
            let season_id = parse_u64_field(season.get("id"));
            let season_title = season
                .get("title")
                .and_then(|x| x.as_str())
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty());
            let mut seen = HashSet::new();
            let mut list = Vec::new();
            if let Some(sections) = season.get("sections").and_then(|x| x.as_array()) {
                for sec in sections {
                    if let Some(eps) = sec.get("episodes").and_then(|x| x.as_array()) {
                        for ep in eps {
                            let raw_bv = ep
                                .get("bvid")
                                .and_then(|x| x.as_str())
                                .unwrap_or("")
                                .trim();
                            if raw_bv.is_empty() {
                                continue;
                            }
                            let ep_bv = canonical_bvid(raw_bv);
                            let page_obj = ep.get("page").unwrap_or(&Value::Null);
                            let ep_page = parse_u64_field(page_obj.get("page")).max(1) as u32;
                            if !seen.insert((ep_bv.clone(), ep_page)) {
                                continue;
                            }
                            let arc = ep.get("arc").unwrap_or(&Value::Null);
                            let ep_title = ep
                                .get("title")
                                .and_then(|x| x.as_str())
                                .map(|s| s.trim())
                                .filter(|s| !s.is_empty())
                                .or_else(|| {
                                    arc.get("title")
                                        .and_then(|x| x.as_str())
                                        .map(|s| s.trim())
                                        .filter(|s| !s.is_empty())
                                })
                                .map(|s| s.to_string())
                                .unwrap_or_else(|| ep_bv.clone());
                            let ep_dur = parse_u64_field(arc.get("duration"))
                                .max(parse_u64_field(page_obj.get("duration")));
                            list.push(Episode {
                                index: (list.len() + 1) as u32,
                                video_id: ep_bv,
                                page: ep_page,
                                title: ep_title,
                                duration: ep_dur,
                            });
                        }
                    }
                }
            }
            if list.len() >= 2 {
                episodes = list;
                collection_kind = "season".to_string();
                collection_key = if season_id > 0 {
                    format!("season:{}", season_id)
                } else {
                    cid.to_string()
                };
                collection_title = season_title;
            }
        }
    }

    VideoDetail {
        video_id: cid.to_string(),
        chapters: Vec::new(),
        channel_id: if channel_id > 0 {
            Some(channel_id.to_string())
        } else {
            None
        },
        duration,
        title,
        channel,
        thumb,
        episodes,
        collection_kind,
        collection_key,
        collection_title,
    }
}

pub fn collect_cids_from_view(cid_bvid: &str, data: &Value) -> Vec<((String, u32), u64)> {
    let mut out = Vec::new();
    let canon = canonical_bvid(cid_bvid);
    if let Some(pages) = data.get("pages").and_then(|x| x.as_array()) {
        for (i, p) in pages.iter().enumerate() {
            let cid = parse_u64_field(p.get("cid"));
            if cid > 0 {
                let page_num = parse_u64_field(p.get("page")).max((i + 1) as u64) as u32;
                out.push(((canon.clone(), page_num), cid));
            }
        }
    }
    let root_cid = parse_u64_field(data.get("cid"));
    if root_cid > 0 && !out.iter().any(|((bv, pg), _)| bv == &canon && *pg == 1) {
        out.push(((canon.clone(), 1), root_cid));
    }
    if let Some(sections) = data
        .get("ugc_season")
        .and_then(|s| s.get("sections"))
        .and_then(|x| x.as_array())
    {
        for sec in sections {
            if let Some(eps) = sec.get("episodes").and_then(|x| x.as_array()) {
                for ep in eps {
                    let raw_bv = ep.get("bvid").and_then(|x| x.as_str()).unwrap_or("").trim();
                    let ep_cid = parse_u64_field(ep.get("cid"));
                    if !raw_bv.is_empty() && ep_cid > 0 {
                        let ep_bv = canonical_bvid(raw_bv);
                        let ep_page = ep
                            .get("page")
                            .and_then(|p| Some(parse_u64_field(p.get("page"))))
                            .unwrap_or(1)
                            .max(1) as u32;
                        out.push(((ep_bv, ep_page), ep_cid));
                    }
                }
            }
        }
    }
    out
}

async fn cache_cids(session: &AsyncMutex<BiliSession>, entries: Vec<((String, u32), u64)>) {
    if entries.is_empty() {
        return;
    }
    let mut guard = session.lock().await;
    if guard.cid_cache.len() + entries.len() > 500 {
        guard.cid_cache.clear();
    }
    for (k, v) in entries {
        guard.cid_cache.insert(k, v);
    }
}

pub fn select_best_audio_stream(data: &Value) -> Option<(Vec<String>, String, u64)> {
    let dash = data.get("dash")?;
    let audios = dash.get("audio")?.as_array()?;
    let mut candidates: Vec<&Value> = audios
        .iter()
        .filter(|a| {
            let u = a
                .get("baseUrl")
                .or_else(|| a.get("base_url"))
                .and_then(|x| x.as_str())
                .unwrap_or("")
                .trim();
            !u.is_empty()
        })
        .collect();
    if candidates.is_empty() {
        return None;
    }

    let is_standard_aac = |a: &&Value| -> bool {
        let id = parse_u64_field(a.get("id"));
        if id == 30250 || id == 30251 {
            return false;
        }
        let codecs = a
            .get("codecs")
            .and_then(|x| x.as_str())
            .unwrap_or("")
            .to_lowercase();
        let mime = a
            .get("mimeType")
            .or_else(|| a.get("mime_type"))
            .and_then(|x| x.as_str())
            .unwrap_or("")
            .to_lowercase();
        codecs.starts_with("mp4a") || mime.contains("mp4")
    };

    let mut aac_list: Vec<&Value> = candidates.iter().copied().filter(is_standard_aac).collect();
    let pool = if !aac_list.is_empty() {
        aac_list.sort_by_key(|a| std::cmp::Reverse(parse_u64_field(a.get("bandwidth"))));
        aac_list
    } else {
        candidates.sort_by_key(|a| std::cmp::Reverse(parse_u64_field(a.get("bandwidth"))));
        candidates
    };

    let best = pool[0];
    let mut urls = Vec::new();
    let mut seen = HashSet::new();
    if let Some(u) = best
        .get("baseUrl")
        .or_else(|| best.get("base_url"))
        .and_then(|x| x.as_str())
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
    {
        if seen.insert(u.to_string()) {
            urls.push(u.to_string());
        }
    }
    if let Some(backups) = best
        .get("backupUrl")
        .or_else(|| best.get("backup_url"))
        .and_then(|x| x.as_array())
    {
        for b in backups {
            if let Some(u) = b.as_str().map(|s| s.trim()).filter(|s| !s.is_empty()) {
                if seen.insert(u.to_string()) {
                    urls.push(u.to_string());
                }
            }
        }
    }
    if urls.is_empty() {
        return None;
    }

    let raw_mime = best
        .get("mimeType")
        .or_else(|| best.get("mime_type"))
        .and_then(|x| x.as_str())
        .unwrap_or("audio/mp4")
        .trim();
    let mime_type = if raw_mime.is_empty() || raw_mime == "application/octet-stream" {
        "audio/mp4".to_string()
    } else {
        raw_mime.to_string()
    };

    let dur_from_dash = parse_u64_field(dash.get("duration"));
    let duration = if dur_from_dash > 0 {
        dur_from_dash
    } else {
        parse_u64_field(data.get("timelength")) / 1000
    };

    Some((urls, mime_type, duration))
}

async fn fetch_view_json_with_cookie(
    cid: &str,
    cookie_header: &str,
    fallback_proxy: Option<&str>,
) -> Result<Value, String> {
    let url = format!(
        "https://api.bilibili.com/x/web-interface/view?bvid={}",
        urlencoding::encode(cid)
    );
    let resp = bili_get(&url, cookie_header, fallback_proxy).await?;
    let status = resp.status();
    if status.as_u16() == 412 {
        return Err("B站风控 HTTP 412".to_string());
    }
    if !status.is_success() {
        return Err(format!("获取 B站视频详情失败：HTTP {}", status.as_u16()));
    }
    let text = resp
        .text()
        .await
        .map_err(|e| format!("读取 B站视频详情失败: {}", e))?;
    let json: Value =
        serde_json::from_str(&text).map_err(|e| format!("解析 B站视频详情失败: {}", e))?;
    let code = json.get("code").and_then(|x| x.as_i64()).unwrap_or(-1);
    if code == -352 || code == -412 {
        return Err(format!("B站风控 code {}", code));
    }
    if code != 0 {
        let msg = json.get("message").and_then(|x| x.as_str()).unwrap_or("未知错误");
        return Err(format!("获取 B站视频详情失败（code {}）：{}", code, msg));
    }
    Ok(json.get("data").cloned().unwrap_or(Value::Null))
}

pub async fn get_video_detail_with_cookie(
    bvid: &str,
    cookie_header: &str,
    fallback_proxy: Option<&str>,
) -> Result<VideoDetail, String> {
    let cid = canonical_bvid(bvid);
    let data = fetch_view_json_with_cookie(&cid, cookie_header, fallback_proxy).await?;
    Ok(parse_video_detail_json(&cid, &data))
}

async fn fetch_view_json_cached(
    session: &AsyncMutex<BiliSession>,
    canon: &str,
    cookie_header: &str,
    fallback_proxy: Option<&str>,
) -> Result<Value, String> {
    let now = unix_now_secs();
    let lock = {
        let mut guard = session.lock().await;
        if let Some((ts, val)) = guard.view_cache.get(canon) {
            if now.saturating_sub(*ts) < BILI_VIEW_CACHE_SECS {
                return Ok(val.clone());
            }
        }
        if guard.view_locks.len() >= 128 {
            guard.view_locks.retain(|_, l| Arc::strong_count(l) > 1);
        }
        guard
            .view_locks
            .entry(canon.to_string())
            .or_insert_with(|| Arc::new(AsyncMutex::new(())))
            .clone()
    };

    let _vid_guard = lock.lock().await;
    let now_after = unix_now_secs();
    {
        let guard = session.lock().await;
        if let Some((ts, val)) = guard.view_cache.get(canon) {
            if now_after.saturating_sub(*ts) < BILI_VIEW_CACHE_SECS {
                return Ok(val.clone());
            }
        }
    }

    let data = fetch_view_json_with_cookie(canon, cookie_header, fallback_proxy).await?;
    let cids = collect_cids_from_view(canon, &data);
    {
        let mut guard = session.lock().await;
        if guard.view_cache.len() >= 64 {
            let cutoff = unix_now_secs().saturating_sub(BILI_VIEW_CACHE_SECS);
            guard.view_cache.retain(|_, (ts, _)| *ts >= cutoff);
            if guard.view_cache.len() >= 64 {
                guard.view_cache.clear();
            }
        }
        guard
            .view_cache
            .insert(canon.to_string(), (unix_now_secs(), data.clone()));
        if !cids.is_empty() {
            if guard.cid_cache.len() + cids.len() > 500 {
                guard.cid_cache.clear();
            }
            for (k, v) in cids {
                guard.cid_cache.insert(k, v);
            }
        }
    }
    Ok(data)
}

pub async fn get_video_detail(
    session: &AsyncMutex<BiliSession>,
    bvid: &str,
    fallback_proxy: Option<&str>,
) -> Result<VideoDetail, String> {
    let canon = canonical_bvid(bvid);
    let mut cookie = get_cookie_header(session, fallback_proxy).await;
    let mut last_err = String::new();
    for attempt in 0..2 {
        match fetch_view_json_cached(session, &canon, &cookie, fallback_proxy).await {
            Ok(data) => {
                return Ok(parse_video_detail_json(&canon, &data));
            }
            Err(err) => {
                last_err = err;
                if attempt == 0 {
                    crate::diag::log(
                        "bili_detail",
                        &format!("view retry vid={} err={}", canon, last_err),
                    );
                    if should_refresh_cookie_on_detail_error(&last_err, cookie.is_empty()) {
                        if let Ok((new_cookie, _, _)) =
                            force_refresh_session(session, fallback_proxy).await
                        {
                            cookie = new_cookie;
                        }
                    }
                    continue;
                }
                crate::diag::log(
                    "bili_detail",
                    &format!("view failed vid={} err={}", canon, last_err),
                );
                return Err(last_err);
            }
        }
    }
    Err(if last_err.is_empty() {
        "获取 B站视频详情失败，请稍后重试".to_string()
    } else {
        last_err
    })
}

pub async fn resolve_audio_stream(
    session: &AsyncMutex<BiliSession>,
    bvid: &str,
    page: u32,
    fallback_proxy: Option<&str>,
) -> Result<(Vec<String>, String, u64, u64), String> {
    let canon = canonical_bvid(bvid);
    let target_page = page.max(1);
    let (mut cookie, mut img_key, mut sub_key) = ensure_session(session, fallback_proxy).await?;

    let mut cid_opt = {
        let guard = session.lock().await;
        guard.cid_cache.get(&(canon.clone(), target_page)).copied()
    };

    if cid_opt.is_none() {
        for attempt in 0..2 {
            match fetch_view_json_cached(session, &canon, &cookie, fallback_proxy).await {
                Ok(data) => {
                    let cids = collect_cids_from_view(&canon, &data);
                    cid_opt = cids
                        .iter()
                        .find(|((bv, pg), _)| bv == &canon && *pg == target_page)
                        .map(|(_, c)| *c)
                        .or_else(|| {
                            cids.iter()
                                .find(|((bv, pg), _)| bv == &canon && *pg == 1)
                                .map(|(_, c)| *c)
                        });
                    cache_cids(session, cids).await;
                    break;
                }
                Err(err) if attempt == 0 && (err.contains("412") || err.contains("-352")) => {
                    let refreshed = force_refresh_session(session, fallback_proxy).await?;
                    cookie = refreshed.0;
                    img_key = refreshed.1;
                    sub_key = refreshed.2;
                }
                Err(err) => return Err(err),
            }
        }
    }

    let cid = cid_opt.ok_or_else(|| "未能获取 B站视频分P cid".to_string())?;

    for attempt in 0..2 {
        let params = vec![
            ("bvid", canon.clone()),
            ("cid", cid.to_string()),
            ("fnval", "16".to_string()),
            ("fourk", "0".to_string()),
            ("fnver", "0".to_string()),
        ];
        let signed = sign_wbi_query(&params, &img_key, &sub_key);
        let url = format!("https://api.bilibili.com/x/player/wbi/playurl?{}", signed);
        let resp = bili_get(&url, &cookie, fallback_proxy).await?;
        let status = resp.status();
        if status.as_u16() == 412 && attempt == 0 {
            let refreshed = force_refresh_session(session, fallback_proxy).await?;
            cookie = refreshed.0;
            img_key = refreshed.1;
            sub_key = refreshed.2;
            continue;
        }
        if !status.is_success() {
            return Err(format!("获取 B站音频流失败：HTTP {}", status.as_u16()));
        }
        let text = resp
            .text()
            .await
            .map_err(|e| format!("读取 B站音频流响应失败: {}", e))?;
        let json: Value =
            serde_json::from_str(&text).map_err(|e| format!("解析 B站音频流响应失败: {}", e))?;
        let code = json.get("code").and_then(|x| x.as_i64()).unwrap_or(-1);
        if (code == -352 || code == -412) && attempt == 0 {
            let refreshed = force_refresh_session(session, fallback_proxy).await?;
            cookie = refreshed.0;
            img_key = refreshed.1;
            sub_key = refreshed.2;
            continue;
        }
        if code != 0 {
            let msg = json.get("message").and_then(|x| x.as_str()).unwrap_or("未知错误");
            return Err(format!("获取 B站音频流失败（code {}）：{}", code, msg));
        }
        let data = json.get("data").unwrap_or(&Value::Null);
        let (urls, mime_type, duration) = select_best_audio_stream(data)
            .ok_or_else(|| "该 B站视频暂无可用的纯音频流".to_string())?;
        return Ok((urls, mime_type, duration, cid));
    }

    Err("获取 B站音频流风控校验失败，请稍后重试".to_string())
}

pub async fn get_author_videos(
    session: &AsyncMutex<BiliSession>,
    bvid: &str,
    author: &str,
    prefer_hot: bool,
    fallback_proxy: Option<&str>,
) -> Result<Vec<Track>, String> {
    let target_bvid = canonical_bvid(bvid);
    let order = if prefer_hot { "click" } else { "pubdate" };
    let (all, _) = search_videos(session, author, 1, Some(order), fallback_proxy).await?;
    let exact: Vec<Track> = all
        .iter()
        .filter(|x| x.video_id != target_bvid && x.channel == author)
        .cloned()
        .collect();
    if exact.len() >= 3 {
        return Ok(exact);
    }
    let broad: Vec<Track> = all
        .into_iter()
        .filter(|x| x.video_id != target_bvid)
        .collect();
    if broad.is_empty() {
        Err("未能获取该 UP 主的其他视频".to_string())
    } else {
        Ok(broad)
    }
}

fn parse_related_items(data: &Value) -> Vec<Track> {
    let mut items = Vec::new();
    let Some(arr) = data.as_array() else {
        return items;
    };
    for r in arr {
        let bvid = r.get("bvid").and_then(|x| x.as_str()).unwrap_or("").trim();
        if bvid.is_empty() {
            continue;
        }
        let title = strip_html_and_entities(r.get("title").and_then(|x| x.as_str()).unwrap_or(""));
        if title.is_empty() {
            continue;
        }
        let channel = strip_html_and_entities(
            r.get("owner")
                .and_then(|o| o.get("name"))
                .and_then(|x| x.as_str())
                .unwrap_or(""),
        );
        let dur_sec = parse_u64_field(r.get("duration"));
        let duration = if dur_sec > 0 {
            format_seconds(dur_sec)
        } else {
            String::new()
        };
        let vc = parse_u64_field(r.get("stat").and_then(|s| s.get("view")));
        let pub_text = relative_age_cn(parse_u64_field(r.get("pubdate")));
        let thumb = normalize_pic(r.get("pic").and_then(|x| x.as_str()).unwrap_or(""));
        items.push(Track {
            video_id: canonical_bvid(bvid),
            title,
            channel,
            duration,
            vc,
            pub_text,
            source: "bilibili".to_string(),
            thumb,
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

pub async fn get_related_videos(
    bvid: &str,
    cookie_header: &str,
    fallback_proxy: Option<&str>,
) -> Result<Vec<Track>, String> {
    let bid = canonical_bvid(bvid);
    let url = format!(
        "https://api.bilibili.com/x/web-interface/archive/related?bvid={}",
        urlencoding::encode(&bid)
    );
    let resp = bili_get(&url, cookie_header, fallback_proxy).await?;
    let json: Value = resp
        .json()
        .await
        .map_err(|e| format!("解析 B站相似推荐失败: {}", e))?;
    let code = json.get("code").and_then(|x| x.as_i64()).unwrap_or(-1);
    if code != 0 {
        let msg = json
            .get("message")
            .and_then(|x| x.as_str())
            .unwrap_or("未知错误");
        return Err(format!("获取 B站相似推荐失败（code {}）：{}", code, msg));
    }
    Ok(parse_related_items(json.get("data").unwrap_or(&Value::Null)))
}

pub async fn get_video_tags(
    bvid: &str,
    cookie_header: &str,
    fallback_proxy: Option<&str>,
) -> Vec<String> {
    let bid = canonical_bvid(bvid);
    let url = format!(
        "https://api.bilibili.com/x/web-interface/view/detail/tag?bvid={}",
        urlencoding::encode(&bid)
    );
    let Ok(resp) = bili_get(&url, cookie_header, fallback_proxy).await else {
        return Vec::new();
    };
    let Ok(json) = resp.json::<Value>().await else {
        return Vec::new();
    };
    if json.get("code").and_then(|x| x.as_i64()).unwrap_or(-1) != 0 {
        return Vec::new();
    }
    let mut out = Vec::new();
    let mut seen = HashSet::new();
    if let Some(arr) = json.get("data").and_then(|x| x.as_array()) {
        for item in arr {
            let name = item
                .get("tag_name")
                .and_then(|x| x.as_str())
                .unwrap_or("")
                .trim();
            if name.is_empty() {
                continue;
            }
            if seen.insert(name.to_ascii_lowercase()) {
                out.push(name.to_string());
                if out.len() >= 12 {
                    break;
                }
            }
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn md5_vectors_match_rfc1321() {
        assert_eq!(md5_hex(b""), "d41d8cd98f00b204e9800998ecf8427e");
        assert_eq!(md5_hex(b"abc"), "900150983cd24fb0d6963f7d28e17f72");
        assert_eq!(
            md5_hex(b"The quick brown fox jumps over the lazy dog"),
            "9e107d9d372bb6826bd81d3542a419d6"
        );
    }

    #[test]
    fn strip_html_cleans_highlight_and_entities() {
        assert_eq!(
            strip_html_and_entities("【无损】<em class=\"keyword\">周杰伦</em> &amp; 精选"),
            "【无损】周杰伦 & 精选"
        );
    }

    #[test]
    fn duration_normalization_handles_bili_formats() {
        assert_eq!(normalize_bili_duration("419:2"), "6:59:02");
        assert_eq!(normalize_bili_duration("3:5"), "3:05");
        assert_eq!(normalize_bili_duration("1:02:03"), "1:02:03");
        assert!(is_bvid("BV1q4FTeBEMj"));
        assert!(!is_bvid("dQw4w9WgXcQ"));
    }

    #[test]
    fn parse_video_detail_handles_multi_part_pages() {
        let data = serde_json::json!({
            "title": "100首中文流行歌曲",
            "duration": 27449,
            "pic": "http://i0.hdslb.com/bfs/archive/test.png",
            "owner": { "mid": 12345, "name": "老周音乐盘点" },
            "pages": [
                { "page": 1, "cid": 1162007308, "part": "夜曲", "duration": 228 },
                { "page": 2, "cid": 1162007431, "part": "孤勇者", "duration": 257 },
                { "page": 3, "cid": 1162007258, "part": "", "duration": 265 }
            ]
        });
        let detail = parse_video_detail_json("BV17o4y1K7m1", &data);
        assert_eq!(detail.collection_kind, "part");
        assert_eq!(detail.collection_key, "BV17o4y1K7m1");
        assert_eq!(detail.collection_title.as_deref(), Some("分P选集"));
        assert_eq!(detail.episodes.len(), 3);
        assert_eq!(detail.episodes[0].page, 1);
        assert_eq!(detail.episodes[0].title, "夜曲");
        assert_eq!(detail.episodes[1].duration, 257);
        assert_eq!(detail.episodes[2].title, "P3");
    }

    #[test]
    fn parse_video_detail_handles_ugc_season() {
        let data = serde_json::json!({
            "title": "工作BGM第一期",
            "duration": 11307,
            "pic": "//i1.hdslb.com/bfs/archive/cover.jpg",
            "owner": { "mid": 888, "name": "Silent" },
            "pages": [{ "page": 1, "part": "单P", "duration": 11307 }],
            "ugc_season": {
                "id": 2410056,
                "title": "Silent Workspace",
                "sections": [
                    {
                        "title": "正片",
                        "episodes": [
                            {
                                "bvid": "BV1zvw4zcEGd",
                                "title": "深度工作音乐",
                                "page": { "page": 1, "duration": 11307 },
                                "arc": { "title": "深度工作音乐", "duration": 11307 }
                            },
                            {
                                "bvid": "bv1VMwbztE2e",
                                "title": "",
                                "page": { "page": 1 },
                                "arc": { "title": "心如止水", "duration": 12730 }
                            },
                            {
                                "bvid": "BV1zvw4zcEGd",
                                "title": "重复项应去重",
                                "page": { "page": 1 },
                                "arc": { "duration": 100 }
                            }
                        ]
                    }
                ]
            }
        });
        let detail = parse_video_detail_json("BV1zvw4zcEGd", &data);
        assert_eq!(detail.collection_kind, "season");
        assert_eq!(detail.collection_key, "season:2410056");
        assert_eq!(detail.collection_title.as_deref(), Some("Silent Workspace"));
        assert_eq!(detail.episodes.len(), 2);
        assert_eq!(detail.episodes[1].video_id, "BV1VMwbztE2e");
        assert_eq!(detail.episodes[1].title, "心如止水");
        assert_eq!(detail.episodes[1].duration, 12730);
    }

    #[test]
    fn select_best_audio_stream_prefers_highest_aac() {
        let data = serde_json::json!({
            "timelength": 323964,
            "dash": {
                "duration": 324,
                "audio": [
                    {
                        "id": 30216,
                        "bandwidth": 48275,
                        "mimeType": "audio/mp4",
                        "codecs": "mp4a.40.5",
                        "baseUrl": "https://cdn.example/low.m4s",
                        "backupUrl": []
                    },
                    {
                        "id": 30251,
                        "bandwidth": 999999,
                        "mimeType": "audio/flac",
                        "codecs": "fLaC",
                        "baseUrl": "https://cdn.example/flac.m4s",
                        "backupUrl": []
                    },
                    {
                        "id": 30280,
                        "bandwidth": 130663,
                        "mimeType": "audio/mp4",
                        "codecs": "mp4a.40.2",
                        "baseUrl": "https://cdn.example/best.m4s",
                        "backupUrl": ["https://cdn2.example/best.m4s", "https://cdn.example/best.m4s"]
                    }
                ]
            }
        });
        let (urls, mime, dur) = select_best_audio_stream(&data).expect("should select aac");
        assert_eq!(urls, vec!["https://cdn.example/best.m4s", "https://cdn2.example/best.m4s"]);
        assert_eq!(mime, "audio/mp4");
        assert_eq!(dur, 324);
    }

    #[test]
    fn collect_cids_from_view_extracts_pages_and_season() {
        let data = serde_json::json!({
            "cid": 111,
            "pages": [
                { "page": 1, "cid": 111 },
                { "page": 2, "cid": 222 }
            ],
            "ugc_season": {
                "sections": [
                    {
                        "episodes": [
                            { "bvid": "bv1VMwbztE2e", "cid": 333, "page": { "page": 1 } }
                        ]
                    }
                ]
            }
        });
        let cids = collect_cids_from_view("BV1fDqiYNEuf", &data);
        assert!(cids.contains(&(("BV1fDqiYNEuf".to_string(), 1), 111)));
        assert!(cids.contains(&(("BV1fDqiYNEuf".to_string(), 2), 222)));
        assert!(cids.contains(&(("BV1VMwbztE2e".to_string(), 1), 333)));
    }

    #[test]
    fn bili_route_preference_respects_window_and_proxy_presence() {
        assert!(!should_prefer_proxy(0, 100, true));
        assert!(!should_prefer_proxy(100, 100, true));
        assert!(!should_prefer_proxy(200, 100, false));
        assert!(should_prefer_proxy(200, 100, true));
    }

    #[test]
    fn parse_related_items_extracts_track_fields() {
        let data = serde_json::json!([
            {
                "bvid": "bv15dp46FEmJ",
                "title": "木吉他纯音乐 + 海浪声",
                "owner": { "name": "治愈电台" },
                "duration": 1814,
                "stat": { "view": 45600 },
                "pubdate": 1700000000,
                "pic": "//i0.hdslb.com/bfs/archive/test.jpg"
            }
        ]);
        let items = parse_related_items(&data);
        assert_eq!(items.len(), 1);
        assert_eq!(items[0].video_id, "BV15dp46FEmJ");
        assert_eq!(items[0].channel, "治愈电台");
        assert_eq!(items[0].duration, "30:14");
        assert_eq!(items[0].vc, 45600);
        assert_eq!(items[0].thumb, "https://i0.hdslb.com/bfs/archive/test.jpg");
        assert_eq!(items[0].source, "bilibili");
    }

    #[test]
    fn detail_error_cookie_refresh_policy() {
        assert!(should_refresh_cookie_on_detail_error("B站风控 HTTP 412", false));
        assert!(should_refresh_cookie_on_detail_error("B站风控 code -352", false));
        assert!(should_refresh_cookie_on_detail_error("timeout", true));
        assert!(!should_refresh_cookie_on_detail_error("timeout", false));
    }
}
