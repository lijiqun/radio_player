use tauri::{AppHandle, Emitter, Manager, Url, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

const WINDOW_LABEL: &str = "yt_web";
const TITLE_PREFIX: &str = "__RP_YT__";

/// 注入到官方 https://www.youtube.com 页面的轻量状态桥（零远程 IPC 暴露，免疫 CSP/CORS/Error 150）
/// 状态通过 document.title 前缀 `__RP_YT__` 单向回传给 Rust `on_document_title_changed`
const YT_WEB_BRIDGE_JS: &str = r#"
(function () {
  if (!location.hostname || !location.hostname.endsWith('youtube.com')) return;
  if (window.__rpYtBridgeInstalled) return;
  window.__rpYtBridgeInstalled = true;

  let seq = 0;
  let desiredVol = 100;
  let desiredMuted = false;
  let pendingStart = 0;
  let appliedStartFor = '';
  let userPaused = false;
  let lastAutoPlayFor = '';
  let lastVid = '';
  let lastEndedFor = '';

  function parseHash() {
    try {
      const h = (location.hash || '').replace(/^#/, '');
      if (!h) return;
      const p = new URLSearchParams(h);
      const v = p.get('rpvol');
      const m = p.get('rpmute');
      const s = p.get('rpstart');
      if (v !== null && v !== '') desiredVol = Math.max(0, Math.min(100, Number(v) || 0));
      if (m !== null && m !== '') desiredMuted = m === '1' || m === 'true';
      if (s !== null && s !== '') pendingStart = Math.max(0, Math.floor(Number(s) || 0));
    } catch (e) {}
  }

  function currentVideoId() {
    try {
      if (!location.pathname.startsWith('/watch')) return '';
      return new URLSearchParams(location.search).get('v') || '';
    } catch (e) {
      return '';
    }
  }

  function applyVolume(video, mp) {
    try {
      if (video) {
        video.volume = Math.max(0, Math.min(1, desiredVol / 100));
        video.muted = !!desiredMuted;
      }
      if (mp && typeof mp.setVolume === 'function') {
        mp.setVolume(desiredVol);
        if (desiredMuted && typeof mp.mute === 'function') mp.mute();
        else if (!desiredMuted && typeof mp.unMute === 'function') mp.unMute();
      }
    } catch (e) {}
  }

  function detectLoginRequired(video) {
    try {
      const hasPlaying = video && !isNaN(video.duration) && video.duration > 0;
      if (hasPlaying) return false;
      const errEl = document.querySelector(
        'yt-player-error-message-renderer, ytd-player-error-message-renderer, #error-screen'
      );
      if (errEl) {
        const txt = (errEl.textContent || '').toLowerCase();
        if (
          txt.includes('sign in to confirm') ||
          txt.includes('not a bot') ||
          txt.includes('confirm you') ||
          txt.includes('请登录') ||
          txt.includes('验证你不是')
        ) {
          return true;
        }
      }
      const bodyTxt = (document.body && document.body.innerText ? document.body.innerText.slice(0, 1200) : '').toLowerCase();
      if (bodyTxt.includes('sign in to confirm you') || bodyTxt.includes('not a bot')) {
        return true;
      }
    } catch (e) {}
    return false;
  }

  function extractTitleAuthor(mp) {
    let title = '';
    let author = '';
    try {
      if (mp && typeof mp.getVideoData === 'function') {
        const d = mp.getVideoData() || {};
        if (d.title) title = String(d.title);
        if (d.author) author = String(d.author);
      }
    } catch (e) {}
    if (!title) {
      const h1 = document.querySelector('ytd-watch-metadata h1, #title h1');
      if (h1 && h1.textContent) title = h1.textContent.trim();
    }
    if (!author) {
      const ch = document.querySelector('ytd-watch-metadata ytd-channel-name a, #owner ytd-channel-name a');
      if (ch && ch.textContent) author = ch.textContent.trim();
    }
    return { title, author };
  }

  function pushState(payload) {
    try {
      seq += 1;
      payload.n = seq;
      document.title = '__RP_YT__' + JSON.stringify(payload);
    } catch (e) {}
  }

  window.__rpYtCmd = function (cmd, arg) {
    const mp = document.getElementById('movie_player');
    const video = document.querySelector('video.html5-main-video');
    try {
      switch (cmd) {
        case 'play':
          userPaused = false;
          if (mp && typeof mp.playVideo === 'function') mp.playVideo();
          if (video && video.paused) video.play().catch(function () {});
          break;
        case 'pause':
          userPaused = true;
          if (mp && typeof mp.pauseVideo === 'function') mp.pauseVideo();
          if (video && !video.paused) video.pause();
          break;
        case 'seekTo': {
          const sec = Math.max(0, Number(arg) || 0);
          if (mp && typeof mp.seekTo === 'function') mp.seekTo(sec, true);
          else if (video) video.currentTime = sec;
          break;
        }
        case 'setVolume':
          desiredVol = Math.max(0, Math.min(100, Number(arg) || 0));
          applyVolume(video, mp);
          break;
        case 'mute':
          desiredMuted = true;
          applyVolume(video, mp);
          break;
        case 'unMute':
          desiredMuted = false;
          applyVolume(video, mp);
          break;
        case 'stop':
          userPaused = true;
          if (mp && typeof mp.stopVideo === 'function') mp.stopVideo();
          if (video) video.pause();
          break;
      }
    } catch (e) {}
  };

  parseHash();
  window.addEventListener('hashchange', parseHash);

  setInterval(function () {
    const vid = currentVideoId();
    if (!vid) return;

    if (vid !== lastVid) {
      lastVid = vid;
      userPaused = false;
      appliedStartFor = '';
      lastAutoPlayFor = '';
      lastEndedFor = '';
      parseHash();
    }

    const mp = document.getElementById('movie_player');
    const video = document.querySelector('video.html5-main-video');
    const adShowing = !!(mp && mp.classList && mp.classList.contains('ad-showing'));
    const needLogin = !adShowing && detectLoginRequired(video);

    if (needLogin) {
      pushState({ v: vid, t: 0, d: 0, st: 'error', title: '', author: '', login: true });
      return;
    }

    if (!video) {
      pushState({ v: vid, t: 0, d: 0, st: 'loading', title: '', author: '', login: false });
      return;
    }

    applyVolume(video, mp);

    if (!adShowing && pendingStart >= 3 && appliedStartFor !== vid && video.readyState >= 1) {
      appliedStartFor = vid;
      try {
        if (mp && typeof mp.seekTo === 'function') mp.seekTo(pendingStart, true);
        else video.currentTime = pendingStart;
      } catch (e) {}
      pendingStart = 0;
    }

    // 仅首次加载且非用户主动暂停时自动开播
    if (lastAutoPlayFor !== vid && !userPaused && video.paused && !video.ended) {
      lastAutoPlayFor = vid;
      try {
        if (mp && typeof mp.playVideo === 'function') mp.playVideo();
        video.play().catch(function () {});
      } catch (e) {}
    }

    const cur = Number.isFinite(video.currentTime) ? video.currentTime : 0;
    const dur = !adShowing && Number.isFinite(video.duration) ? video.duration : 0;
    let st = 'loading';
    if (adShowing) {
      st = 'loading';
    } else if (video.ended) {
      st = 'ended';
      if (lastEndedFor === vid) return;
      lastEndedFor = vid;
    } else if (!video.paused) {
      st = 'playing';
    } else if (video.readyState >= 2) {
      st = 'paused';
    }

    const meta = extractTitleAuthor(mp);
    pushState({
      v: vid,
      t: adShowing ? 0 : cur,
      d: adShowing ? 0 : dur,
      st: st,
      title: adShowing ? '' : meta.title,
      author: adShowing ? '' : meta.author,
      login: false
    });
  }, 400);
})();
"#;

fn build_hidden_window(app: &AppHandle, initial_url: &str) -> Result<WebviewWindow, String> {
    if let Some(win) = app.get_webview_window(WINDOW_LABEL) {
        return Ok(win);
    }
    let parsed: Url = initial_url
        .parse()
        .map_err(|e| format!("解析 YouTube URL 失败: {}", e))?;

    let last_state = std::sync::Arc::new(std::sync::Mutex::new(String::new()));
    let builder = crate::window::apply_platform_webview_args(
        WebviewWindowBuilder::new(app, WINDOW_LABEL, WebviewUrl::External(parsed))
            .title("YouTube 播放引擎（可在此登录 YouTube 账号）")
            .inner_size(920.0, 640.0)
            .center()
            .decorations(true)
            .visible(false),
    )
    .initialization_script(YT_WEB_BRIDGE_JS)
    .on_document_title_changed(move |win, title| {
        if let Some(json_str) = title.strip_prefix(TITLE_PREFIX) {
            if let Ok(val) = serde_json::from_str::<serde_json::Value>(json_str) {
                let st = val.get("st").and_then(|x| x.as_str()).unwrap_or("");
                let login = val.get("login").and_then(|x| x.as_bool()).unwrap_or(false);
                let vid = val.get("v").and_then(|x| x.as_str()).unwrap_or("");
                let key = format!("{}:{}:{}", vid, st, login);
                if let Ok(mut guard) = last_state.lock() {
                    if *guard != key {
                        *guard = key;
                        crate::diag::log(
                            "yt_web",
                            &format!("state vid={} st={} login={}", vid, st, login),
                        );
                    }
                }
                let _ = win.app_handle().emit("yt-web:state", val);
            }
        }
    });

    let win = builder
        .build()
        .map_err(|e| format!("创建 YouTube 网页播放引擎窗口失败: {}", e))?;
    crate::diag::log("yt_web", "created hidden yt_web window");
    Ok(win)
}

/// 在 `.setup()` 中预先创建隐藏的 `yt_web` 窗口，彻底消灭运行期主线程 `build()` 引起的 WebView2 死锁
pub fn init_hidden_window(app: &AppHandle) {
    if let Err(e) = build_hidden_window(app, "about:blank") {
        crate::diag::log("yt_web", &format!("init_hidden_window failed: {}", e));
    }
}

pub fn load_video(
    app: &AppHandle,
    video_id: &str,
    start_seconds: u64,
    volume: u8,
    muted: bool,
) -> Result<(), String> {
    let url_str = format!(
        "https://www.youtube.com/watch?v={}#rpvol={}&rpmute={}&rpstart={}",
        urlencoding::encode(video_id),
        volume.min(100),
        if muted { 1 } else { 0 },
        start_seconds
    );
    let win = build_hidden_window(app, &url_str)?;
    let parsed: Url = url_str
        .parse()
        .map_err(|e| format!("解析 YouTube URL 失败: {}", e))?;
    win.navigate(parsed)
        .map_err(|e| format!("导航 YouTube 播放页失败: {}", e))?;
    crate::diag::log(
        "yt_web",
        &format!(
            "load_video vid={} start={} vol={} muted={}",
            video_id, start_seconds, volume, muted
        ),
    );
    Ok(())
}

pub fn send_cmd(app: &AppHandle, cmd: &str, arg: Option<f64>) -> Result<(), String> {
    let Some(win) = app.get_webview_window(WINDOW_LABEL) else {
        return Ok(());
    };
    if cmd == "stop" {
        let _ = win.eval("window.__rpYtCmd && window.__rpYtCmd('stop');");
        if let Ok(blank) = "about:blank".parse::<Url>() {
            let _ = win.navigate(blank);
        }
        return Ok(());
    }
    let script = match arg {
        Some(v) => format!(
            "window.__rpYtCmd && window.__rpYtCmd({}, {});",
            serde_json::to_string(cmd).unwrap_or_else(|_| "\"\"".to_string()),
            v
        ),
        None => format!(
            "window.__rpYtCmd && window.__rpYtCmd({});",
            serde_json::to_string(cmd).unwrap_or_else(|_| "\"\"".to_string())
        ),
    };
    win.eval(&script)
        .map_err(|e| format!("执行网页播放器指令失败: {}", e))
}

pub fn open_login_window(app: &AppHandle) -> Result<(), String> {
    let win = build_hidden_window(app, "https://www.youtube.com")?;
    if let Ok(cur) = win.url() {
        if cur.as_str() == "about:blank" || !cur.as_str().contains("youtube.com") {
            if let Ok(yt) = "https://www.youtube.com".parse::<Url>() {
                let _ = win.navigate(yt);
            }
        }
    }
    let _ = win.unminimize();
    let _ = win.show();
    let _ = win.set_focus();
    crate::diag::log("yt_web", "opened login window");
    Ok(())
}
