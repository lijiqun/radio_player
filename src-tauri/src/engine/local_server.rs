use crate::youtube::client::build_stream_http_client;
use futures_util::StreamExt;
use std::collections::HashMap;
use std::sync::Arc;
use std::time::{SystemTime, UNIX_EPOCH};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::RwLock;

#[derive(Debug, Clone)]
pub struct ProxiedStream {
    pub target_url: String,
    pub headers: HashMap<String, String>,
    pub proxy_url: Option<String>,
    pub created_at: u64,
}

#[derive(Clone, Default)]
pub struct StreamRegistry {
    inner: Arc<RwLock<HashMap<String, ProxiedStream>>>,
}

impl StreamRegistry {
    pub async fn register(&self, entry: ProxiedStream) -> String {
        let now = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        let token = format!("s_{:x}", now);
        let mut map = self.inner.write().await;
        // 清理 2 小时前的过期记录
        let cutoff = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_secs().saturating_sub(7200))
            .unwrap_or(0);
        map.retain(|_, v| v.created_at >= cutoff);
        map.insert(token.clone(), entry);
        token
    }

    pub async fn get(&self, token: &str) -> Option<ProxiedStream> {
        self.inner.read().await.get(token).cloned()
    }
}

const IFRAME_PLAYER_HTML: &str = r#"<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="referrer" content="strict-origin-when-cross-origin" />
<title>radio_player_iframe_host</title>
<style>
  html, body { margin: 0; padding: 0; width: 100%; height: 100%; overflow: hidden; background: transparent; }
  #player { width: 100%; height: 100%; }
