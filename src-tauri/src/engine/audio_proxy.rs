use crate::youtube::client::build_stream_http_client;
use std::collections::HashMap;
use std::io::SeekFrom;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::time::{SystemTime, UNIX_EPOCH};

const AUDIO_PROXY_PREFER_SECS: u64 = 600;
use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncSeekExt, AsyncWriteExt, BufReader};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::RwLock;

#[derive(Debug, Clone)]
pub struct ProxiedAudio {
    pub urls: Vec<String>,
    pub mime_type: String,
    pub fallback_proxy: Option<String>,
    pub created_at: u64,
}

#[derive(Debug, Clone)]
pub struct LocalAudioEntry {
    pub path: PathBuf,
    pub mime_type: String,
    pub created_at: u64,
}

#[derive(Debug, Clone)]
#[allow(dead_code)]
pub struct PodcastAudioEntry {
    pub url: String,
    pub mime_type: String,
    pub fallback_proxy: Option<String>,
    pub created_at: u64,
}

#[derive(Clone)]
pub struct AudioProxyRegistry {
    inner: Arc<RwLock<HashMap<String, ProxiedAudio>>>,
    local_inner: Arc<RwLock<HashMap<String, LocalAudioEntry>>>,
    podcast_inner: Arc<RwLock<HashMap<String, PodcastAudioEntry>>>,
    direct_client: Arc<reqwest::Client>,
    proxy_clients: Arc<RwLock<HashMap<String, reqwest::Client>>>,
    prefer_proxy_until: Arc<AtomicU64>,
}

fn unix_now_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

fn unix_now_nanos() -> u128 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0)
}

fn prune_map<T>(map: &mut HashMap<String, T>, created_at_fn: impl Fn(&T) -> u64) {
    let cutoff = unix_now_secs().saturating_sub(3 * 3600);
    map.retain(|_, v| created_at_fn(v) >= cutoff);
    if map.len() >= 64 {
        let mut items: Vec<(String, u64)> = map
            .iter()
            .map(|(k, v)| (k.clone(), created_at_fn(v)))
            .collect();
        items.sort_by_key(|(_, ts)| *ts);
        let remove_count = map.len().saturating_sub(63);
        for (k, _) in items.into_iter().take(remove_count) {
            map.remove(&k);
        }
    }
}

pub fn parse_byte_range(header: &str, file_len: u64) -> Result<(u64, u64), ()> {
    if file_len == 0 {
        return Err(());
    }
    let s = header.trim();
    let spec = s
        .strip_prefix("bytes=")
        .or_else(|| s.strip_prefix("BYTES="))
        .ok_or(())?
        .split(',')
        .next()
        .ok_or(())?
        .trim();
    let (start_s, end_s) = spec.split_once('-').ok_or(())?;
    let start_s = start_s.trim();
    let end_s = end_s.trim();

    if start_s.is_empty() {
        let suffix = end_s.parse::<u64>().map_err(|_| ())?;
        if suffix == 0 {
            return Err(());
        }
        let start = file_len.saturating_sub(suffix);
        return Ok((start, file_len - 1));
    }

    let start = start_s.parse::<u64>().map_err(|_| ())?;
    if start >= file_len {
        return Err(());
    }
    let end = if end_s.is_empty() {
        file_len - 1
    } else {
        let parsed_end = end_s.parse::<u64>().map_err(|_| ())?;
        if parsed_end < start {
            return Err(());
        }
        parsed_end.min(file_len - 1)
    };
    Ok((start, end))
}

impl AudioProxyRegistry {
    pub fn new() -> Self {
        let client = build_stream_http_client(None).unwrap_or_else(|_| reqwest::Client::new());
        Self {
            inner: Arc::new(RwLock::new(HashMap::new())),
            local_inner: Arc::new(RwLock::new(HashMap::new())),
            podcast_inner: Arc::new(RwLock::new(HashMap::new())),
            direct_client: Arc::new(client),
            proxy_clients: Arc::new(RwLock::new(HashMap::new())),
            prefer_proxy_until: Arc::new(AtomicU64::new(0)),
        }
    }

    pub async fn get_proxy_client(&self, proxy_url: &str) -> Option<reqwest::Client> {
        {
            if let Some(c) = self.proxy_clients.read().await.get(proxy_url) {
                return Some(c.clone());
            }
        }
        let built = build_stream_http_client(Some(proxy_url)).ok()?;
        let mut map = self.proxy_clients.write().await;
        if map.len() >= 8 {
            map.clear();
        }
        map.insert(proxy_url.to_string(), built.clone());
        Some(built)
    }

