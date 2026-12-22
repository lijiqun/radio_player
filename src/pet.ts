import './styles/themes.css';
import './styles/pet.css';
import { listen, emit } from '@tauri-apps/api/event';
import { ChibaPet } from './components/chiba-pet';
import { DualAudioEngine } from './services/audio-engine';
import { ipc } from './services/ipc';
import {
  createDefaultPersistedState,
  type ActiveEngine,
  type Chapter,
  type PersistedState,
  type PlaybackSnapshot,
  type PlaybackStatus,
  type ToastPayload,
  type Track,
} from './types/models';
import { fmtTime } from './utils/format';

let state: PersistedState = createDefaultPersistedState();
let engine: DualAudioEngine | null = null;
let pet: ChibaPet;
let activeTheme = 'dark';
let isEdgeDocked = false;

window.addEventListener('error', (ev) => {
  void ipc.logFrontendDiag('pet', `error: ${ev.message || String(ev.error || 'unknown')}`);
});
window.addEventListener('unhandledrejection', (ev) => {
  void ipc.logFrontendDiag('pet', `unhandledrejection: ${String(ev.reason)}`);
});

async function fetchBootstrapWithRetry(maxAttempts = 5, delayMs = 200) {
  let lastErr: unknown;
  for (let i = 1; i <= maxAttempts; i++) {
    try {
      return await ipc.getBootstrapState();
    } catch (e) {
      lastErr = e;
      void ipc.logFrontendDiag('pet', `getBootstrapState attempt ${i} failed: ${String(e)}`);
      if (i < maxAttempts) {
        await new Promise((r) => window.setTimeout(r, delayMs));
      }
    }
  }
  throw lastErr;
}

let currentItem: Track | null = null;
let currentStatus: PlaybackStatus = 'idle';
let currentTime = 0;
let currentDuration = 0;
let currentEngine: ActiveEngine = 'stream';
let currentChapters: Chapter[] = [];
let muted = false;
let lastProgressSavedAt = 0;
let restoreChecked = false;
let activePlaySeq = 0;

function applyTheme(id: string): void {
  document.documentElement.dataset.ytjTheme = id || 'dark';
}

function syncVisualState(): void {
  if (isEdgeDocked) {
    pet.setState('edge-peek');
  } else {
    pet.setState(currentStatus);
  }
  const ratio = currentDuration > 0 ? currentTime / currentDuration : 0;
  pet.setProgress(ratio);
}

function buildSnapshot(): PlaybackSnapshot {
  return {
    item: currentItem,
    status: currentStatus,
    currentTime,
    duration: currentDuration,
    volume: state.settings.volume,
    muted,
    engine: currentEngine,
    chapters: currentChapters,
  };
}

let lastSnapshotPush = 0;
let lastSnapSig = '';
let lastProgressRatio = -1;
function pushSnapshot(force = false): void {
  const now = Date.now();
  const snap = buildSnapshot();
  const sig = `${snap.item?.videoId || ''}|${snap.status}|${Math.floor(snap.currentTime)}|${Math.floor(snap.duration)}|${snap.volume}|${snap.muted ? 1 : 0}|${snap.engine}|${snap.chapters.length}`;
  if (!force) {
    if (now - lastSnapshotPush < 950) return;
    if (sig === lastSnapSig) return;
  }
  lastSnapshotPush = now;
  lastSnapSig = sig;
  void ipc.syncPlaybackSnapshot(snap);
}

/** 换曲前严格按旧曲 ID 保存进度，彻底防止串键 */
function saveProgressFor(videoId: string, sec: number): void {
  const id = (videoId || '').trim();
  const s = Math.floor(sec || 0);
  if (!id || s < 3) return;
  state.progressMap[id] = s;
  void ipc.saveProgress(id, s);
}

function clearProgressFor(videoId: string): void {
  if (!videoId) return;
  delete state.progressMap[videoId];
  void ipc.saveProgress(videoId, 0);
}

function notifyToast(msg: string, level: 'info' | 'success' | 'error' = 'info'): void {
  pet.showMiniToast(msg);
  void emit('toast:notify', { msg, level } satisfies ToastPayload);
}

