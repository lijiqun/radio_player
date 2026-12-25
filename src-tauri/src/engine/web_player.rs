use std::sync::atomic::Ordering;
use tauri::{
    AppHandle, Emitter, LogicalSize, Manager, PhysicalPosition, Url, WebviewUrl, WebviewWindow,
    WebviewWindowBuilder,
};

const WINDOW_LABEL: &str = "yt_web";
const AUTH_WINDOW_LABEL: &str = "auth_web";
const TITLE_PREFIX: &str = "__RP_YT__";
const PARK_X: i32 = -24000;
const PARK_Y: i32 = -24000;
const PARK_W: f64 = 160.0;
const PARK_H: f64 = 90.0;

fn compute_offscreen_park_pos(win: &WebviewWindow) -> (i32, i32) {
    let mut min_x = 0_i32;
    let mut min_y = 0_i32;
    if let Ok(monitors) = win.available_monitors() {
        for m in monitors {
            let p = m.position();
            if p.x < min_x {
                min_x = p.x;
            }
            if p.y < min_y {
                min_y = p.y;
            }
        }
    }
    ((min_x - 3200).max(-20000), (min_y - 3200).max(-20000))
}

fn is_window_inside_any_monitor(win: &WebviewWindow) -> bool {
    let Ok(pos) = win.outer_position() else {
        return false;
    };
    let size = win
        .outer_size()
        .unwrap_or(tauri::PhysicalSize::new(PARK_W as u32, PARK_H as u32));
    let wx1 = pos.x;
    let wy1 = pos.y;
    let wx2 = wx1 + size.width as i32;
    let wy2 = wy1 + size.height as i32;
    let Ok(monitors) = win.available_monitors() else {
        return false;
    };
    monitors.into_iter().any(|m| {
        let mp = m.position();
        let ms = m.size();
        let mx1 = mp.x;
        let my1 = mp.y;
        let mx2 = mx1 + ms.width as i32;
        let my2 = my1 + ms.height as i32;
        wx1 < mx2 && wx2 > mx1 && wy1 < my2 && wy2 > my1
    })
}

#[cfg(windows)]
mod win32_stealth {
    use raw_window_handle::{HasWindowHandle, RawWindowHandle};
    use tauri::WebviewWindow;

    const GWL_EXSTYLE: i32 = -20;
    const WS_EX_TRANSPARENT: isize = 0x0000_0020;
    const WS_EX_TOOLWINDOW: isize = 0x0000_0080;
    const WS_EX_APPWINDOW: isize = 0x0004_0000;
    const WS_EX_LAYERED: isize = 0x0008_0000;
    const WS_EX_NOACTIVATE: isize = 0x0800_0000;
    const LWA_ALPHA: u32 = 0x0000_0002;
    const HWND_BOTTOM: isize = 1;
    const SW_SHOWNOACTIVATE: i32 = 4;
    const SWP_NOACTIVATE: u32 = 0x0010;
    const SWP_FRAMECHANGED: u32 = 0x0020;
    const SWP_SHOWWINDOW: u32 = 0x0040;

    #[link(name = "user32")]
    extern "system" {
        fn GetWindowLongPtrW(hwnd: isize, n_index: i32) -> isize;
        fn SetWindowLongPtrW(hwnd: isize, n_index: i32, dw_new_long: isize) -> isize;
        fn SetLayeredWindowAttributes(hwnd: isize, cr_key: u32, b_alpha: u8, dw_flags: u32)
            -> i32;
        fn ShowWindow(hwnd: isize, n_cmd_show: i32) -> i32;
        fn SetWindowPos(
            hwnd: isize,
            hwnd_insert_after: isize,
            x: i32,
            y: i32,
            cx: i32,
            cy: i32,
            u_flags: u32,
        ) -> i32;
    }

    fn win32_hwnd(win: &WebviewWindow) -> Option<isize> {
        win.window_handle().ok().and_then(|h| match h.as_raw() {
            RawWindowHandle::Win32(w) => Some(w.hwnd.get()),
            _ => None,
        })
    }

    pub fn apply_stealth_style(win: &WebviewWindow, px: i32, py: i32, w: i32, h: i32) {
        let Some(hwnd) = win32_hwnd(win) else {
            return;
        };
        unsafe {
            let ex = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
            let next_ex = (ex & !WS_EX_APPWINDOW)
                | WS_EX_TOOLWINDOW
                | WS_EX_TRANSPARENT
                | WS_EX_LAYERED
                | WS_EX_NOACTIVATE;
            SetWindowLongPtrW(hwnd, GWL_EXSTYLE, next_ex);
            SetLayeredWindowAttributes(hwnd, 0, 0, LWA_ALPHA);
            SetWindowPos(
                hwnd,
                HWND_BOTTOM,
                px,
                py,
                w,
                h,
                SWP_NOACTIVATE | SWP_FRAMECHANGED,
            );
        }
    }

    pub fn show_stealth_no_activate(win: &WebviewWindow, px: i32, py: i32, w: i32, h: i32) {
        let Some(hwnd) = win32_hwnd(win) else {
            return;
        };
        unsafe {
            SetLayeredWindowAttributes(hwnd, 0, 0, LWA_ALPHA);
            ShowWindow(hwnd, SW_SHOWNOACTIVATE);
            SetWindowPos(
                hwnd,
                HWND_BOTTOM,
                px,
                py,
                w,
                h,
                SWP_NOACTIVATE | SWP_SHOWWINDOW | SWP_FRAMECHANGED,
            );
        }
    }

    pub fn reassert_offscreen(win: &WebviewWindow, px: i32, py: i32, w: i32, h: i32) {
        let Some(hwnd) = win32_hwnd(win) else {
            return;
        };
        unsafe {
            SetLayeredWindowAttributes(hwnd, 0, 0, LWA_ALPHA);
            SetWindowPos(hwnd, HWND_BOTTOM, px, py, w, h, SWP_NOACTIVATE);
        }
    }
}

