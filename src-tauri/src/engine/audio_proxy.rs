use crate::youtube::client::build_stream_http_client;
use std::collections::HashMap;
use std::sync::Arc;
use std::time::{SystemTime, UNIX_EPOCH};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::RwLock;

#[derive(Debug, Clone)]
pub struct ProxiedAudio {
    pub urls: Vec<String>,
    pub mime_type: String,
    pub fallback_proxy: Option<String>,
    pub created_at: u64,
}

#[derive(Clone)]
pub struct AudioProxyRegistry {
    inner: Arc<RwLock<HashMap<String, ProxiedAudio>>>,
    direct_client: Arc<reqwest::Client>,
}

fn unix_now_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

impl AudioProxyRegistry {
    pub fn new() -> Self {
        let client = build_stream_http_client(None)
            .unwrap_or_else(|_| reqwest::Client::new());
        Self {
            inner: Arc::new(RwLock::new(HashMap::new())),
            direct_client: Arc::new(client),
        }
    }

    pub async fn register(&self, entry: ProxiedAudio) -> String {
        let now_ns = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        let token = format!("b_{:x}", now_ns);
        let mut map = self.inner.write().await;
        let cutoff = unix_now_secs().saturating_sub(3 * 3600);
        map.retain(|_, v| v.created_at >= cutoff);
        if map.len() >= 64 {
            let mut items: Vec<(String, u64)> =
                map.iter().map(|(k, v)| (k.clone(), v.created_at)).collect();
            items.sort_by_key(|(_, ts)| *ts);
            let remove_count = map.len().saturating_sub(63);
            for (k, _) in items.into_iter().take(remove_count) {
                map.remove(&k);
            }
        }
        map.insert(token.clone(), entry);
        token
    }

    pub async fn get(&self, token: &str) -> Option<ProxiedAudio> {
        self.inner.read().await.get(token).cloned()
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
) -> Result<reqwest::Response, reqwest::Error> {
    let mut req = if is_head {
        client.head(url)
    } else {
        client.get(url)
    };
    req = req
        .header("Referer", "https://www.bilibili.com/")
        .header("Origin", "https://www.bilibili.com")
        .header("Accept", "*/*");
    if let Some(rg) = range_header {
        req = req.header("Range", rg);
    }
    req.send().await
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
    if path != "/bili" {
        let resp = "HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n";
        writer.write_all(resp.as_bytes()).await?;
        return Ok(());
    }

    let token = query
        .split('&')
        .find_map(|kv| kv.strip_prefix("token="))
        .unwrap_or("");
    let Some(entry) = registry.get(token).await else {
        let body = b"audio token not found or expired";
        let header = format!(
            "HTTP/1.1 404 Not Found\r\nAccess-Control-Allow-Origin: *\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
            body.len()
        );
        writer.write_all(header.as_bytes()).await?;
        writer.write_all(body).await?;
        return Ok(());
    };

    let is_head = method.eq_ignore_ascii_case("HEAD");
    let mut chosen: Option<reqwest::Response> = None;
    let mut proxy_client: Option<reqwest::Client> = None;

    for url in &entry.urls {
        let res = send_upstream_once(
            registry.direct_client(),
            url,
            is_head,
            range_header.as_deref(),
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
                    &format!("upstream non-2xx status={} url_len={}", resp.status().as_u16(), url.len()),
                );
            }
            Err(direct_err) => {
                if let Some(ref p) = entry.fallback_proxy {
                    if proxy_client.is_none() {
                        proxy_client = build_stream_http_client(Some(p)).ok();
                    }
                    if let Some(ref pc) = proxy_client {
                        if let Ok(resp) =
                            send_upstream_once(pc, url, is_head, range_header.as_deref()).await
                        {
                            if resp.status().is_success() {
                                chosen = Some(resp);
                                break;
                            }
                        }
                    }
                }
                crate::diag::log(
                    "audio_proxy",
                    &format!("upstream error: {}", direct_err),
                );
            }
        }
    }

    let Some(mut upstream) = chosen else {
        let header = "HTTP/1.1 502 Bad Gateway\r\nAccess-Control-Allow-Origin: *\r\nContent-Length: 0\r\nConnection: close\r\n\r\n";
        writer.write_all(header.as_bytes()).await?;
        return Ok(());
    };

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

    let mime = if entry.mime_type.trim().is_empty() {
        "audio/mp4"
    } else {
        entry.mime_type.as_str()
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