async function startPlayTrack(item: Track, forceIframe = false): Promise<void> {
  if (!item?.videoId) return;
  const seq = ++activePlaySeq;

  // 换曲瞬间先保存旧曲进度（使用 oldId，严禁写入新曲键）
  if (currentItem && currentItem.videoId !== item.videoId) {
    saveProgressFor(currentItem.videoId, currentTime);
  }

  currentItem = { ...item };
  currentTime = 0;
  currentDuration = 0;
  currentChapters = [];
  restoreChecked = false;
  lastProgressRatio = -1;
  currentStatus = 'loading';
  syncVisualState();
  pet.triggerBounce('♪');
  pushSnapshot(true);

  const savedSec = state.progressMap[item.videoId] || 0;
  state.lastSession = { item: currentItem, ts: Date.now() };
  void ipc.saveLastSession(currentItem, Date.now());

  // 后台并发抓取详情（章节 + 时长）
  void ipc.getVideoDetail(item.videoId).then((detail) => {
    if (seq !== activePlaySeq || currentItem?.videoId !== item.videoId) return;
    currentChapters = detail.chapters || [];
    if (detail.duration && currentItem && currentItem.duration !== detail.duration) {
      currentItem.duration = detail.duration;
      backfillDurationInMemory(item.videoId, detail.duration);
    }
    pushSnapshot(true);
  }).catch(() => {});

  if (forceIframe) {
    if (!engine) {
      notifyToast('音频引擎正在初始化，请稍候', 'info');
      return;
    }
    currentEngine = 'iframe';
    engine.playIframe(item.videoId, savedSec >= 3 ? savedSec : 0);
    if (savedSec >= 3) {
      restoreChecked = true;
      notifyToast(`已从 ${fmtTime(savedSec)} 续播`, 'info');
    }
    pushSnapshot(true);
    return;
  }

  const res = await ipc.resolveAudioStream(item.videoId).catch(() => ({
    engine: 'iframe' as const,
    streamUrl: null,
    title: null,
    channel: null,
    duration: null,
    fallbackReason: '音频流解析失败，已切换内嵌兜底',
  }));
  if (seq !== activePlaySeq || !engine) return;
  void ipc.logFrontendDiag(
    'pet',
    `resolveAudioStream(${item.videoId}) => engine=${res.engine} fallback=${res.fallbackReason || 'none'}`
  );

  if (res.title && currentItem && (!currentItem.title || currentItem.title.startsWith('视频 '))) {
    currentItem.title = res.title;
  }
  if (res.channel && currentItem && !currentItem.channel) {
    currentItem.channel = res.channel;
  }
  if (res.duration && res.duration > 0) {
    currentDuration = res.duration;
    backfillDurationInMemory(item.videoId, fmtTime(res.duration));
  }

  if (res.engine === 'stream' && res.streamUrl) {
    currentEngine = 'stream';
    engine.playStream(item.videoId, res.streamUrl, savedSec >= 3 ? savedSec : 0);
    if (savedSec >= 3) {
      restoreChecked = true;
      notifyToast(`已从 ${fmtTime(savedSec)} 续播`, 'info');
    }
  } else {
    currentEngine = 'iframe';
    if (res.fallbackReason) {
      notifyToast(res.fallbackReason, 'info');
    }
    engine.playIframe(item.videoId, savedSec >= 3 ? savedSec : 0);
    if (savedSec >= 3) {
      restoreChecked = true;
      notifyToast(`已从 ${fmtTime(savedSec)} 续播`, 'info');
    }
  }
  pushSnapshot(true);
}

function backfillDurationInMemory(videoId: string, durStr: string): void {
  let dirty = false;
  for (const t of state.queue) {
    if (t.videoId === videoId && t.duration !== durStr) {
      t.duration = durStr;
      dirty = true;
    }
  }
  for (const t of state.favorites) {
    if (t.videoId === videoId && t.duration !== durStr) {
      t.duration = durStr;
      dirty = true;
    }
  }
  if (dirty) {
    void ipc.saveQueue(state.queue, state.qIndex);
    void ipc.saveFavorites(state.favorites);
    void emit('lists:updated', { queue: state.queue, qIndex: state.qIndex, favorites: state.favorites });
  }
}