/// 注入到官方 YouTube / 哔哩哔哩 网页的轻量状态桥（零远程 IPC 暴露，免疫 CSP/CORS/Error 150）
/// 状态通过 document.title 前缀 `__RP_YT__` 单向回传给 Rust `on_document_title_changed`
const YT_WEB_BRIDGE_JS: &str = r#"
(function () {
  const host = (location.hostname || '').toLowerCase();
  const isYoutube = host.endsWith('youtube.com');
  const isBilibili = host.endsWith('bilibili.com');
  if (!isYoutube && !isBilibili) return;
  if (window.__rpYtBridgeInstalled) return;
  window.__rpYtBridgeInstalled = true;

  // 屏蔽网页端旁路写入 MediaSession，统一交由 Rust SMTC 开关托管（默认不在锁屏/音量浮层显示）
  try {
    if (navigator.mediaSession) {
      try { navigator.mediaSession.metadata = null; } catch (e) {}
      Object.defineProperty(navigator.mediaSession, 'metadata', {
        get: function () { return null; },
        set: function () {},
        configurable: true,
      });
      if (typeof navigator.mediaSession.setPositionState === 'function') {
        navigator.mediaSession.setPositionState = function () {};
      }
    }
  } catch (e) {}

  // 伪装页面可见性，避免后台/离屏窗口被播放器延迟起播或自动暂停
  try {
    Object.defineProperty(document, 'hidden', { get: function () { return false; }, configurable: true });
    Object.defineProperty(document, 'visibilityState', { get: function () { return 'visible'; }, configurable: true });
    Object.defineProperty(document, 'webkitHidden', { get: function () { return false; }, configurable: true });
    Object.defineProperty(document, 'webkitVisibilityState', { get: function () { return 'visible'; }, configurable: true });
    document.addEventListener('visibilitychange', function (e) { e.stopImmediatePropagation(); }, true);
    window.addEventListener('visibilitychange', function (e) { e.stopImmediatePropagation(); }, true);
  } catch (e) {}

  if (isBilibili) {
    let seq = 0;
    let desiredVol = 100;
    let desiredMuted = false;
    let fadeEnabled = true;
    let fadeTimer = null;
    let isFading = false;
    let pendingStart = 0;
    let appliedStartFor = '';
    let userPaused = false;
    let playedOnceFor = '';
    let autoPlayTries = 0;
    let lastPlayTryAt = 0;
    let lastPlayErr = '';
    let lastVid = '';
    let lastPg = 0;
    let lastEndedFor = '';
    let eofStallSince = 0;
    let eofStallPos = -1;
    let dmDisabledFor = '';
    let autoNextDisabledFor = '';
    let cachedMetaVid = '';
    let cachedTitle = '';
    let cachedAuthor = '';
    let lastAppliedVol = -1;
    let lastAppliedMuted = null;
    let lastPushedSig = '';

    function parseHash() {
      try {
        const h = (location.hash || '').replace(/^#/, '');
        if (!h) return;
        const p = new URLSearchParams(h);
        const v = p.get('rpvol');
        const m = p.get('rpmute');
        const s = p.get('rpstart');
        const f = p.get('rpfade');
        if (v !== null && v !== '') desiredVol = Math.max(0, Math.min(100, Number(v) || 0));
        if (m !== null && m !== '') desiredMuted = m === '1' || m === 'true';
        if (s !== null && s !== '') pendingStart = Math.max(0, Math.floor(Number(s) || 0));
        if (f !== null && f !== '') fadeEnabled = f === '1' || f === 'true';
      } catch (e) {}
    }

    function currentBvid() {
      try {
        const m = (location.pathname || '').match(/\/video\/(BV[0-9A-Za-z]{10})/i);
        return m ? ('BV' + m[1].slice(2)) : '';
      } catch (e) {
        return '';
      }
    }

    function currentBiliPage() {
      try {
        const p = Number(new URLSearchParams(location.search).get('p') || '1');
        return Number.isFinite(p) && p >= 1 ? Math.floor(p) : 1;
      } catch (e) {
        return 1;
      }
    }

    function getVideo() {
      return (
        document.querySelector('.bpx-player-video-wrap video') ||
        document.querySelector('bwp-video') ||
        document.querySelector('video')
      );
    }

    function syncBiliLiteMode(isVideo) {
      try {
        const existing = document.getElementById('rp-bili-lite-style');
        if (!isVideo) {
          if (existing) existing.remove();
          return;
        }
        if (!existing && document.head) {
          const style = document.createElement('style');
          style.id = 'rp-bili-lite-style';
          style.textContent =
            '#commentapp,.right-container,.left-container-under-player,.bpx-player-dm-wrap,.bpx-player-sending-area,#biliMainHeader,.pop-live-small-mode,.video-card-ad-small{display:none!important;}';
          document.head.appendChild(style);
        }
      } catch (e) {}
    }

    function clearFade() {
      if (fadeTimer !== null) {
        clearInterval(fadeTimer);
        fadeTimer = null;
      }
      isFading = false;
    }

    function startFade(video, fromVol, toVol, durationMs, onDone) {
      clearFade();
      if (!video) {
        if (onDone) onDone();
        return;
      }
      const steps = Math.max(1, Math.round(durationMs / 25));
      let step = 0;
      isFading = true;
      try {
        video.volume = Math.max(0, Math.min(1, fromVol / 100));
        video.muted = !!desiredMuted;
      } catch (e) {}
      fadeTimer = setInterval(function () {
        step += 1;
        const ratio = Math.min(1, step / steps);
        const cur = fromVol + (toVol - fromVol) * ratio;
        try {
          video.volume = Math.max(0, Math.min(1, cur / 100));
        } catch (e) {}
        if (ratio >= 1) {
          clearFade();
          if (onDone) onDone();
        }
      }, 25);
    }

    function applyVolume(video) {
      try {
        if (!video || isFading) return;
        const targetVol = Math.max(0, Math.min(1, desiredVol / 100));
        const targetMuted = !!desiredMuted;
        if (
          lastAppliedVol === desiredVol &&
          lastAppliedMuted === targetMuted &&
          Math.abs(video.volume - targetVol) < 0.01 &&
          video.muted === targetMuted
        ) {
          return;
        }
        video.volume = targetVol;
        video.muted = targetMuted;
        lastAppliedVol = desiredVol;
        lastAppliedMuted = targetMuted;
      } catch (e) {}
    }

    function extractBiliMeta(vid) {
      if (cachedMetaVid === vid && cachedTitle && cachedAuthor) {
        return { title: cachedTitle, author: cachedAuthor };
      }
      let title = '';
      let author = '';
      try {
        const h1 = document.querySelector('h1.video-title, h1[title], .video-title');
        if (h1 && h1.textContent) title = h1.textContent.trim();
        const up = document.querySelector('.up-name, .up-detail-top .up-name, a.username');
        if (up && up.textContent) author = up.textContent.trim();
      } catch (e) {}
      if (title || author) {
        cachedMetaVid = vid;
        if (title) cachedTitle = title;
        if (author) cachedAuthor = author;
      }
      return { title: cachedTitle || title, author: cachedAuthor || author };
    }

    function pushState(payload) {
      try {
        seq += 1;
        payload.n = seq;
        document.title = '__RP_YT__' + JSON.stringify(payload);
      } catch (e) {}
    }

    window.__rpYtCmd = function (cmd, arg) {
      const video = getVideo();
      lastPushedSig = '';
      try {
        switch (cmd) {
          case 'setFade':
            fadeEnabled = !!Number(arg);
            break;
          case 'play':
            userPaused = false;
            autoPlayTries = 0;
            lastPlayTryAt = 0;
            eofStallSince = 0;
            eofStallPos = -1;
            clearFade();
            if (lastEndedFor && lastEndedFor === (lastVid + '#p' + (lastPg || 1))) {
              lastEndedFor = '';
              if (video && Number.isFinite(video.duration) && video.duration >= 10 && video.currentTime >= video.duration - 2.0) {
                try { video.currentTime = 0; } catch (e) {}
              }
            }
            if (video && video.paused) {
              if (fadeEnabled && !desiredMuted && desiredVol > 0) {
                try { video.volume = 0; video.muted = false; } catch (e) {}
                video.play().then(function () {
                  startFade(video, 0, desiredVol, 360, function () {
                    lastAppliedVol = desiredVol;
                    lastAppliedMuted = false;
                  });
                }).catch(function () {});
              } else {
                lastAppliedVol = -1;
                applyVolume(video);
                video.play().catch(function () {});
              }
            }
            break;
          case 'pause':
            userPaused = true;
            eofStallSince = 0;
            eofStallPos = -1;
            clearFade();
            if (video && !video.paused) {
              if (fadeEnabled && !desiredMuted && desiredVol > 0) {
                const startV = Math.round(Math.max(0, Math.min(1, video.volume)) * 100);
                startFade(video, startV > 0 ? startV : desiredVol, 0, 260, function () {
                  try { video.pause(); } catch (e) {}
                  lastAppliedVol = -1;
                });
              } else {
                video.pause();
              }
            }
            break;
          case 'seekTo': {
            const sec = Math.max(0, Number(arg) || 0);
            lastEndedFor = '';
            eofStallSince = 0;
            eofStallPos = -1;
            if (video) video.currentTime = sec;
            break;
          }
          case 'setVolume':
            clearFade();
            desiredVol = Math.max(0, Math.min(100, Number(arg) || 0));
            lastAppliedVol = -1;
            applyVolume(video);
            break;
          case 'mute':
            clearFade();
            desiredMuted = true;
            lastAppliedMuted = null;
            applyVolume(video);
            break;
          case 'unMute':
            clearFade();
            desiredMuted = false;
            lastAppliedMuted = null;
            applyVolume(video);
            break;
          case 'stop':
            userPaused = true;
            eofStallSince = 0;
            eofStallPos = -1;
            clearFade();
            if (video) video.pause();
            break;
        }
      } catch (e) {}
    };

    parseHash();
    window.addEventListener('hashchange', parseHash);

    function biliTick() {
      let nextDelay = 1000;
      try {
        const vid = currentBvid();
        if (!vid) {
          syncBiliLiteMode(false);
          nextDelay = 2000;
          return;
        }
        const pg = currentBiliPage();
        const curKey = vid + '#p' + pg;
        syncBiliLiteMode(true);

        if (vid !== lastVid) {
          // 防止 B 站内部自动切到推荐下一视频，交给柴音音队列接管
          if (lastVid && lastEndedFor !== (lastVid + '#p' + (lastPg || 1))) {
            const prevVid = lastVid;
            const prevPg = lastPg || 1;
            lastEndedFor = prevVid + '#p' + prevPg;
            const vStop = getVideo();
            if (vStop) { try { vStop.pause(); } catch (e) {} }
            pushState({
              v: prevVid, pg: prevPg, t: 0, d: 0, st: 'ended', title: '', author: '', login: false,
              rs: 4, ns: 0, p: 1, ms: 0, ad: 0, hid: 0, err: 0, pe: '', adp: 0, ads: 0
            });
            lastVid = vid;
            lastPg = pg;
            nextDelay = 1500;
            return;
          }
          lastVid = vid;
          lastPg = pg;
          userPaused = false;
          appliedStartFor = '';
          playedOnceFor = '';
          autoPlayTries = 0;
          lastPlayTryAt = 0;
          lastPlayErr = '';
          lastEndedFor = '';
          eofStallSince = 0;
          eofStallPos = -1;
          cachedMetaVid = '';
          cachedTitle = '';
          cachedAuthor = '';
          lastAppliedVol = -1;
          lastAppliedMuted = null;
          lastPushedSig = '';
          parseHash();
        } else if (lastPg > 0 && pg !== lastPg) {
          // 同 BVID 内切换分P（如 B 站自动连播下一 P）：重置单集状态，不报 ended
          lastPg = pg;
          pendingStart = 0;
          appliedStartFor = '';
          playedOnceFor = '';
          autoPlayTries = 0;
          lastPlayTryAt = 0;
          lastEndedFor = '';
          eofStallSince = 0;
          eofStallPos = -1;
          lastPushedSig = '';
          parseHash();
        } else if (lastPg === 0) {
          lastPg = pg;
        }

        if (lastEndedFor === curKey) {
          nextDelay = 2000;
          return;
        }

        if (dmDisabledFor !== vid) {
          try {
            const dmInput = document.querySelector('.bpx-player-dm-switch input');
            if (dmInput) {
              if (dmInput.checked) dmInput.click();
              dmDisabledFor = vid;
            }
          } catch (e) {}
        }
        if (autoNextDisabledFor !== vid) {
          try {
            const autoBtn = document.querySelector('.next-play .switch-button.on, .continuous-btn .switch-button.on');
            if (autoBtn) {
              autoBtn.click();
              autoNextDisabledFor = vid;
            }
          } catch (e) {}
        }

        const video = getVideo();
        if (!video) {
          pushState({
            v: vid, pg: pg, t: 0, d: 0, st: 'loading', title: '', author: '', login: false,
            rs: 0, ns: 0, p: 1, ms: -1, ad: 0, hid: 0, err: 0, pe: lastPlayErr, adp: 0, ads: 0
          });
          nextDelay = 500;
          return;
        }

        applyVolume(video);

        if (pendingStart >= 3 && appliedStartFor !== curKey && video.readyState >= 1) {
          appliedStartFor = curKey;
          try { video.currentTime = pendingStart; } catch (e) {}
          pendingStart = 0;
        }

        if (!video.paused && video.readyState >= 2) {
          playedOnceFor = curKey;
        }

        const now = Date.now();
        if (!userPaused && playedOnceFor !== curKey && !video.ended && video.paused && autoPlayTries < 25 && now - lastPlayTryAt >= 800) {
          autoPlayTries += 1;
          lastPlayTryAt = now;
          try {
            const p = video.play();
            if (p && typeof p.catch === 'function') {
              p.catch(function (err) {
                lastPlayErr = String((err && err.name) || err || '');
              });
            }
          } catch (e) {
            lastPlayErr = String((e && e.name) || e || '');
          }
        }

        const cur = Number.isFinite(video.currentTime) ? video.currentTime : 0;
        const dur = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 0;
        let eofStallEnded = false;
        if (playedOnceFor === curKey && !userPaused && !video.ended && dur >= 10 && cur >= dur - 2.0) {
          if (eofStallSince === 0 || Math.abs(cur - eofStallPos) >= 0.15) {
            eofStallSince = now;
            eofStallPos = cur;
          } else if (now - eofStallSince >= 2500) {
            eofStallEnded = true;
          }
        } else {
          eofStallSince = 0;
          eofStallPos = -1;
        }

        let st = 'loading';
        let eofTag = 0;
        if (video.ended || eofStallEnded) {
          st = 'ended';
          eofTag = eofStallEnded ? 3 : 0;
          lastEndedFor = curKey;
          eofStallSince = 0;
          eofStallPos = -1;
          if (eofStallEnded) {
            try { video.pause(); } catch (e) {}
          }
        } else if (!video.paused && video.readyState >= 2) {
          st = 'playing';
        } else if (userPaused || (playedOnceFor === curKey && video.paused && video.readyState >= 2)) {
          st = 'paused';
        } else {
          st = 'loading';
        }

        const rs = Number(video.readyState) || 0;
        const pFlag = video.paused ? 1 : 0;
        const sig = [vid, pg, st, Math.floor(cur), Math.floor(dur), rs, pFlag, eofTag].join('|');
        if ((st === 'paused' || st === 'ended') && sig === lastPushedSig) {
          nextDelay = 2000;
          return;
        }
        lastPushedSig = sig;

        const meta = extractBiliMeta(vid);
        pushState({
          v: vid,
          pg: pg,
          t: st === 'ended' && dur > 0 ? dur : cur,
          d: dur,
          st: st,
          title: meta.title,
          author: meta.author,
          login: false,
          rs: rs,
          ns: Number(video.networkState) || 0,
          p: pFlag,
          ms: st === 'playing' ? 1 : (st === 'paused' ? 2 : (st === 'ended' ? 0 : 3)),
          ad: 0,
          hid: 0,
          err: video.error ? Number(video.error.code) || 0 : 0,
          pe: lastPlayErr,
          adp: 0,
          ads: 0,
          eof: eofTag
        });

        if (st === 'loading') nextDelay = 500;
        else if (st === 'playing') nextDelay = 1000;
        else nextDelay = 2000;
      } finally {
        setTimeout(biliTick, nextDelay);
      }
    }

    setTimeout(biliTick, 500);
    return;
  }

  try {
    const nowMs = Date.now();
    sessionStorage.setItem('yt-player-quality', JSON.stringify({
      data: JSON.stringify({ quality: 144, previousQuality: 144 }),
      expiration: nowMs + 30 * 86400 * 1000,
      creation: nowMs
    }));
  } catch (e) {}

  let seq = 0;
  const adPrunedCount = 0;
  let adSkippedCount = 0;
  let desiredVol = 100;
  let desiredMuted = false;
  let fadeEnabled = true;
  let fadeTimer = null;
  let isFading = false;
  let pendingStart = 0;
  let appliedStartFor = '';
  let userPaused = false;
  let playedOnceFor = '';
  let autoPlayTries = 0;
  let lastPlayTryAt = 0;
  let lastPlayErr = '';
  let wasAdShowing = false;
  let lastAdPlayTryAt = 0;
  let lastSkipClickAt = 0;
  let lastVid = '';
  let lastEndedFor = '';
  let eofStallSince = 0;
  let eofStallPos = -1;
  let spaNavigated = false;
  let lastContentTime = 0;
  let lastContentDur = 0;
  let lastContentAt = 0;
  let adResumeTarget = 0;
  let adResumeAttempts = 0;
  let userSeekGraceUntil = 0;
  let rewindGuardCooldownUntil = 0;
  let rewindFixCount = 0;
  let spaStartSec = 0;
  let cachedMetaVid = '';
  let cachedTitle = '';
  let cachedAuthor = '';
  let lastAppliedVol = -1;
  let lastAppliedMuted = null;
  let lastPushedSig = '';
  let spaFallbackTimer = null;

  function clearSpaFallback() {
    if (spaFallbackTimer !== null) {
      clearTimeout(spaFallbackTimer);
      spaFallbackTimer = null;
    }
  }

  function syncLiteMode(isWatch) {
    try {
      const existing = document.getElementById('rp-yt-lite-style');
      if (!isWatch) {
        if (existing) existing.remove();
        return;
      }
      if (!existing && document.head) {
        const style = document.createElement('style');
        style.id = 'rp-yt-lite-style';
        style.textContent =
          '#cinematics,#cinematics-container,ytd-live-chat-frame,#chat,#chat-container,#comments,#secondary,#related,ytd-merch-shelf-renderer{display:none!important;}';
        document.head.appendChild(style);
      }
      const chats = document.querySelectorAll('ytd-live-chat-frame iframe, iframe#chatframe');
      for (let i = 0; i < chats.length; i++) {
        const frame = chats[i];
        try { frame.src = 'about:blank'; } catch (e) {}
        try { frame.remove(); } catch (e) {}
      }
    } catch (e) {}
  }

  function parseHash() {
    try {
      const h = (location.hash || '').replace(/^#/, '');
      if (!h) return;
      const p = new URLSearchParams(h);
      const v = p.get('rpvol');
      const m = p.get('rpmute');
      const s = p.get('rpstart');
      const f = p.get('rpfade');
      if (v !== null && v !== '') desiredVol = Math.max(0, Math.min(100, Number(v) || 0));
      if (m !== null && m !== '') desiredMuted = m === '1' || m === 'true';
      if (s !== null && s !== '') pendingStart = Math.max(0, Math.floor(Number(s) || 0));
      if (f !== null && f !== '') fadeEnabled = f === '1' || f === 'true';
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

  function clearFade() {
    if (fadeTimer !== null) {
      clearInterval(fadeTimer);
      fadeTimer = null;
    }
    isFading = false;
  }

  function startFade(video, mp, fromVol, toVol, durationMs, onDone) {
    clearFade();
    if (!video && !mp) {
      if (onDone) onDone();
      return;
    }
    const steps = Math.max(1, Math.round(durationMs / 25));
    let step = 0;
    isFading = true;
    const applyStep = function (val) {
      const clamped = Math.max(0, Math.min(100, val));
      try {
        if (video) {
          video.volume = clamped / 100;
          video.muted = !!desiredMuted;
        }
        if (mp && typeof mp.setVolume === 'function') {
          mp.setVolume(Math.round(clamped));
          if (!desiredMuted && typeof mp.unMute === 'function') mp.unMute();
        }
      } catch (e) {}
    };
    applyStep(fromVol);
    fadeTimer = setInterval(function () {
      step += 1;
      const ratio = Math.min(1, step / steps);
      applyStep(fromVol + (toVol - fromVol) * ratio);
      if (ratio >= 1) {
        clearFade();
        if (onDone) onDone();
      }
    }, 25);
  }

  function applyVolume(video, mp) {
    try {
      if (isFading) return;
      const targetVol = Math.max(0, Math.min(1, desiredVol / 100));
      const targetMuted = !!desiredMuted;
      const videoMatches = !video || (Math.abs(video.volume - targetVol) < 0.01 && video.muted === targetMuted);
      if (lastAppliedVol === desiredVol && lastAppliedMuted === targetMuted && videoMatches) {
        return;
      }
      if (video) {
        video.volume = targetVol;
        video.muted = targetMuted;
      }
      if (mp && typeof mp.setVolume === 'function') {
        mp.setVolume(desiredVol);
        if (targetMuted && typeof mp.mute === 'function') mp.mute();
        else if (!targetMuted && typeof mp.unMute === 'function') mp.unMute();
      }
      lastAppliedVol = desiredVol;
      lastAppliedMuted = targetMuted;
    } catch (e) {}
  }

  function extractPlayabilityDiag(vid) {
    let status = '';
    let reason = '';
    try {
      const pr = window.ytInitialPlayerResponse;
      if (pr && typeof pr === 'object' && pr.playabilityStatus) {
        const vd = pr.videoDetails;
        const prVid = vd && vd.videoId ? String(vd.videoId) : '';
        if (!prVid || prVid === vid) {
          status = String(pr.playabilityStatus.status || '');
          reason = String(pr.playabilityStatus.reason || '');
        }
      }
    } catch (e) {}
    if (!reason) {
      try {
        const errEl = document.querySelector(
          'yt-player-error-message-renderer, ytd-player-error-message-renderer, #error-screen'
        );
        if (errEl && errEl.textContent) {
          reason = errEl.textContent.replace(/\s+/g, ' ').trim();
        }
      } catch (e) {}
    }
    return { status: status, reason: reason.slice(0, 60) };
  }

  function detectLoginRequired(video, vid) {
    try {
      const hasPlaying = video && !isNaN(video.duration) && video.duration > 0;
      if (hasPlaying) return false;
      const diag = extractPlayabilityDiag(vid);
      if (diag.status === 'LOGIN_REQUIRED') {
        return true;
      }
      const txt = (diag.reason || '').toLowerCase();
      if (
        txt.includes('sign in to confirm') ||
        txt.includes('not a bot') ||
        txt.includes('confirm you') ||
        txt.includes('请登录') ||
        txt.includes('验证你不是') ||
        txt.includes('ログイン') ||
        (txt.includes('bot') && (txt.includes('sign in') || txt.includes('confirm') || txt.includes('ログイン')))
      ) {
        return true;
      }
    } catch (e) {}
    return false;
  }

  function extractTitleAuthor(mp, vid, mpVid) {
    if (cachedMetaVid === vid && cachedTitle && cachedAuthor) {
      return { title: cachedTitle, author: cachedAuthor };
    }
    let title = '';
    let author = '';
    try {
      if (mp && typeof mp.getVideoData === 'function') {
        const d = mp.getVideoData() || {};
        if (!d.video_id || String(d.video_id) === vid) {
          if (d.title) title = String(d.title);
          if (d.author) author = String(d.author);
        }
      }
    } catch (e) {}
    if (!spaNavigated || mpVid === vid) {
      if (!title) {
        const h1 = document.querySelector('ytd-watch-metadata h1, #title h1');
        if (h1 && h1.textContent) title = h1.textContent.trim();
      }
      if (!author) {
        const ch = document.querySelector('ytd-watch-metadata ytd-channel-name a, #owner ytd-channel-name a');
        if (ch && ch.textContent) author = ch.textContent.trim();
      }
    }
    if (title || author) {
      cachedMetaVid = vid;
      if (title) cachedTitle = title;
      if (author) cachedAuthor = author;
    }
    return { title: cachedTitle || title, author: cachedAuthor || author };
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
    lastPushedSig = '';
    try {
      switch (cmd) {
        case 'setFade':
          fadeEnabled = !!Number(arg);
          break;
        case 'play':
          userPaused = false;
          autoPlayTries = 0;
          lastPlayTryAt = 0;
          eofStallSince = 0;
          eofStallPos = -1;
          clearFade();
          if (lastEndedFor && lastEndedFor === lastVid) {
            lastEndedFor = '';
            const nearEndVideo = video && Number.isFinite(video.duration) && video.duration >= 10 && video.currentTime >= video.duration - 2.0;
            const nearEndContent = lastContentDur >= 10 && lastContentTime >= lastContentDur - 2.0;
            if (video && (nearEndVideo || nearEndContent)) {
              lastContentTime = 0;
              lastContentAt = Date.now();
              userSeekGraceUntil = Date.now() + 3500;
              try {
                if (mp && typeof mp.seekTo === 'function') mp.seekTo(0, true);
                else video.currentTime = 0;
              } catch (e) {}
            }
          }
          if (fadeEnabled && !desiredMuted && desiredVol > 0 && video && video.paused) {
            try {
              video.volume = 0;
              video.muted = false;
              if (mp && typeof mp.setVolume === 'function') mp.setVolume(0);
              if (mp && typeof mp.unMute === 'function') mp.unMute();
            } catch (e) {}
            if (mp && typeof mp.playVideo === 'function') mp.playVideo();
            video.play().then(function () {
              startFade(video, mp, 0, desiredVol, 360, function () {
                lastAppliedVol = desiredVol;
                lastAppliedMuted = false;
              });
            }).catch(function () {});
          } else {
            lastAppliedVol = -1;
            applyVolume(video, mp);
            if (mp && typeof mp.playVideo === 'function') mp.playVideo();
            if (video && video.paused) video.play().catch(function () {});
          }
          break;
        case 'pause':
          userPaused = true;
          eofStallSince = 0;
          eofStallPos = -1;
          clearFade();
          if (fadeEnabled && !desiredMuted && desiredVol > 0 && video && !video.paused) {
            const startV = Math.round(Math.max(0, Math.min(1, video.volume)) * 100);
            startFade(video, mp, startV > 0 ? startV : desiredVol, 0, 260, function () {
              try {
                if (mp && typeof mp.pauseVideo === 'function') mp.pauseVideo();
                if (video && !video.paused) video.pause();
              } catch (e) {}
              lastAppliedVol = -1;
            });
          } else {
            if (mp && typeof mp.pauseVideo === 'function') mp.pauseVideo();
            if (video && !video.paused) video.pause();
          }
          break;
        case 'seekTo': {
          const sec = Math.max(0, Number(arg) || 0);
          lastEndedFor = '';
          eofStallSince = 0;
          eofStallPos = -1;
          lastContentTime = sec;
          lastContentAt = Date.now();
          adResumeTarget = 0;
          adResumeAttempts = 0;
          userSeekGraceUntil = Date.now() + 3500;
          if (mp && typeof mp.seekTo === 'function') mp.seekTo(sec, true);
          else if (video) video.currentTime = sec;
          break;
        }
        case 'setVolume':
          clearFade();
          desiredVol = Math.max(0, Math.min(100, Number(arg) || 0));
          lastAppliedVol = -1;
          applyVolume(video, mp);
          break;
        case 'mute':
          clearFade();
          desiredMuted = true;
          lastAppliedMuted = null;
          applyVolume(video, mp);
          break;
        case 'unMute':
          clearFade();
          desiredMuted = false;
          lastAppliedMuted = null;
          applyVolume(video, mp);
          break;
      case 'stop':
          userPaused = true;
          eofStallSince = 0;
          eofStallPos = -1;
          clearFade();
          clearSpaFallback();
          if (mp && typeof mp.stopVideo === 'function') mp.stopVideo();
          if (video) video.pause();
          break;
      }
    } catch (e) {}
  };

  window.__rpYtLoad = function (vid, start, vol, muted, fallbackUrl, fade) {
    try {
      clearFade();
      clearSpaFallback();
      const targetVid = String(vid || '').trim();
      if (!targetVid) return;
      const startSec = Math.max(0, Math.floor(Number(start) || 0));
      desiredVol = Math.max(0, Math.min(100, Number(vol) || 0));
      desiredMuted = !!muted;
      if (fade !== undefined && fade !== null) fadeEnabled = !!fade;
      userPaused = false;

      const video = document.querySelector('video.html5-main-video');
      if (video) {
        try {
          video.muted = true;
          video.pause();
        } catch (e) {}
      }

      const mp = document.getElementById('movie_player');
      if (mp && typeof mp.loadVideoById === 'function') {
        lastVid = targetVid;
        pendingStart = 0;
        appliedStartFor = targetVid;
        playedOnceFor = '';
        autoPlayTries = 0;
        lastPlayTryAt = 0;
        lastPlayErr = '';
        wasAdShowing = false;
        lastAdPlayTryAt = 0;
        lastSkipClickAt = 0;
        lastEndedFor = '';
        eofStallSince = 0;
        eofStallPos = -1;
        spaNavigated = true;
        lastContentTime = startSec;
        lastContentDur = 0;
        lastContentAt = 0;
        adResumeTarget = 0;
        adResumeAttempts = 0;
        userSeekGraceUntil = Date.now() + 3500;
        rewindGuardCooldownUntil = 0;
        rewindFixCount = 0;
        spaStartSec = startSec;
        cachedMetaVid = '';
        cachedTitle = '';
        cachedAuthor = '';
        lastAppliedVol = -1;
        lastAppliedMuted = null;
        lastPushedSig = '';
        try {
          history.replaceState(null, '', '/watch?v=' + encodeURIComponent(targetVid));
        } catch (e) {}
        mp.loadVideoById({ videoId: targetVid, startSeconds: startSec, suggestedQuality: 'tiny' });
        pushState({
          v: targetVid, t: 0, d: 0, st: 'loading', title: '', author: '', login: false,
          rs: 0, ns: 0, p: 1, ms: -1, ad: 0, hid: document.hidden ? 1 : 0, err: 0, pe: '',
          adp: adPrunedCount, ads: adSkippedCount, rw: rewindFixCount
        });
        spaFallbackTimer = setTimeout(function () {
          spaFallbackTimer = null;
          if (currentVideoId() !== targetVid || playedOnceFor === targetVid) return;
          const curMp = document.getElementById('movie_player');
          const curAd = !!(curMp && curMp.classList && (curMp.classList.contains('ad-showing') || curMp.classList.contains('ad-interrupting')));
          const curV = document.querySelector('video.html5-main-video');
          if (curAd || (curV && curV.readyState >= 2 && !curV.paused) || (curV && curV.currentTime > startSec + 0.5)) return;
          if (fallbackUrl) location.replace(String(fallbackUrl));
        }, 5000);
        return;
      }

      if (fallbackUrl) location.replace(String(fallbackUrl));
    } catch (e) {
      if (fallbackUrl) location.replace(String(fallbackUrl));
    }
  };

  parseHash();
  window.addEventListener('hashchange', parseHash);

  function tick() {
    let nextDelay = 1000;
    try {
      const vid = currentVideoId();
      if (!vid) {
        syncLiteMode(false);
        nextDelay = 2000;
        return;
      }

      syncLiteMode(true);

      if (vid !== lastVid) {
        clearSpaFallback();
        lastVid = vid;
        userPaused = false;
        appliedStartFor = '';
        playedOnceFor = '';
        autoPlayTries = 0;
        lastPlayTryAt = 0;
        lastPlayErr = '';
        wasAdShowing = false;
        lastAdPlayTryAt = 0;
        lastSkipClickAt = 0;
        lastEndedFor = '';
        eofStallSince = 0;
        eofStallPos = -1;
        lastContentTime = 0;
        lastContentDur = 0;
        lastContentAt = 0;
        adResumeTarget = 0;
        adResumeAttempts = 0;
        userSeekGraceUntil = Date.now() + 3500;
        rewindGuardCooldownUntil = 0;
        rewindFixCount = 0;
        spaStartSec = 0;
        cachedMetaVid = '';
        cachedTitle = '';
        cachedAuthor = '';
        lastAppliedVol = -1;
        lastAppliedMuted = null;
        lastPushedSig = '';
        parseHash();
      }

      const mp = document.getElementById('movie_player');
      const video = document.querySelector('video.html5-main-video');
      const adShowing = !!(mp && mp.classList && (mp.classList.contains('ad-showing') || mp.classList.contains('ad-interrupting')));
      const pDiag = extractPlayabilityDiag(vid);
      const needLogin = !adShowing && detectLoginRequired(video, vid);
      const hid = document.hidden ? 1 : 0;

      let mpState = -9;
      let mpVid = '';
      let isLive = false;
      try {
        if (mp && typeof mp.getPlayerState === 'function') mpState = Number(mp.getPlayerState());
        if (mp && typeof mp.getVideoData === 'function') {
          const vd = mp.getVideoData();
          if (vd && vd.video_id) mpVid = String(vd.video_id);
          if (vd && vd.isLive) isLive = true;
        }
      } catch (e) {}

      // SPA 切歌过渡保护：movie_player 仍持有旧曲 ID 时强制报 loading，绝不闪烁旧进度/旧状态
      if (!adShowing && mpVid && mpVid !== vid) {
        pushState({
          v: vid, t: 0, d: 0, st: 'loading', title: '', author: '', login: false,
          rs: 0, ns: 0, p: 1, ms: mpState, ad: 0, hid: hid, err: 0, pe: '',
          adp: adPrunedCount, ads: adSkippedCount
        });
        nextDelay = 350;
        return;
      }

      if (lastEndedFor === vid) {
        nextDelay = 2000;
        return;
      }

      if (needLogin) {
        const sig = [vid, 'error', 0, 0, 1, 0, 0, 1, mpState, pDiag.status, pDiag.reason].join('|');
        if (sig !== lastPushedSig) {
          lastPushedSig = sig;
          pushState({
            v: vid, t: 0, d: 0, st: 'error', title: '', author: '', login: true,
            rs: 0, ns: 0, p: 1, ms: mpState, ad: 0, hid: hid, err: 0, pe: lastPlayErr,
            adp: adPrunedCount, ads: adSkippedCount, ps: pDiag.status, psr: pDiag.reason
          });
        }
        nextDelay = 2000;
        return;
      }

      if (!video) {
        pushState({
          v: vid, t: 0, d: 0, st: 'loading', title: '', author: '', login: false,
          rs: 0, ns: 0, p: 1, ms: mpState, ad: adShowing ? 1 : 0, hid: hid, err: 0, pe: lastPlayErr,
          adp: adPrunedCount, ads: adSkippedCount, rw: rewindFixCount
        });
        nextDelay = 500;
        return;
      }

      const now = Date.now();
      let cur = Number.isFinite(video.currentTime) ? video.currentTime : 0;
      let dur = 0;
      if (!adShowing && !isLive) {
        if (Number.isFinite(video.duration) && video.duration > 0) {
          dur = video.duration;
        } else {
          try {
            if (mp && typeof mp.getDuration === 'function') {
              const md = Number(mp.getDuration());
              if (Number.isFinite(md) && md > 0) dur = md;
            }
          } catch (e) {}
        }
      }

      if (!wasAdShowing && adShowing) {
        if (playedOnceFor === vid && !isLive && lastContentTime >= 3 && (lastContentDur <= 0 || lastContentTime < lastContentDur - 3)) {
          adResumeTarget = lastContentTime;
          adResumeAttempts = 0;
        }
      }

      // 安全不变量：非广告状态下始终恢复 1x 常速播放，防止正片被倍速
      if (!adShowing) {
        if (video.playbackRate !== 1) {
          try { video.playbackRate = 1; } catch (e) {}
        }
        try {
          const enforcement = document.querySelector('ytd-enforcement-message-view-model');
          if (enforcement) {
            const dlg = enforcement.closest('tp-yt-paper-dialog') || enforcement;
            dlg.remove();
            if (!userPaused && video.paused) {
              if (mp && typeof mp.playVideo === 'function') mp.playVideo();
              const rp = video.play();
              if (rp && typeof rp.catch === 'function') rp.catch(function () {});
            }
          }
        } catch (e) {}
      }

      if (wasAdShowing && !adShowing) {
        autoPlayTries = 0;
        lastPlayTryAt = 0;
        lastAppliedMuted = null;
        lastAppliedVol = -1;
        applyVolume(video, mp);
      } else if (!adShowing) {
        applyVolume(video, mp);
      }
      wasAdShowing = adShowing;

      if (!adShowing && pendingStart >= 3 && appliedStartFor !== vid && video.readyState >= 1) {
        appliedStartFor = vid;
        lastContentTime = pendingStart;
        lastContentAt = now;
        userSeekGraceUntil = now + 3500;
        try {
          if (mp && typeof mp.seekTo === 'function') mp.seekTo(pendingStart, true);
          else video.currentTime = pendingStart;
        } catch (e) {}
        pendingStart = 0;
      }

      if (adShowing) {
        clearFade();
        clearSpaFallback();
      }

      if (!adShowing && !video.paused && cur > spaStartSec + 0.5) {
        clearSpaFallback();
      }

      if (!video.paused && video.readyState >= 2 && mpState !== 3) {
        playedOnceFor = vid;
        clearSpaFallback();
      }

      const effDur = dur > 0 ? dur : lastContentDur;
      const postRollAdEnded =
        adShowing &&
        !isLive &&
        playedOnceFor === vid &&
        lastContentDur >= 10 &&
        lastContentTime >= lastContentDur - 2.0;

      // 第二层兜底：若仍有贴片广告漏网，立即静音 + 跳尾 + 16x 加速 + 200ms 抢点跳过按钮
      if (adShowing && !postRollAdEnded) {
        try {
          if (!video.muted) video.muted = true;
          const looksLikeMainVideo =
            lastContentDur > 0 &&
            Math.abs(video.duration - lastContentDur) <= 1.5 &&
            lastContentTime > 5 &&
            Math.abs(video.currentTime - lastContentTime) < 20;
          if (!looksLikeMainVideo && Number.isFinite(video.duration) && video.duration > 0 && video.duration < 600) {
            if (video.currentTime < video.duration - 0.1) {
              video.currentTime = video.duration;
              adSkippedCount += 1;
            }
          }
          if (video.playbackRate !== 16) {
            video.playbackRate = 16;
          }
          if (now - lastSkipClickAt >= 200) {
            const skipBtn = document.querySelector(
              '.ytp-skip-ad-button, .ytp-ad-skip-button, .ytp-ad-skip-button-modern, button[id^="skip-button"]'
            );
            if (skipBtn) {
              lastSkipClickAt = now;
              adSkippedCount += 1;
              skipBtn.click();
            }
          }
        } catch (e) {}
        if (!userPaused && video.paused && !video.ended && now - lastAdPlayTryAt >= 800) {
          lastAdPlayTryAt = now;
          try {
            if (mp && typeof mp.playVideo === 'function') mp.playVideo();
            const ap = video.play();
            if (ap && typeof ap.catch === 'function') ap.catch(function () {});
          } catch (e) {}
        }
      } else if (!adShowing && !userPaused && playedOnceFor !== vid && !video.ended && video.paused && autoPlayTries < 25 && now - lastPlayTryAt >= 800) {
        autoPlayTries += 1;
        lastPlayTryAt = now;
        try {
          if (mp && typeof mp.playVideo === 'function') mp.playVideo();
          const p = video.play();
          if (p && typeof p.catch === 'function') {
            p.catch(function (err) {
              lastPlayErr = String((err && err.name) || err || '');
            });
          }
          if (autoPlayTries >= 3 && video.paused && video.readyState === 0) {
            const btn = document.querySelector('.ytp-large-play-button');
            if (btn && btn.offsetParent !== null) btn.click();
          }
        } catch (e) {
          lastPlayErr = String((e && e.name) || e || '');
        }
      }

      if (video.ended) {
        adResumeTarget = 0;
        adResumeAttempts = 0;
      }

      let didRecoverRewind = false;
      if (!adShowing && !isLive && adResumeTarget >= 3 && !video.ended && video.readyState >= 1) {
        const clampedTarget = dur > 0 ? Math.min(adResumeTarget, Math.max(0, dur - 1)) : adResumeTarget;
        if (cur < clampedTarget - 1.5 && adResumeAttempts < 2) {
          adResumeAttempts += 1;
          rewindFixCount += 1;
          try {
            if (mp && typeof mp.seekTo === 'function') mp.seekTo(clampedTarget, true);
            else video.currentTime = clampedTarget;
          } catch (e) {}
          cur = clampedTarget;
          lastContentTime = clampedTarget;
          lastContentAt = now;
          userSeekGraceUntil = now + 2500;
          rewindGuardCooldownUntil = now + 8000;
          didRecoverRewind = true;
        } else if (cur >= clampedTarget - 1.5 || adResumeAttempts >= 2) {
          adResumeTarget = 0;
          adResumeAttempts = 0;
        }
      }

      if (!adShowing && !isLive && playedOnceFor === vid && !userPaused && !video.ended && adResumeTarget === 0 && !didRecoverRewind) {
        if (
          now > userSeekGraceUntil &&
          now > rewindGuardCooldownUntil &&
          video.readyState >= 2 &&
          lastContentTime >= 5 &&
          lastContentAt > 0 &&
          (now - lastContentAt) <= 120000 &&
          (dur <= 0 || lastContentTime < dur - 3)
        ) {
          const rewindDelta = lastContentTime - cur;
          if (rewindDelta >= 2.5 && rewindDelta <= 30) {
            const target = dur > 0 ? Math.min(lastContentTime, Math.max(0, dur - 1)) : lastContentTime;
            rewindFixCount += 1;
            try {
              if (mp && typeof mp.seekTo === 'function') mp.seekTo(target, true);
              else video.currentTime = target;
            } catch (e) {}
            cur = target;
            lastContentTime = target;
            lastContentAt = now;
            userSeekGraceUntil = now + 2500;
            rewindGuardCooldownUntil = now + 8000;
            didRecoverRewind = true;
          }
        }
      }

      if (!adShowing && !isLive && !didRecoverRewind && !video.paused && video.readyState >= 2 && mpState !== 3 && adResumeTarget === 0) {
        if (cur > 0) {
          lastContentTime = cur;
          lastContentAt = now;
        }
        if (dur > 0) {
          lastContentDur = dur;
        }
      }

      const mpEnded =
        !adShowing &&
        !isLive &&
        playedOnceFor === vid &&
        mpState === 0 &&
        ((effDur > 0 && cur >= effDur - 3.0) || now > userSeekGraceUntil);
      const naturalEnded = !adShowing && (video.ended || mpEnded);

      let eofStallEnded = false;
      if (
        !adShowing &&
        !isLive &&
        playedOnceFor === vid &&
        !userPaused &&
        !naturalEnded &&
        !postRollAdEnded &&
        effDur >= 10 &&
        cur >= effDur - 2.0
      ) {
        if (eofStallSince === 0 || Math.abs(cur - eofStallPos) >= 0.15) {
          eofStallSince = now;
          eofStallPos = cur;
        } else if (now - eofStallSince >= 2500) {
          eofStallEnded = true;
        }
      } else {
        eofStallSince = 0;
        eofStallPos = -1;
      }

      let st = 'loading';
      let eofTag = 0;
      if (naturalEnded || postRollAdEnded || eofStallEnded) {
        st = 'ended';
        eofTag = video.ended ? 0 : (postRollAdEnded ? 2 : (eofStallEnded ? 3 : 1));
        lastEndedFor = vid;
        adResumeTarget = 0;
        adResumeAttempts = 0;
        eofStallSince = 0;
        eofStallPos = -1;
        if (postRollAdEnded || eofStallEnded) {
          try {
            if (mp && typeof mp.pauseVideo === 'function') mp.pauseVideo();
            if (video && !video.paused) video.pause();
          } catch (e) {}
        }
      } else if (adShowing) {
        st = 'loading';
      } else if (!video.paused && video.readyState >= 2 && mpState !== 3) {
        st = 'playing';
      } else if (userPaused || (playedOnceFor === vid && video.paused && video.readyState >= 2)) {
        st = 'paused';
      } else {
        st = 'loading';
      }

      const rs = Number(video.readyState) || 0;
      const pFlag = video.paused ? 1 : 0;
      const adFlag = adShowing && st !== 'ended' ? 1 : 0;
      const sig = [vid, st, Math.floor(cur), Math.floor(dur), 0, adFlag, rs, pFlag, mpState, rewindFixCount, eofTag].join('|');

      if ((st === 'paused' || st === 'ended') && sig === lastPushedSig) {
        nextDelay = 2000;
        return;
      }
      lastPushedSig = sig;

      const meta = extractTitleAuthor(mp, vid, mpVid);
      pushState({
        v: vid,
        t: st === 'ended' ? (effDur > 0 ? effDur : cur) : (adShowing ? (playedOnceFor === vid && lastContentTime > 0 ? lastContentTime : 0) : (didRecoverRewind ? lastContentTime : cur)),
        d: st === 'ended' ? effDur : (adShowing ? (playedOnceFor === vid && lastContentDur > 0 ? lastContentDur : 0) : effDur),
        st: st,
        title: adShowing && st !== 'ended' ? '' : meta.title,
        author: adShowing && st !== 'ended' ? '' : meta.author,
        login: false,
        rs: rs,
        ns: Number(video.networkState) || 0,
        p: pFlag,
        ms: mpState,
        ad: adFlag,
        hid: hid,
        err: video.error ? Number(video.error.code) || 0 : 0,
        pe: lastPlayErr,
        adp: adPrunedCount,
        ads: adSkippedCount,
        rw: rewindFixCount,
        eof: eofTag,
        ps: pDiag.status,
        psr: pDiag.reason
      });

      if (adShowing) nextDelay = 150;
      else if (st === 'loading') nextDelay = 500;
      else if (st === 'playing') nextDelay = 1000;
      else nextDelay = 2000;
    } finally {
      setTimeout(tick, nextDelay);
    }
  }

  setTimeout(tick, 400);
})();
"#;

fn guard_panel_blur_for_engine(app: &AppHandle, duration_ms: u64) -> bool {
    let panel_visible = app
        .get_webview_window("panel")
        .and_then(|p| p.is_visible().ok())
        .unwrap_or(false);
    if panel_visible {
        if let Some(st) = app.try_state::<crate::AppState>() {
            let until = crate::window::now_ms().saturating_add(duration_ms);
            st.suppress_panel_blur_until_ms
                .fetch_max(until, Ordering::SeqCst);
        }
    }
    panel_visible
}

fn restore_panel_focus_if_needed(app: &AppHandle, panel_was_visible: bool) {
    if !panel_was_visible {
        return;
    }
    if let Some(panel) = app.get_webview_window("panel") {
        if panel.is_visible().unwrap_or(false) && !panel.is_focused().unwrap_or(false) {
            let _ = panel.set_focus();
        }
    }
}

fn build_hidden_window(app: &AppHandle, initial_url: &str) -> Result<WebviewWindow, String> {
    if let Some(win) = app.get_webview_window(WINDOW_LABEL) {
        return Ok(win);
    }
    let parsed: Url = initial_url
        .parse()
        .map_err(|e| format!("解析 YouTube URL 失败: {}", e))?;

    let panel_was_visible = guard_panel_blur_for_engine(app, 900);
    let start_visible = initial_url != "about:blank";
    let last_state = std::sync::Arc::new(std::sync::Mutex::new(String::new()));
    // 始终以 visible(false) 创建，杜绝多屏/DPI 夹紧导致 160x90 引擎窗闪现到主屏
    let builder = crate::window::apply_platform_webview_args(
        WebviewWindowBuilder::new(app, WINDOW_LABEL, WebviewUrl::External(parsed))
            .title("柴音音播放引擎")
            .inner_size(PARK_W, PARK_H)
            .position(PARK_X as f64, PARK_Y as f64)
            .decorations(false)
            .skip_taskbar(true)
            .focusable(false)
            .visible(false),
    )
    .initialization_script(YT_WEB_BRIDGE_JS)
    .on_document_title_changed(move |win, title| {
        if let Some(json_str) = title.strip_prefix(TITLE_PREFIX) {
            if let Ok(val) = serde_json::from_str::<serde_json::Value>(json_str) {
                let st = val.get("st").and_then(|x| x.as_str()).unwrap_or("");
                let login = val.get("login").and_then(|x| x.as_bool()).unwrap_or(false);
                let vid = val.get("v").and_then(|x| x.as_str()).unwrap_or("");
                let pg = val.get("pg").and_then(|x| x.as_i64()).unwrap_or(0);
                let rs = val.get("rs").and_then(|x| x.as_i64()).unwrap_or(-1);
                let ns = val.get("ns").and_then(|x| x.as_i64()).unwrap_or(-1);
                let p = val.get("p").and_then(|x| x.as_i64()).unwrap_or(-1);
                let ms = val.get("ms").and_then(|x| x.as_i64()).unwrap_or(-9);
                let ad = val.get("ad").and_then(|x| x.as_i64()).unwrap_or(0);
                let hid = val.get("hid").and_then(|x| x.as_i64()).unwrap_or(-1);
                let err = val.get("err").and_then(|x| x.as_i64()).unwrap_or(0);
                let pe = val.get("pe").and_then(|x| x.as_str()).unwrap_or("");
                let adp = val.get("adp").and_then(|x| x.as_i64()).unwrap_or(0);
                let ads = val.get("ads").and_then(|x| x.as_i64()).unwrap_or(0);
                let rw = val.get("rw").and_then(|x| x.as_i64()).unwrap_or(0);
                let eof = val.get("eof").and_then(|x| x.as_i64()).unwrap_or(0);
                let ps = val.get("ps").and_then(|x| x.as_str()).unwrap_or("");
                let psr = val.get("psr").and_then(|x| x.as_str()).unwrap_or("");
                let key = format!("{}:{}:{}:{}:{}:{}:{}:{}:{}:{}:{}:{}:{}", vid, pg, st, login, rs, p, ms, ad, err, rw, eof, ps, psr);
                if let Ok(mut guard) = last_state.lock() {
                    if *guard != key {
                        *guard = key;
                        crate::diag::log(
                            "yt_web",
                            &format!(
                                "state vid={} pg={} st={} login={} rs={} ns={} paused={} mp={} ad={} hid={} err={} pe={} adp={} ads={} rw={} eof={} ps={} psr={}",
                                vid, pg, st, login, rs, ns, p, ms, ad, hid, err, pe, adp, ads, rw, eof, ps, psr
                            ),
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
    let _ = win.set_ignore_cursor_events(true);
    if start_visible {
        park_background(&win);
    }
    restore_panel_focus_if_needed(app, panel_was_visible);
    crate::diag::log(
        "yt_web",
        if start_visible {
            "created stealth offscreen yt_web window"
        } else {
            "created suspended yt_web window"
        },
    );
    Ok(win)
}

/// 停止播放后立即销毁 `yt_web` 窗口，彻底回收 WebView2 渲染进程内存与 CPU
pub fn destroy_player_window(win: &WebviewWindow) {
    let app = win.app_handle().clone();
    let panel_was_visible = guard_panel_blur_for_engine(&app, 500);
    let _ = win.destroy();
    restore_panel_focus_if_needed(&app, panel_was_visible);
    crate::diag::log("yt_web", "destroyed yt_web window to reclaim memory");
}

/// 将 `yt_web` 设为全透明穿透工具窗并停靠在所有显示器之外，保持 `visible(true)` 以防 WebView2 `SW_HIDE` 挂起媒体解码
pub fn park_background(win: &WebviewWindow) {
    let app = win.app_handle().clone();
    let panel_was_visible = guard_panel_blur_for_engine(&app, 900);
    let _ = win.set_decorations(false);
    let _ = win.set_skip_taskbar(true);
    let _ = win.set_focusable(false);
    let _ = win.set_ignore_cursor_events(true);
    let (px, py) = compute_offscreen_park_pos(win);
    let _ = win.set_size(LogicalSize::new(PARK_W, PARK_H));
    let _ = win.set_position(PhysicalPosition::new(px, py));
    #[cfg(windows)]
    {
        win32_stealth::apply_stealth_style(win, px, py, PARK_W as i32, PARK_H as i32);
        win32_stealth::show_stealth_no_activate(win, px, py, PARK_W as i32, PARK_H as i32);
        win32_stealth::reassert_offscreen(win, px, py, PARK_W as i32, PARK_H as i32);
    }
    #[cfg(not(windows))]
    let _ = win.show();
    restore_panel_focus_if_needed(&app, panel_was_visible);
    crate::diag::log(
        "yt_web",
        &format!(
            "parked yt_web offscreen target=({},{}) actual={:?}",
            px,
            py,
            win.outer_position().ok()
        ),
    );
}

pub fn load_video(
    app: &AppHandle,
    source: &str,
    video_id: &str,
    start_seconds: u64,
    volume: u8,
    muted: bool,
    page: u32,
    enable_fade: bool,
) -> Result<(), String> {
    let fade_flag = if enable_fade { 1 } else { 0 };
    let is_bili = source == "bilibili" || crate::bilibili::is_bvid(video_id);
    if is_bili {
        let page_num = page.max(1);
        let url_str = if page_num > 1 {
            format!(
                "https://www.bilibili.com/video/{}/?p={}#rpvol={}&rpmute={}&rpstart={}&rpfade={}",
                urlencoding::encode(video_id),
                page_num,
                volume.min(100),
                if muted { 1 } else { 0 },
                start_seconds,
                fade_flag
            )
        } else {
            format!(
                "https://www.bilibili.com/video/{}/#rpvol={}&rpmute={}&rpstart={}&rpfade={}",
                urlencoding::encode(video_id),
                volume.min(100),
                if muted { 1 } else { 0 },
                start_seconds,
                fade_flag
            )
        };
        let win = build_hidden_window(app, &url_str)?;
        if !win.is_visible().unwrap_or(false)
            || win.is_minimized().unwrap_or(false)
            || is_window_inside_any_monitor(&win)
        {
            let _ = win.unminimize();
            park_background(&win);
        }
        let same_bili_ep = win
            .url()
            .ok()
            .map(|u| {
                let s = u.as_str();
                if !s.contains(&format!("/video/{}", video_id)) {
                    return false;
                }
                let cur_p = u
                    .query_pairs()
                    .find(|(k, _)| k == "p")
                    .and_then(|(_, v)| v.parse::<u32>().ok())
                    .unwrap_or(1);
                cur_p == page_num
            })
            .unwrap_or(false);
        if same_bili_ep {
            let mute_cmd = if muted { "mute" } else { "unMute" };
            let script = format!(
                "if (window.__rpYtCmd) {{ window.__rpYtCmd('setFade', {}); window.__rpYtCmd('setVolume', {}); window.__rpYtCmd('{}'); window.__rpYtCmd('seekTo', {}); window.__rpYtCmd('play'); }}",
                fade_flag,
                volume.min(100),
                mute_cmd,
                start_seconds
            );
            let _ = win.eval(&script);
            crate::diag::log(
                "yt_web",
                &format!(
                    "load_video(bili-reuse) vid={} p={} start={} vol={} muted={}",
                    video_id, page_num, start_seconds, volume, muted
                ),
            );
            return Ok(());
        }
        let parsed: Url = url_str
            .parse()
            .map_err(|e| format!("解析 B站 URL 失败: {}", e))?;
        win.navigate(parsed)
            .map_err(|e| format!("导航 B站 播放页失败: {}", e))?;
        crate::diag::log(
            "yt_web",
            &format!(
                "load_video(bili) vid={} p={} start={} vol={} muted={}",
                video_id, page_num, start_seconds, volume, muted
            ),
        );
        return Ok(());
    }

    let url_str = format!(
        "https://www.youtube.com/watch?v={}#rpvol={}&rpmute={}&rpstart={}&rpfade={}",
        urlencoding::encode(video_id),
        volume.min(100),
        if muted { 1 } else { 0 },
        start_seconds,
        fade_flag
    );
    let win = build_hidden_window(app, &url_str)?;
    if !win.is_visible().unwrap_or(false)
        || win.is_minimized().unwrap_or(false)
        || is_window_inside_any_monitor(&win)
    {
        let _ = win.unminimize();
        park_background(&win);
    }
    let on_watch = win
        .url()
        .map(|u| u.as_str().contains("youtube.com/watch"))
        .unwrap_or(false);
    if on_watch {
        let script = format!(
            "if (window.__rpYtLoad) {{ window.__rpYtLoad({}, {}, {}, {}, {}, {}); }} else {{ location.replace({}); }}",
            serde_json::to_string(video_id).unwrap_or_else(|_| "\"\"".to_string()),
            start_seconds,
            volume.min(100),
            if muted { "true" } else { "false" },
            serde_json::to_string(&url_str).unwrap_or_else(|_| "\"\"".to_string()),
            if enable_fade { "true" } else { "false" },
            serde_json::to_string(&url_str).unwrap_or_else(|_| "\"\"".to_string()),
        );
        win.eval(&script)
            .map_err(|e| format!("SPA 切歌失败: {}", e))?;
        crate::diag::log(
            "yt_web",
            &format!(
                "load_video(spa) vid={} start={} vol={} muted={}",
                video_id, start_seconds, volume, muted
            ),
        );
    } else {
        let parsed: Url = url_str
            .parse()
            .map_err(|e| format!("解析 YouTube URL 失败: {}", e))?;
        win.navigate(parsed)
            .map_err(|e| format!("导航 YouTube 播放页失败: {}", e))?;
        crate::diag::log(
            "yt_web",
            &format!(
                "load_video(nav) vid={} start={} vol={} muted={}",
                video_id, start_seconds, volume, muted
            ),
        );
    }
    Ok(())
}

pub fn send_cmd(app: &AppHandle, cmd: &str, arg: Option<f64>) -> Result<(), String> {
    let Some(win) = app.get_webview_window(WINDOW_LABEL) else {
        return Ok(());
    };
    if cmd == "stop" {
        let _ = win.eval("window.__rpYtCmd && window.__rpYtCmd('stop');");
        destroy_player_window(&win);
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

fn open_auth_window(app: &AppHandle, url_str: &str, title: &str) -> Result<(), String> {
    let parsed: Url = url_str
        .parse()
        .map_err(|e| format!("解析登录 URL 失败: {}", e))?;
    if let Some(win) = app.get_webview_window(AUTH_WINDOW_LABEL) {
        let _ = win.set_title(title);
        let _ = win.navigate(parsed);
        let _ = win.unminimize();
        let _ = win.show();
        let _ = win.set_focus();
        crate::diag::log("auth_web", &format!("reused auth window: {}", url_str));
        return Ok(());
    }
    let builder = crate::window::apply_platform_webview_args(
        WebviewWindowBuilder::new(app, AUTH_WINDOW_LABEL, WebviewUrl::External(parsed))
            .title(title)
            .inner_size(960.0, 680.0)
            .center()
            .decorations(true)
            .skip_taskbar(false)
            .visible(true),
    );
    let win = builder
        .build()
        .map_err(|e| format!("创建登录窗口失败: {}", e))?;
    let _ = win.set_focus();
    crate::diag::log("auth_web", &format!("opened standalone auth window: {}", url_str));
    Ok(())
}

pub fn open_login_window(app: &AppHandle) -> Result<(), String> {
    open_auth_window(app, "https://www.youtube.com", "登录 YouTube 账号")
}

pub fn open_bilibili_login(app: &AppHandle) -> Result<(), String> {
    open_auth_window(app, "https://www.bilibili.com", "登录哔哩哔哩账号")
}

#[cfg(test)]
mod tests {
    use super::YT_WEB_BRIDGE_JS;

    #[test]
    fn youtube_bridge_avoids_destructive_ad_json_mutation_and_keeps_skip_fallback() {
        assert!(!YT_WEB_BRIDGE_JS.contains("JSON.parse ="));
        assert!(!YT_WEB_BRIDGE_JS.contains("Response.prototype.json ="));
        assert!(!YT_WEB_BRIDGE_JS.contains("adBreakHeartbeatParams"));
        assert!(YT_WEB_BRIDGE_JS.contains("ad-showing"));
        assert!(YT_WEB_BRIDGE_JS.contains(".ytp-skip-ad-button"));
    }

    #[test]
    fn youtube_bridge_detects_japanese_login_and_playability_status() {
        assert!(YT_WEB_BRIDGE_JS.contains("ログイン"));
        assert!(YT_WEB_BRIDGE_JS.contains("playabilityStatus"));
    }

    #[test]
    fn youtube_bridge_avoids_mid_playback_quality_switch_and_recovers_rewinds() {
        assert!(!YT_WEB_BRIDGE_JS.contains("setPlaybackQuality("));
        assert!(!YT_WEB_BRIDGE_JS.contains("setPlaybackQualityRange("));
        assert!(YT_WEB_BRIDGE_JS.contains("yt-player-quality"));
        assert!(YT_WEB_BRIDGE_JS.contains("suggestedQuality: 'tiny'"));
        assert!(YT_WEB_BRIDGE_JS.contains("adResumeTarget"));
        assert!(YT_WEB_BRIDGE_JS.contains("rewindGuardCooldownUntil"));
        assert!(YT_WEB_BRIDGE_JS.contains("looksLikeMainVideo"));
    }

    #[test]
    fn youtube_bridge_handles_mpstate_ended_postroll_ad_and_eof_stall() {
        assert!(YT_WEB_BRIDGE_JS.contains("mpState === 0"));
        assert!(YT_WEB_BRIDGE_JS.contains("postRollAdEnded"));
        assert!(YT_WEB_BRIDGE_JS.contains("eofStallSince"));
    }
}