    pub fn should_prefer_proxy(&self) -> bool {
        self.prefer_proxy_until.load(Ordering::Relaxed) > unix_now_secs()
    }

    pub fn mark_prefer_proxy(&self) {
        self.prefer_proxy_until
            .store(unix_now_secs() + AUDIO_PROXY_PREFER_SECS, Ordering::Relaxed);
    }

    pub fn clear_prefer_proxy(&self) {
        self.prefer_proxy_until.store(0, Ordering::Relaxed);
    }

    pub async fn register(&self, entry: ProxiedAudio) -> String {
        let token = format!("b_{:x}", unix_now_nanos());
        let mut map = self.inner.write().await;
        prune_map(&mut map, |v| v.created_at);
        map.insert(token.clone(), entry);
        token
    }

    pub async fn get(&self, token: &str) -> Option<ProxiedAudio> {
        self.inner.read().await.get(token).cloned()
    }

    pub async fn register_local(&self, path: PathBuf, mime_type: String) -> String {
        let token = format!("l_{:x}", unix_now_nanos());
        let mut map = self.local_inner.write().await;
        prune_map(&mut map, |v| v.created_at);
        map.insert(
            token.clone(),
            LocalAudioEntry {
                path,
                mime_type,
                created_at: unix_now_secs(),
            },
        );
        token
    }

    pub async fn get_local(&self, token: &str) -> Option<LocalAudioEntry> {
        self.local_inner.read().await.get(token).cloned()
    }

    #[allow(dead_code)]
    pub async fn register_podcast(&self, entry: PodcastAudioEntry) -> String {
        let token = format!("p_{:x}", unix_now_nanos());
        let mut map = self.podcast_inner.write().await;
        prune_map(&mut map, |v| v.created_at);
        map.insert(token.clone(), entry);
        token
    }

    pub async fn get_podcast(&self, token: &str) -> Option<PodcastAudioEntry> {
        self.podcast_inner.read().await.get(token).cloned()
    }

    pub fn direct_client(&self) -> &reqwest::Client {
        &self.direct_client
    }
}

pub async fn start_audio_proxy(registry: AudioProxyRegistry) -> Result<u16, String> {
    let listener = TcpListener::bind("127.0.0.1:0")
        .await
        .map_err(|e| format!("绑定本地音频代理端口失败: {}", e))?;
    let port = listener
        .local_addr()
        .map_err(|e| format!("获取本地音频代理端口失败: {}", e))?
        .port();

    tokio::spawn(async move {
        loop {
            let Ok((socket, _)) = listener.accept().await else {
                continue;
            };
            let reg = registry.clone();
            tokio::spawn(async move {
                let _ = handle_connection(socket, reg).await;
            });
        }
    });

    Ok(port)
}

async fn send_upstream_once(
    client: &reqwest::Client,
    url: &str,
    is_head: bool,
    range_header: Option<&str>,
    bili_referer: bool,
) -> Result<reqwest::Response, reqwest::Error> {
    let mut req = if is_head {
        client.head(url)
    } else {
        client.get(url)
    };
    if bili_referer {
        req = req
            .header("Referer", "https://www.bilibili.com/")
            .header("Origin", "https://www.bilibili.com");
    }
    req = req.header("Accept", "*/*");
    if let Some(rg) = range_header {
        req = req.header("Range", rg);
    }
    req.send().await
}

async fn write_not_found(writer: &mut tokio::net::tcp::OwnedWriteHalf, msg: &[u8]) -> Result<(), std::io::Error> {
    let header = format!(
        "HTTP/1.1 404 Not Found\r\nAccess-Control-Allow-Origin: *\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
        msg.len()
    );
    writer.write_all(header.as_bytes()).await?;
    writer.write_all(msg).await
}