function handleNextTrack(fromEnded: boolean): void {
  if (!state.queue.length) {
    if (fromEnded && currentItem) {
      clearProgressFor(currentItem.videoId);
    }
    currentStatus = 'idle';
    syncVisualState();
    pushSnapshot(true);
    return;
  }

  if (fromEnded && state.settings.playMode === 'one' && currentItem) {
    engine?.seekTo(0);
    engine?.resume();
    return;
  }

  const nextIdx = state.qIndex + 1;
  if (nextIdx < state.queue.length) {
    state.qIndex = nextIdx;
    void ipc.saveQueue(state.queue, state.qIndex);
    void emit('lists:updated', { queue: state.queue, qIndex: state.qIndex, favorites: state.favorites });
    void startPlayTrack(state.queue[nextIdx]);
    return;
  }

  if (state.settings.playMode === 'all') {
    state.qIndex = 0;
    void ipc.saveQueue(state.queue, state.qIndex);
    void emit('lists:updated', { queue: state.queue, qIndex: state.qIndex, favorites: state.favorites });
    if (currentItem && state.queue[0].videoId === currentItem.videoId) {
      engine?.seekTo(0);
      engine?.resume();
    } else {
      void startPlayTrack(state.queue[0]);
    }
    return;
  }

  // 顺序播放到队尾
  currentStatus = 'paused';
  syncVisualState();
  pushSnapshot(true);
}

function handlePrevTrack(): void {
  if (!state.queue.length) return;
  if (currentTime > 4) {
    engine?.seekTo(0);
    return;
  }
  const prevIdx = Math.max(0, state.qIndex - 1);
  state.qIndex = prevIdx;
  void ipc.saveQueue(state.queue, state.qIndex);
  void emit('lists:updated', { queue: state.queue, qIndex: state.qIndex, favorites: state.favorites });
  void startPlayTrack(state.queue[prevIdx]);
}

function handleTogglePlay(): void {
  if (!currentItem) {
    if (state.lastSession?.item) {
      void startPlayTrack(state.lastSession.item);
      return;
    }
    if (state.queue.length && state.qIndex >= 0 && state.qIndex < state.queue.length) {
      void startPlayTrack(state.queue[state.qIndex]);
      return;
    }
    notifyToast('请先从搜索选择一首曲目', 'info');
    return;
  }
  engine?.togglePlay();
}

function handleClosePlayback(): void {
  if (currentItem) {
    saveProgressFor(currentItem.videoId, currentTime);
  }
  activePlaySeq++;
  engine?.stopAll();
  currentItem = null;
  currentStatus = 'idle';
  currentTime = 0;
  currentDuration = 0;
  currentChapters = [];
  syncVisualState();
  pushSnapshot(true);
}

