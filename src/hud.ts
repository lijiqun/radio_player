import './styles/themes.css';
import './styles/pet.css';
import { listen, emit } from '@tauri-apps/api/event';
import { ipc } from './services/ipc';
import type { PlaybackSnapshot } from './types/models';
import { ICON_MUSIC, ICON_NEXT, ICON_PAUSE, ICON_PLAY } from './utils/icons';

let hoveringHud = false;
let hudVisible = true;
let latestSnap: PlaybackSnapshot | null = null;
let lastTitle = '';
let lastPlayingIcon = false;
let activeTheme = 'dark';

window.addEventListener('error', (ev) => {
  void ipc.logFrontendDiag('hud', `error: ${ev.message || String(ev.error || 'unknown')}`);
});
window.addEventListener('unhandledrejection', (ev) => {
  void ipc.logFrontendDiag('hud', `unhandledrejection: ${String(ev.reason)}`);
});
document.addEventListener('contextmenu', (e) => {
  e.preventDefault();
});

function applyTheme(id: string): void {
  document.documentElement.dataset.ytjTheme = id || 'dark';
}

async function fetchBootstrapWithRetry(maxAttempts = 5, delayMs = 200) {
  let lastErr: unknown;
  for (let i = 1; i <= maxAttempts; i++) {
    try {
      const [payload, snap] = await Promise.all([
        ipc.getBootstrapState(),
        ipc.getPlaybackSnapshot(),
      ]);
      return { payload, snap };
    } catch (e) {
      lastErr = e;
      void ipc.logFrontendDiag('hud', `bootstrap attempt ${i} failed: ${String(e)}`);
      if (i < maxAttempts) {
        await new Promise((r) => window.setTimeout(r, delayMs));
      }
    }
  }
  throw lastErr;
}

async function bootstrap(): Promise<void> {
  // 首帧同步渲染默认胶囊 DOM，随后水合后端状态
  applyTheme(activeTheme);
  const root = document.getElementById('hud-app');
  if (!root) {
    void ipc.logFrontendDiag('hud', '#hud-app root missing');
    return;
  }
  root.innerHTML = `
    <div class="hud-pill">
      <div class="hud-badge">${ICON_MUSIC}</div>
      <div class="hud-title-wrap"><span class="hud-title">未选择曲目</span></div>
      <button class="hud-btn hud-toggle" title="播放/暂停">${ICON_PLAY}</button>
      <button class="hud-btn hud-next" title="下一曲">${ICON_NEXT}</button>
    </div>
  `;

  const pill = root.querySelector('.hud-pill') as HTMLElement;
  const titleEl = root.querySelector('.hud-title') as HTMLElement;
  const toggleBtn = root.querySelector('.hud-toggle') as HTMLButtonElement;
  const nextBtn = root.querySelector('.hud-next') as HTMLButtonElement;

  const renderSnap = (snap: PlaybackSnapshot) => {
    let title = snap.item?.title || '未选择曲目';
    const eps = snap.episodes || [];
    if (eps.length >= 2) {
      const vid = snap.activeEpisodeVideoId || snap.item?.videoId || '';
      const pg = Math.max(1, snap.activeEpisodePage || 1);
      const curEp =
        eps.find((e) => e.videoId === vid && e.page === pg) ||
        (snap.collectionKind === 'part' ? eps.find((e) => e.page === pg) : undefined) ||
        eps.find((e) => e.videoId === vid);
      if (curEp) {
        title = `P${curEp.index} · ${curEp.title}`;
      }
    }
    if (title !== lastTitle) {
      lastTitle = title;
      titleEl.textContent = title;
      titleEl.title = title;
    }
    titleEl.classList.toggle('hud-marquee', hudVisible && title.length > 18 && snap.status === 'playing');
    const isPlayingIcon = snap.status === 'playing' || snap.status === 'loading';
    if (isPlayingIcon !== lastPlayingIcon) {
      lastPlayingIcon = isPlayingIcon;
      toggleBtn.innerHTML = isPlayingIcon ? ICON_PAUSE : ICON_PLAY;
    }
  };

  pill.addEventListener('mouseenter', () => {
    hoveringHud = true;
  });
  pill.addEventListener('mouseleave', () => {
    hoveringHud = false;
    window.setTimeout(() => {
      if (!hoveringHud) void ipc.hideHud();
    }, 240);
  });

  toggleBtn.addEventListener('click', () => {
    void emit('player:media-command', 'toggle');
  });
  nextBtn.addEventListener('click', () => {
    void emit('player:media-command', 'next');
  });

  try {
    const { payload, snap } = await fetchBootstrapWithRetry();
    activeTheme = payload.state.settings.theme || 'dark';
    applyTheme(activeTheme);
    latestSnap = snap;
    renderSnap(snap);
  } catch (e) {
    void ipc.logFrontendDiag('hud', `bootstrap failed permanently: ${String(e)}`);
  }

  await listen<boolean>('hud:visibility-changed', (ev) => {
    hudVisible = !!ev.payload;
    if (!hudVisible) {
      titleEl.classList.remove('hud-marquee');
    } else {
      if (latestSnap) renderSnap(latestSnap);
      void ipc
        .getPlaybackSnapshot()
        .then((s) => {
          latestSnap = s;
          if (hudVisible) renderSnap(s);
        })
        .catch(() => {});
    }
  });
  await listen<PlaybackSnapshot>('player:snapshot', (ev) => {
    latestSnap = ev.payload;
    if (hudVisible) renderSnap(ev.payload);
  });
  await listen('hud:request-hide', () => {
    if (!hoveringHud) void ipc.hideHud();
  });
  await listen<string>('theme:preview', (ev) => applyTheme(ev.payload));
  await listen<string>('theme:changed', (ev) => {
    activeTheme = ev.payload;
    applyTheme(activeTheme);
  });
  await listen('theme:restore-preview', () => applyTheme(activeTheme));

  void ipc.logFrontendDiag('hud', 'bootstrap ready');
}

void bootstrap();