async fn serve_local_file(
    writer: &mut tokio::net::tcp::OwnedWriteHalf,
    entry: LocalAudioEntry,
    is_head: bool,
    range_header: Option<&str>,
) -> Result<(), std::io::Error> {
    let mut file = match tokio::fs::File::open(&entry.path).await {
        Ok(f) => f,
        Err(_) => return write_not_found(writer, b"local file not found").await,
    };
    let meta = match file.metadata().await {
        Ok(m) if m.is_file() => m,
        _ => return write_not_found(writer, b"local file unavailable").await,
    };
    let file_len = meta.len();
    let mime = if entry.mime_type.trim().is_empty() {
        "application/octet-stream"
    } else {
        entry.mime_type.as_str()
    };

    let (status_line, start, end) = if let Some(rg) = range_header {
        match parse_byte_range(rg, file_len) {
            Ok((s, e)) => ("206 Partial Content", s, e),
            Err(()) => {
                let resp = format!(
                    "HTTP/1.1 416 Range Not Satisfiable\r\n\
                     Access-Control-Allow-Origin: *\r\n\
                     Content-Range: bytes */{}\r\n\
                     Content-Length: 0\r\n\
                     Connection: close\r\n\r\n",
                    file_len
                );
                writer.write_all(resp.as_bytes()).await?;
                return Ok(());
            }
        }
    } else {
        ("200 OK", 0, file_len.saturating_sub(1))
    };

    let content_len = if file_len == 0 {
        0
    } else {
        end.saturating_sub(start).saturating_add(1)
    };

    let mut headers = format!("HTTP/1.1 {}\r\n", status_line);
    headers.push_str("Access-Control-Allow-Origin: *\r\n");
    headers.push_str("Access-Control-Expose-Headers: Content-Length, Content-Range, Accept-Ranges\r\n");
    headers.push_str("Accept-Ranges: bytes\r\n");
    headers.push_str(&format!("Content-Type: {}\r\n", mime));
    headers.push_str(&format!("Content-Length: {}\r\n", content_len));
    if status_line.starts_with("206") {
        headers.push_str(&format!("Content-Range: bytes {}-{}/{}\r\n", start, end, file_len));
    }
    headers.push_str("Connection: close\r\n\r\n");
    writer.write_all(headers.as_bytes()).await?;

    if is_head || content_len == 0 {
        return Ok(());
    }

    if start > 0 {
        file.seek(SeekFrom::Start(start)).await?;
    }
    let mut remaining = content_len;
    let mut buf = [0u8; 64 * 1024];
    while remaining > 0 {
        let to_read = (remaining as usize).min(buf.len());
        let n = file.read(&mut buf[..to_read]).await?;
        if n == 0 {
            break;
        }
        if writer.write_all(&buf[..n]).await.is_err() {
            break;
        }
        remaining -= n as u64;
    }
    // file 在函数返回时 drop，立即释放 Windows 文件句柄
    Ok(())
}

async fn pipe_upstream(
    writer: &mut tokio::net::tcp::OwnedWriteHalf,
    mut upstream: reqwest::Response,
    fallback_mime: &str,
    is_head: bool,
) -> Result<(), std::io::Error> {
    let status = upstream.status();
    let cl_opt = upstream
        .headers()
        .get("content-length")
        .and_then(|v| v.to_str().ok())
        .map(|s| s.to_string());
    let cr_opt = upstream
        .headers()
        .get("content-range")
        .and_then(|v| v.to_str().ok())
        .map(|s| s.to_string());
    let ct_opt = upstream
        .headers()
        .get("content-type")
        .and_then(|v| v.to_str().ok())
        .map(|s| s.to_string());

    let ct_base = ct_opt
        .as_deref()
        .map(|s| s.split(';').next().unwrap_or("").trim().to_ascii_lowercase())
        .unwrap_or_default();
    let upstream_is_media = ct_base.starts_with("audio/")
        || ct_base.starts_with("video/")
        || ct_base == "application/ogg";
    let mime = if upstream_is_media {
        ct_opt.as_deref().unwrap_or("audio/mpeg")
    } else if !fallback_mime.trim().is_empty() {
        fallback_mime
    } else {
        ct_opt.as_deref().unwrap_or("audio/mpeg")
    };

    let mut resp_headers = format!(
        "HTTP/1.1 {} {}\r\n",
        status.as_u16(),
        status.canonical_reason().unwrap_or("OK")
    );
    resp_headers.push_str("Access-Control-Allow-Origin: *\r\n");
    resp_headers.push_str("Access-Control-Expose-Headers: Content-Length, Content-Range, Accept-Ranges\r\n");
    resp_headers.push_str("Accept-Ranges: bytes\r\n");
    resp_headers.push_str(&format!("Content-Type: {}\r\n", mime));
    if let Some(cl) = cl_opt {
        resp_headers.push_str(&format!("Content-Length: {}\r\n", cl));
    }
    if let Some(cr) = cr_opt {
        resp_headers.push_str(&format!("Content-Range: {}\r\n", cr));
    }
    resp_headers.push_str("Connection: close\r\n\r\n");

    writer.write_all(resp_headers.as_bytes()).await?;
    if is_head {
        return Ok(());
    }

    while let Ok(Some(bytes)) = upstream.chunk().await {
        if writer.write_all(&bytes).await.is_err() {
            break;
        }
    }
    Ok(())
}