function bindPetInteractions(container: HTMLElement): void {
  let pointerDown = false;
  let activePointerId: number | null = null;
  let moved = false;
  let startScreenX = 0;
  let startScreenY = 0;
  let prevScreenX = 0;
  let dragOffsetX = 0;
  let dragOffsetY = 0;
  let originReady = false;
  let originPromise: Promise<void> | null = null;
  let expandPromise: Promise<void> | null = null;
  let dragRafId: number | null = null;
  let hoverTimer: number | null = null;
  let hideHudTimer: number | null = null;

  const cancelDragRaf = () => {
    if (dragRafId !== null) {
      window.cancelAnimationFrame(dragRafId);
      dragRafId = null;
    }
  };

  const flushMoveNow = () => {
    if (!originReady) return;
    void ipc.movePetWindow(dragOffsetX, dragOffsetY);
  };

  const scheduleMove = () => {
    if (dragRafId !== null) return;
    dragRafId = window.requestAnimationFrame(() => {
      dragRafId = null;
      if (!pointerDown || !moved || !originReady) return;
      flushMoveNow();
    });
  };

  const ensureOrigin = () => {
    if (originPromise) return originPromise;
    originPromise = ipc
      .getPetDragOrigin()
      .then((res) => {
        if (res) {
          [dragOffsetX, dragOffsetY] = res;
          originReady = true;
        }
      })
      .catch(() => {});
    return originPromise;
  };

  const resetPointerState = (pointerId: number | null) => {
    cancelDragRaf();
    if (pointerId !== null) {
      try {
        if (container.hasPointerCapture(pointerId)) {
          container.releasePointerCapture(pointerId);
        }
      } catch {
        // ignore
      }
    }
    pointerDown = false;
    activePointerId = null;
    pet.setDragging(false, 0);
  };

  const finishPointer = (ev?: PointerEvent) => {
    if (!pointerDown) return;
    if (ev && activePointerId !== null && ev.pointerId !== activePointerId) return;

    const wasMoved = moved;
    const pid = activePointerId;
    const pendingExpand = expandPromise;
    const pendingOrigin = originPromise;
    resetPointerState(pid);
    expandPromise = null;
    originPromise = null;

    if (!wasMoved) {
      if (isEdgeDocked) {
        isEdgeDocked = false;
        syncVisualState();
        pet.triggerBounce('♥');
        void ipc.setPetEdgeDock(false);
        return;
      }
      pet.triggerBounce('♥');
      void ipc.togglePanel();
      return;
    }

    // 移动结束：确保展开/基准就绪并补发最后一帧坐标后再执行右缘贴边吸附判定
    void (async () => {
      try {
        if (pendingExpand) await pendingExpand;
        else if (pendingOrigin) await pendingOrigin;
        flushMoveNow();
        const docked = await ipc.finishPetDrag();
        isEdgeDocked = docked;
        syncVisualState();
      } catch {
        // ignore
      }
    })();
  };

  container.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    if (hoverTimer !== null) {
      window.clearTimeout(hoverTimer);
      hoverTimer = null;
    }
    pointerDown = true;
    activePointerId = e.pointerId;
    moved = false;
    startScreenX = e.screenX;
    startScreenY = e.screenY;
    prevScreenX = e.screenX;
    originReady = false;
    expandPromise = null;
    originPromise = null;
    try {
      container.setPointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    void ensureOrigin();
  });

  container.addEventListener('pointermove', (e) => {
    if (!pointerDown) return;
    if (activePointerId !== null && e.pointerId !== activePointerId) return;

    if (!moved) {
      const dx = Math.abs(e.screenX - startScreenX);
      const dy = Math.abs(e.screenY - startScreenY);
      if (dx + dy < 5) return;
      moved = true;
      void ipc.hideHud();

      if (isEdgeDocked) {
        // 从贴边最小化态起拖：原地展开并重新采样物理鼠标抓点偏移，无缝跨屏拖动
        originReady = false;
        isEdgeDocked = false;
        syncVisualState();
        expandPromise = ipc
          .expandPetForDrag()
          .then((res) => {
            if (res) {
              [dragOffsetX, dragOffsetY] = res;
              originReady = true;
              if (pointerDown && moved) flushMoveNow();
            }
          })
          .catch(() => {});
        return;
      }
    }

    if (expandPromise && !originReady) return;
    const vx = e.screenX - prevScreenX;
    prevScreenX = e.screenX;
    const tilt = Math.max(-8, Math.min(8, vx * 0.55));
    pet.setDragging(true, tilt);
    if (originReady) {
      scheduleMove();
    } else {
      void ensureOrigin().then(() => {
        if (pointerDown && moved && originReady) scheduleMove();
      });
    }
  });

  container.addEventListener('pointerup', (e) => finishPointer(e));
  container.addEventListener('pointercancel', (e) => finishPointer(e));
  container.addEventListener('lostpointercapture', (e) => finishPointer(e));
  window.addEventListener('blur', () => {
    if (pointerDown && !moved) {
      resetPointerState(activePointerId);
    }
  });

  // 悬停显示 HUD 微控制胶囊（听歌/暂停且非贴边时生效，移出 300ms 延迟隐藏）
  container.addEventListener('mouseenter', () => {
    if (hideHudTimer !== null) {
      window.clearTimeout(hideHudTimer);
      hideHudTimer = null;
    }
    if (isEdgeDocked || !currentItem || pointerDown) return;
    hoverTimer = window.setTimeout(() => {
      if (!pointerDown && !isEdgeDocked && currentItem) {
        void ipc.showHud();
      }
    }, 180);
  });

  container.addEventListener('mouseleave', () => {
    if (hoverTimer !== null) {
      window.clearTimeout(hoverTimer);
      hoverTimer = null;
    }
    hideHudTimer = window.setTimeout(() => {
      void emit('hud:request-hide', {});
    }, 300);
  });
}