</style>
</head>
<body>
<div id="player"></div>
<script>
(function () {
  let player = null;
  let ready = false;
  let pending = null;
  let pollTimer = null;
  let desiredVol = 100;
  let isMuted = false;

  function emit(type, payload) {
    try {
      window.parent.postMessage(Object.assign({ source: 'radio-iframe', type: type }, payload || {}), '*');
    } catch (e) {}
  }

  function startPoll() {
    if (pollTimer) return;
    pollTimer = setInterval(function () {
      if (!player || !ready) return;
      try {
        const cur = player.getCurrentTime() || 0;
        const dur = player.getDuration() || 0;
        const st = player.getPlayerState();
        emit('progress', { currentTime: cur, duration: dur, state: st });
      } catch (e) {}
    }, 400);
  }

  function stopPoll() {
    if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
  }

  function loadApi() {
    if (window.YT && window.YT.Player) return Promise.resolve();
    return new Promise(function (resolve, reject) {
      window.onYouTubeIframeAPIReady = function () { resolve(); };
      const s = document.createElement('script');
      s.src = 'https://www.youtube.com/iframe_api';
      s.onerror = function () { reject(new Error('iframe_api load failed')); };
      document.head.appendChild(s);
      const t0 = Date.now();
      const iv = setInterval(function () {
        if (window.YT && window.YT.Player) { clearInterval(iv); resolve(); }
        else if (Date.now() - t0 > 12000) { clearInterval(iv); reject(new Error('iframe_api timeout')); }
      }, 200);
    });
  }

  function sendMeta() {
    if (!player || !ready) return;
    try {
      const d = player.getVideoData() || {};
      const dur = player.getDuration() || 0;
      if (d.title || dur > 0) {
        emit('meta', { videoId: d.video_id || '', title: d.title || '', channel: d.author || '', duration: dur });
      }
    } catch (e) {}
  }

  function ensurePlayer(videoId, startSeconds) {
    if (player && ready) {
      try {
        player.loadVideoById({ videoId: videoId, startSeconds: startSeconds || 0 });
        return;
      } catch (e) {}
    }
    pending = { videoId: videoId, startSeconds: startSeconds || 0 };
    loadApi().then(function () {
      if (player) return;
      const vid = pending ? pending.videoId : videoId;
      const start = pending ? pending.startSeconds : (startSeconds || 0);
      pending = null;
      player = new window.YT.Player('player', {
        videoId: vid,
        width: '100%',
        height: '100%',
        playerVars: {
          autoplay: 1,
          playsinline: 1,
          rel: 0,
          start: Math.floor(start || 0),
          origin: window.location.origin
        },
        events: {
          onReady: function (e) {
            ready = true;
            try {
              const ifr = e.target.getIframe && e.target.getIframe();
              if (ifr) {
                ifr.referrerPolicy = 'strict-origin-when-cross-origin';
                ifr.allow = 'autoplay; encrypted-media';
              }
            } catch (err) {}
            try {
              e.target.setVolume(desiredVol);
              if (isMuted) e.target.mute(); else e.target.unMute();
              e.target.playVideo();
            } catch (err) {}
            sendMeta();
            startPoll();
            emit('ready');
          },
          onStateChange: function (e) {
            const st = e.data;
            emit('state', { state: st });
            if (st === 1) {
              sendMeta();
              startPoll();
            } else if (st === 2 || st === 0) {
              stopPoll();
              if (st === 2) {
                try { emit('progress', { currentTime: player.getCurrentTime() || 0, duration: player.getDuration() || 0, state: st }); } catch (err) {}
              }
            }
          },
          onError: function (e) {
            emit('error', { code: e.data });
          }
        }
      });
    }).catch(function (err) {
      emit('error', { code: -1, message: String(err && err.message || err) });
    });
  }

  window.addEventListener('message', function (ev) {
    const msg = ev.data;
    if (!msg || msg.target !== 'radio-iframe') return;
    switch (msg.cmd) {
      case 'load':
        ensurePlayer(msg.videoId, msg.startSeconds || 0);
        break;
      case 'play':
        if (player && ready) try { player.playVideo(); } catch (e) {}
        break;
      case 'pause':
        if (player && ready) try { player.pauseVideo(); } catch (e) {}
        break;
      case 'stop':
        stopPoll();
        if (player && ready) try { player.stopVideo(); } catch (e) {}
        break;
      case 'seekTo':
        if (player && ready) try { player.seekTo(Number(msg.seconds) || 0, true); } catch (e) {}
        break;
      case 'setVolume':
        desiredVol = Math.max(0, Math.min(100, Number(msg.volume) || 0));
        if (player && ready) try { player.setVolume(desiredVol); } catch (e) {}
        break;
      case 'mute':
        isMuted = true;
        if (player && ready) try { player.mute(); } catch (e) {}
        break;
      case 'unMute':
        isMuted = false;
        if (player && ready) try { player.unMute(); } catch (e) {}
        break;
    }
  });

  emit('booted');
})();
</script>
</body>
</html>
"#;