async fn handle_connection(
    stream: TcpStream,
    registry: AudioProxyRegistry,
) -> Result<(), std::io::Error> {
    let (reader, mut writer) = stream.into_split();
    let mut buf_reader = BufReader::new(reader);

    let mut request_line = String::new();
    if buf_reader.read_line(&mut request_line).await? == 0 {
        return Ok(());
    }
    let parts: Vec<&str> = request_line.split_whitespace().collect();
    if parts.len() < 2 {
        return Ok(());
    }
    let method = parts[0];
    let raw_path = parts[1];

    let mut range_header: Option<String> = None;
    loop {
        let mut line = String::new();
        let n = buf_reader.read_line(&mut line).await?;
        if n == 0 || line == "\r\n" || line == "\n" {
            break;
        }
        if let Some((k, v)) = line.split_once(':') {
            if k.trim().eq_ignore_ascii_case("range") {
                range_header = Some(v.trim().to_string());
            }
        }
    }

    if method.eq_ignore_ascii_case("OPTIONS") {
        let resp = "HTTP/1.1 204 No Content\r\n\
            Access-Control-Allow-Origin: *\r\n\
            Access-Control-Allow-Methods: GET, HEAD, OPTIONS\r\n\
            Access-Control-Allow-Headers: Range, Content-Type\r\n\
            Connection: close\r\n\r\n";
        writer.write_all(resp.as_bytes()).await?;
        return Ok(());
    }

    let (path, query) = raw_path.split_once('?').unwrap_or((raw_path, ""));
    let token = query
        .split('&')
        .find_map(|kv| kv.strip_prefix("token="))
        .unwrap_or("");
    let is_head = method.eq_ignore_ascii_case("HEAD");

    match path {
        "/local" => {
            let Some(entry) = registry.get_local(token).await else {
                return write_not_found(&mut writer, b"local token not found or expired").await;
            };
            serve_local_file(&mut writer, entry, is_head, range_header.as_deref()).await
        }
        "/podcast" => {
            let Some(entry) = registry.get_podcast(token).await else {
                return write_not_found(&mut writer, b"podcast token not found or expired").await;
            };
            let mut chosen: Option<reqwest::Response> = None;
            match send_upstream_once(
                registry.direct_client(),
                &entry.url,
                is_head,
                range_header.as_deref(),
                false,
            )
            .await
            {
                Ok(resp) if resp.status().is_success() => {
                    chosen = Some(resp);
                }
                Ok(resp) => {
                    crate::diag::log(
                        "audio_proxy",
                        &format!(
                            "podcast direct non-2xx status={} url={}",
                            resp.status().as_u16(),
                            entry.url
                        ),
                    );
                }
                Err(e) => {
                    crate::diag::log(
                        "audio_proxy",
                        &format!("podcast direct error={} url={}", e, entry.url),
                    );
                }
            }
            if chosen.is_none() {
                if let Some(ref p) = entry.fallback_proxy {
                    if let Some(pc) = registry.get_proxy_client(p).await {
                        match send_upstream_once(
                            &pc,
                            &entry.url,
                            is_head,
                            range_header.as_deref(),
                            false,
                        )
                        .await
                        {
                            Ok(resp) if resp.status().is_success() => {
                                chosen = Some(resp);
                            }
                            Ok(resp) => {
                                crate::diag::log(
                                    "audio_proxy",
                                    &format!(
                                        "podcast proxy non-2xx status={} url={}",
                                        resp.status().as_u16(),
                                        entry.url
                                    ),
                                );
                            }
                            Err(e) => {
                                crate::diag::log(
                                    "audio_proxy",
                                    &format!("podcast proxy error={} url={}", e, entry.url),
                                );
                            }
                        }
                    }
                }
            }
            let Some(upstream) = chosen else {
                let header = "HTTP/1.1 502 Bad Gateway\r\nAccess-Control-Allow-Origin: *\r\nContent-Length: 0\r\nConnection: close\r\n\r\n";
                writer.write_all(header.as_bytes()).await?;
                return Ok(());
            };
            let upstream_ct = upstream
                .headers()
                .get("content-type")
                .and_then(|v| v.to_str().ok())
                .map(|s| s.trim().to_ascii_lowercase())
                .unwrap_or_default();
            if upstream_ct.starts_with("image/") || upstream_ct.starts_with("text/html") {
                crate::diag::log(
                    "audio_proxy",
                    &format!(
                        "podcast rejected non-media content-type={} url={}",
                        upstream_ct, entry.url
                    ),
                );
                let header = "HTTP/1.1 415 Unsupported Media Type\r\nAccess-Control-Allow-Origin: *\r\nContent-Length: 0\r\nConnection: close\r\n\r\n";
                writer.write_all(header.as_bytes()).await?;
                return Ok(());
            }
            pipe_upstream(&mut writer, upstream, &entry.mime_type, is_head).await
        }
        "/bili" => {
            let Some(entry) = registry.get(token).await else {
                return write_not_found(&mut writer, b"audio token not found or expired").await;
            };
            let mut chosen: Option<reqwest::Response> = None;
            let mut proxy_client: Option<reqwest::Client> = None;

            if registry.should_prefer_proxy() {
                if let Some(ref p) = entry.fallback_proxy {
                    proxy_client = registry.get_proxy_client(p).await;
                    if let Some(ref pc) = proxy_client {
                        for url in &entry.urls {
                            if let Ok(resp) = send_upstream_once(
                                pc,
                                url,
                                is_head,
                                range_header.as_deref(),
                                true,
                            )
                            .await
                            {
                                if resp.status().is_success() {
                                    chosen = Some(resp);
                                    break;
                                }
                            }
                        }
                    }
                    if chosen.is_none() {
                        registry.clear_prefer_proxy();
                    }
                }
            }

            if chosen.is_none() {
                for url in &entry.urls {
                    let res = send_upstream_once(
                        registry.direct_client(),
                        url,
                        is_head,
                        range_header.as_deref(),
                        true,
                    )
                    .await;
                    match res {
                        Ok(resp) if resp.status().is_success() => {
                            chosen = Some(resp);
                            break;
                        }
                        Ok(resp) => {
                            crate::diag::log(
                                "audio_proxy",
                                &format!(
                                    "upstream non-2xx status={} url_len={}",
                                    resp.status().as_u16(),
                                    url.len()
                                ),
                            );
                        }
                        Err(direct_err) => {
                            if let Some(ref p) = entry.fallback_proxy {
                                if proxy_client.is_none() {
                                    proxy_client = registry.get_proxy_client(p).await;
                                }
                                if let Some(ref pc) = proxy_client {
                                    if let Ok(resp) = send_upstream_once(
                                        pc,
                                        url,
                                        is_head,
                                        range_header.as_deref(),
                                        true,
                                    )
                                    .await
                                    {
                                        if resp.status().is_success() {
                                            registry.mark_prefer_proxy();
                                            chosen = Some(resp);
                                            break;
                                        }
                                    }
                                }
                            }
                            crate::diag::log("audio_proxy", &format!("upstream error: {}", direct_err));
                        }
                    }
                }
            }

            let Some(upstream) = chosen else {
                let header = "HTTP/1.1 502 Bad Gateway\r\nAccess-Control-Allow-Origin: *\r\nContent-Length: 0\r\nConnection: close\r\n\r\n";
                writer.write_all(header.as_bytes()).await?;
                return Ok(());
            };
            let mime = if entry.mime_type.trim().is_empty() {
                "audio/mp4"
            } else {
                entry.mime_type.as_str()
            };
            pipe_upstream(&mut writer, upstream, mime, is_head).await
        }
        _ => {
            let resp = "HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n";
            writer.write_all(resp.as_bytes()).await?;
            Ok(())
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parse_byte_range_cases() {
        assert_eq!(parse_byte_range("bytes=0-99", 1000), Ok((0, 99)));
        assert_eq!(parse_byte_range("bytes=500-", 1000), Ok((500, 999)));
        assert_eq!(parse_byte_range("bytes=0-5000", 1000), Ok((0, 999)));
        assert_eq!(parse_byte_range("bytes=-200", 1000), Ok((800, 999)));
        assert_eq!(parse_byte_range("bytes=-5000", 1000), Ok((0, 999)));
        assert_eq!(parse_byte_range("bytes=1000-", 1000), Err(()));
        assert_eq!(parse_byte_range("bytes=300-200", 1000), Err(()));
        assert_eq!(parse_byte_range("bytes=-0", 1000), Err(()));
        assert_eq!(parse_byte_range("bytes=0-1", 0), Err(()));
    }
}