async function bootstrap(): Promise<void> {
  // 首帧同步挂载默认柴音音 SVG 与交互事件，杜绝 IPC 慢/失败时窗口停留在全透明空窗
  applyTheme(activeTheme);
  const root = document.getElementById('pet-app');
  if (!root) {
    void ipc.logFrontendDiag('pet', '#pet-app root missing');
    return;
  }
  pet = new ChibaPet(root);
  pet.setTheme(activeTheme);
  syncVisualState();
  bindPetInteractions(root);

  let payload;
  try {
    payload = await fetchBootstrapWithRetry();
  } catch (e) {
    void ipc.logFrontendDiag('pet', `bootstrap failed permanently: ${String(e)}`);
    pet.showMiniToast('后端初始化失败，请查看日志');
    return;
  }

  state = payload.state;
  activeTheme = state.settings.theme || 'dark';
  isEdgeDocked = !!state.settings.petEdgeDocked;
  applyTheme(activeTheme);
  pet.setTheme(activeTheme);
  syncVisualState();

  const host = document.createElement('div');
  host.className = 'audio-host';
  document.body.appendChild(host);

  engine = new DualAudioEngine(host, payload.localServerPort, {
    onStatus: (st) => {
      currentStatus = st;
      syncVisualState();
      pushSnapshot(true);
    },
    onProgress: (cur, dur) => {
      currentTime = cur;
      if (dur > 0) currentDuration = dur;
      if (!restoreChecked && dur > 0 && currentItem) {
        restoreChecked = true;
        const saved = state.progressMap[currentItem.videoId] || 0;
        if (saved >= 3 && saved < dur - 3 && cur < 2) {
          engine?.seekTo(saved);
          notifyToast(`已从 ${fmtTime(saved)} 续播`, 'info');
        }
      }
      const ratio = currentDuration > 0 ? currentTime / currentDuration : 0;
      if (Math.abs(ratio - lastProgressRatio) >= 0.002) {
        lastProgressRatio = ratio;
        pet.setProgress(ratio);
      }
      pushSnapshot(false);
      const now = Date.now();
      if (currentItem && currentStatus === 'playing' && now - lastProgressSavedAt > 5000) {
        lastProgressSavedAt = now;
        saveProgressFor(currentItem.videoId, cur);
      }
    },
    onMeta: (vid, title, channel, dur) => {
      if (!currentItem || (vid && currentItem.videoId !== vid)) return;
      if (title) currentItem.title = title;
      if (channel) currentItem.channel = channel;
      if (dur > 0) {
        currentDuration = dur;
        backfillDurationInMemory(currentItem.videoId, fmtTime(dur));
      }
      pushSnapshot(true);
    },
    onEnded: () => {
      if (currentItem) clearProgressFor(currentItem.videoId);
      handleNextTrack(true);
    },
    onError: (msg) => {
      if (msg === 'stream_error' && currentItem && state.settings.engineMode !== 'stream') {
        notifyToast('音频流播放中断，已自动切换内嵌兜底', 'info');
        void startPlayTrack(currentItem, true);
        return;
      }
      currentStatus = 'paused';
      syncVisualState();
      pushSnapshot(true);
      notifyToast(msg === 'stream_error' ? '音频流加载失败，请切换引擎或检查代理' : msg, 'error');
    },
    onBeat: (energy) => {
      if (!isEdgeDocked && currentStatus === 'playing') {
        pet.setBeatEnergy(energy);
      }
    },
    onNotice: (msg) => {
      notifyToast(msg, 'info');
    },
    onDiag: (msg) => {
      void ipc.logFrontendDiag('pet', msg);
    },
  });

  pushSnapshot(true);

  // 监听来自面板 / 托盘 / SMTC 的指令
  await listen<{ item: Track }>('player:play-track', (ev) => {
    void startPlayTrack(ev.payload.item);
  });
  await listen<string>('player:media-command', (ev) => {
    switch (ev.payload) {
      case 'toggle':
        handleTogglePlay();
        break;
      case 'play':
        if (currentStatus !== 'playing') handleTogglePlay();
        break;
      case 'pause':
        if (currentStatus === 'playing' || currentStatus === 'loading') engine?.pause();
        break;
      case 'next':
        handleNextTrack(false);
        break;
      case 'prev':
        handlePrevTrack();
        break;
      case 'close':
        handleClosePlayback();
        break;
    }
  });
  await listen<{ seconds: number }>('player:seek-to', (ev) => {
    engine?.seekTo(ev.payload.seconds);
    currentTime = ev.payload.seconds;
    syncVisualState();
    pushSnapshot(true);
  });
  await listen<{ delta: number }>('player:seek-by', (ev) => {
    if (!currentItem) return;
    const max = currentDuration > 0 ? Math.max(0, currentDuration - 1) : Number.POSITIVE_INFINITY;
    const target = Math.min(max, Math.max(0, currentTime + ev.payload.delta));
    engine?.seekTo(target);
    currentTime = target;
    syncVisualState();
    pushSnapshot(true);
  });
  await listen<{ volume: number }>('player:set-volume', (ev) => {
    state.settings.volume = Math.min(100, Math.max(0, Math.round(ev.payload.volume)));
    if (state.settings.volume > 0 && muted) {
      muted = false;
      engine?.setMuted(false);
    }
    engine?.setVolume(state.settings.volume);
    pushSnapshot(true);
  });
  await listen<{ muted: boolean }>('player:set-muted', (ev) => {
    muted = !!ev.payload.muted;
    engine?.setMuted(muted);
    pushSnapshot(true);
  });

  // 同步面板修改的队列/收藏/设置
  await listen<{ queue: Track[]; qIndex: number; favorites: Track[] }>('lists:sync-from-panel', (ev) => {
    state.queue = ev.payload.queue;
    state.qIndex = ev.payload.qIndex;
    state.favorites = ev.payload.favorites;
  });
  await listen<PersistedState>('state:reloaded', (ev) => {
    state = ev.payload;
    activeTheme = state.settings.theme || 'dark';
    applyTheme(activeTheme);
    pet.setTheme(activeTheme);
    pet.setPreviewTheme(null);
  });
  await listen<string>('settings:engine-changed', (ev) => {
    state.settings.engineMode = ev.payload as PersistedState['settings']['engineMode'];
  });
  await listen<string>('settings:playmode-changed', (ev) => {
    state.settings.playMode = ev.payload as PersistedState['settings']['playMode'];
  });

  // 主题实时预览与正式切换（毫秒级同步柴音音官方换肤真图）
  await listen<string>('theme:preview', (ev) => {
    applyTheme(ev.payload);
    pet.setPreviewTheme(ev.payload);
  });
  await listen<string>('theme:changed', (ev) => {
    activeTheme = ev.payload;
    state.settings.theme = ev.payload;
    applyTheme(activeTheme);
    pet.setTheme(activeTheme);
    pet.setPreviewTheme(null);
    pet.triggerBounce('✦');
  });
  await listen('theme:restore-preview', () => {
    applyTheme(activeTheme);
    pet.setPreviewTheme(null);
  });

  await listen<boolean>('pet:dock-changed', (ev) => {
    isEdgeDocked = !!ev.payload;
    syncVisualState();
  });
  await listen<ToastPayload>('toast:notify', (ev) => {
    if (ev.payload?.msg) {
      pet.showMiniToast(ev.payload.msg);
    }
  });

  void ipc.logFrontendDiag('pet', 'bootstrap ready');
}

void bootstrap();