pub async fn start_local_server(registry: StreamRegistry) -> Result<u16, String> {
    let listener = TcpListener::bind("127.0.0.1:0")
        .await
        .map_err(|e| format!("绑定本地兜底端口失败: {}", e))?;
    let port = listener
        .local_addr()
        .map_err(|e| format!("获取本地兜底端口失败: {}", e))?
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

async fn handle_connection(stream: TcpStream, registry: StreamRegistry) -> Result<(), std::io::Error> {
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

    if method == "OPTIONS" {
        let resp = "HTTP/1.1 204 No Content\r\n\
            Access-Control-Allow-Origin: *\r\n\
            Access-Control-Allow-Methods: GET, HEAD, OPTIONS\r\n\
            Access-Control-Allow-Headers: Range, Content-Type\r\n\
            Connection: close\r\n\r\n";
        writer.write_all(resp.as_bytes()).await?;
        return Ok(());
    }

    let (path, query) = raw_path.split_once('?').unwrap_or((raw_path, ""));

    if path == "/player.html" {
        let body = IFRAME_PLAYER_HTML.as_bytes();
        let header = format!(
            "HTTP/1.1 200 OK\r\n\
            Content-Type: text/html; charset=utf-8\r\n\
            Content-Length: {}\r\n\
            Referrer-Policy: strict-origin-when-cross-origin\r\n\
            Cache-Control: no-store\r\n\
            Connection: close\r\n\r\n",
            body.len()
        );
        writer.write_all(header.as_bytes()).await?;
        writer.write_all(body).await?;
        return Ok(());
    }

    if path == "/stream" {
        let token = query
            .split('&')
            .find_map(|kv| kv.strip_prefix("token="))
            .unwrap_or("");
        let Some(entry) = registry.get(token).await else {
            crate::diag::log("stream", &format!("token not found: {}", token));
            let body = b"stream token not found or expired";
            let header = format!(
                "HTTP/1.1 404 Not Found\r\nAccess-Control-Allow-Origin: *\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                body.len()
            );
            writer.write_all(header.as_bytes()).await?;
            writer.write_all(body).await?;
            return Ok(());
        };

        let client = match build_stream_http_client(entry.proxy_url.as_deref()) {
            Ok(c) => c,
            Err(e) => {
                crate::diag::log("stream", &format!("build client failed: {}", e));
                let header = "HTTP/1.1 502 Bad Gateway\r\nAccess-Control-Allow-Origin: *\r\nContent-Length: 0\r\nConnection: close\r\n\r\n";
                writer.write_all(header.as_bytes()).await?;
                return Ok(());
            }
        };

        let is_head = method.eq_ignore_ascii_case("HEAD");
        let mut req = if is_head {
            client.head(&entry.target_url)
        } else {
            client.get(&entry.target_url)
        };
        for (k, v) in &entry.headers {
            let kl = k.to_lowercase();
            if kl != "host" && kl != "accept-encoding" && kl != "connection" {
                req = req.header(k.as_str(), v.as_str());
            }
        }
        if let Some(ref rg) = range_header {
            req = req.header("Range", rg.as_str());
        }

        let upstream = match req.send().await {
            Ok(r) => r,
            Err(e) => {
                crate::diag::log("stream", &format!("upstream send failed ({}): {}", method, e));
                let header = "HTTP/1.1 502 Bad Gateway\r\nAccess-Control-Allow-Origin: *\r\nContent-Length: 0\r\nConnection: close\r\n\r\n";
                writer.write_all(header.as_bytes()).await?;
                return Ok(());
            }
        };

        let status = upstream.status();
        let ct_opt = upstream.headers().get("content-type").and_then(|v| v.to_str().ok()).map(|s| s.to_string());
        let cl_opt = upstream.headers().get("content-length").and_then(|v| v.to_str().ok()).map(|s| s.to_string());
        let cr_opt = upstream.headers().get("content-range").and_then(|v| v.to_str().ok()).map(|s| s.to_string());

        crate::diag::log(
            "stream",
            &format!(
                "{} status={} range={:?} ct={:?} cl={:?}",
                method,
                status.as_u16(),
                range_header,
                ct_opt,
                cl_opt
            ),
        );

        let status_line = format!(
            "HTTP/1.1 {} {}\r\n",
            status.as_u16(),
            status.canonical_reason().unwrap_or("OK")
        );
        let mut resp_headers = status_line;
        resp_headers.push_str("Access-Control-Allow-Origin: *\r\n");
        resp_headers.push_str("Access-Control-Expose-Headers: Content-Length, Content-Range, Accept-Ranges\r\n");
        resp_headers.push_str("Accept-Ranges: bytes\r\n");
        if let Some(ct) = ct_opt {
            resp_headers.push_str(&format!("Content-Type: {}\r\n", ct));
        } else {
            resp_headers.push_str("Content-Type: audio/mp4\r\n");
        }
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
        let mut body_stream = upstream.bytes_stream();
        while let Some(chunk) = body_stream.next().await {
            match chunk {
                Ok(bytes) => {
                    if writer.write_all(&bytes).await.is_err() {
                        break;
                    }
                }
                Err(e) => {
                    crate::diag::log("stream", &format!("body chunk error: {}", e));
                    break;
                }
            }
        }
        return Ok(());
    }

    let resp = "HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n";
    writer.write_all(resp.as_bytes()).await?;
    Ok(())
}
