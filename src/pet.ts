import './styles/themes.css';
import './styles/pet.css';
import { listen, emit } from '@tauri-apps/api/event';
import { ChibaPet } from './components/chiba-pet';
import { AmbientAudioEngine } from './services/ambient-engine';
import { DualAudioEngine } from './services/audio-engine';
import { ipc } from './services/ipc';
import {
  createDefaultPersistedState,
  type ActiveEngine,
  type AmbientRuntimeState,
  type Chapter,
  type CollectionProgress,
  type Episode,
  type EpisodePlayMode,
  type PersistedState,
  type PetStyle,
  type PlaybackSnapshot,
  type PlaybackStatus,
  type SpectrumPayload,
  type ToastPayload,
  type Track,
  type TrayIconId,
} from './types/models';
import { computeSpectrumFrame } from './utils/ambient-spectrum';
import { fmtTime, resolveTrackSource, trackIdentityKey } from './utils/format';
import { shouldAutoMarkPodcastPlayed } from './utils/playlist-podcast';

let state: PersistedState = createDefaultPersistedState();
let engine: DualAudioEngine | null = null;
let ambientEngine: AmbientAudioEngine | null = null;
let ambientSaveTimer: number | null = null;
let petVisible = true;
let specTimer: number | null = null;
let lastSpecEmitAt = 0;
let lastSpecLiveEmitted = false;
let specSmooth = { bass: 0, mid: 0, high: 0 };
const fftBins = new Uint8Array(new ArrayBuffer(32));
let pet: ChibaPet;
let activeTheme = 'dark';
let activePetStyle: PetStyle = 'mini';
let activeTrayIcon: TrayIconId = '10';
let isEdgeDocked = false;

window.addEventListener('error', (ev) => {
  void ipc.logFrontendDiag('pet', `error: ${ev.message || String(ev.error || 'unknown')}`);
});
window.addEventListener('unhandledrejection', (ev) => {
  void ipc.logFrontendDiag('pet', `unhandledrejection: ${String(ev.reason)}`);
});
document.addEventListener('contextmenu', (e) => {
  e.preventDefault();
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
let currentEngine: ActiveEngine = 'iframe';
let currentChapters: Chapter[] = [];
let currentEpisodes: Episode[] = [];
let activeEpisodeVideoId = '';
let activeEpisodePage = 1;
let currentCollectionKind = '';
let currentCollectionKey = '';
let currentCollectionTitle = '';
let muted = false;
let lastProgressSavedAt = 0;
let restoreChecked = false;
let activePlaySeq = 0;
let episodeShuffleKey = '';
let episodePlayedIndices = new Set<number>();
let lastRecordedHistoryKey = '';
let podcastEpisodeMetaMap = new Map<string, { audioUrl: string; feedUrl: string; chapters: Chapter[] }>();
let activePodcastEpisodeId = '';
const autoMarkedPlayedIds = new Set<string>();

function maybeMarkCurrentPodcastPlayed(videoId: string): void {
  const id = (videoId || '').trim();
  if (!id || autoMarkedPlayedIds.has(id)) return;
  if ((state.podcastPlayedIds || []).includes(id)) {
    autoMarkedPlayedIds.add(id);
    return;
  }
  autoMarkedPlayedIds.add(id);
  state.podcastPlayedIds = [id, ...(state.podcastPlayedIds || [])];
  void ipc.markPodcastEpisodePlayed(id, true).catch(() => {
    autoMarkedPlayedIds.delete(id);
  });
}

const EPISODE_PROGRESS_MIN_DURATION_SEC = 600;
const RECENT_HISTORY_LIMIT = 80;

function singleProgressKey(item: Track): string {
  if (item.singleEpisode) {
    return episodeProgressKey(item.videoId, Math.max(1, item.page || 1));
  }
  return item.videoId;
}

function recordRecentHistory(item: Track, page?: number): void {
  if (!item?.videoId) return;
  const src = resolveTrackSource(item);
  const entry: Track = item.singleEpisode
    ? {
        ...item,
        source: src,
        page: Math.max(1, Math.floor(item.page || 1)),
        singleEpisode: true,
      }
    : {
        ...item,
        source: src,
        page: page && page > 1 ? Math.floor(page) : undefined,
        singleEpisode: undefined,
      };
  const key = `${src}:${trackIdentityKey(entry)}`;
  const list = Array.isArray(state.recentHistory) ? state.recentHistory.slice() : [];
  const filtered = list.filter((x) => `${resolveTrackSource(x)}:${trackIdentityKey(x)}` !== key);
  filtered.unshift(entry);
  state.recentHistory = filtered.slice(0, RECENT_HISTORY_LIMIT);
  void ipc.saveRecentHistory(state.recentHistory);
  void emit('lists:updated', {
    queue: state.queue,
    qIndex: state.qIndex,
    favorites: state.favorites,
    recentHistory: state.recentHistory,
  });
}

function shouldRememberEpisodeProgress(duration: number): boolean {
  return duration > EPISODE_PROGRESS_MIN_DURATION_SEC;
}

function getEpisodePlayMode(): EpisodePlayMode {
  const m = state.settings.episodePlayMode;
  if (m === 'shuffle' || m === 'one' || m === 'seq') return m;
  return state.settings.episodeShuffle ? 'shuffle' : 'seq';
}

function episodeProgressKey(videoId: string, page: number): string {
  const id = (videoId || '').trim();
  const p = Math.max(1, Math.floor(page || 1));
  return `${id}#p${p}`;
}

function getSavedEpisodeProgress(videoId: string, page: number, duration = 0): number {
  const id = (videoId || '').trim();
  if (!id) return 0;
  if (duration > 0 && !shouldRememberEpisodeProgress(duration)) return 0;
  const p = Math.max(1, Math.floor(page || 1));
  const epKey = episodeProgressKey(id, p);
  let saved = state.progressMap[epKey] || 0;
  if (saved < 3 && p === 1) {
    saved = state.progressMap[id] || 0;
  }
  if (saved < 3) return 0;
  if (duration > 0 && saved >= duration - 3) return 0;
  return Math.floor(saved);
}

function saveEpisodeProgressFor(videoId: string, page: number, sec: number, duration = 0): void {
  const id = (videoId || '').trim();
  if (!id) return;
  const p = Math.max(1, Math.floor(page || 1));
  const epKey = episodeProgressKey(id, p);
  if (!shouldRememberEpisodeProgress(duration)) {
    if (duration > 0 && state.progressMap[epKey] !== undefined) {
      delete state.progressMap[epKey];
      void ipc.saveProgress(epKey, 0);
    }
    return;
  }
  const s = Math.floor(sec || 0);
  if (s < 3) return;
  state.progressMap[epKey] = s;
  void ipc.saveProgress(epKey, s);
}

function clearEpisodeProgressFor(videoId: string, page: number): void {
  const id = (videoId || '').trim();
  if (!id) return;
  const p = Math.max(1, Math.floor(page || 1));
  const epKey = episodeProgressKey(id, p);
  delete state.progressMap[epKey];
  void ipc.saveProgress(epKey, 0);
  if (p === 1 && state.progressMap[id] !== undefined) {
    delete state.progressMap[id];
    void ipc.saveProgress(id, 0);
  }
}

function effectiveCurrentTime(): number {
  if (currentStatus !== 'loading' && engine) {
    const t = engine.getCurrentTime();
    if (Number.isFinite(t) && t >= 0) return t;
  }
  return currentTime;
}

function currentEpisodeListKey(): string {
  if (!currentItem || currentEpisodes.length < 2) return '';
  return `${currentCollectionKey || currentItem.videoId}|${currentEpisodes.length}`;
}

function syncEpisodeShuffleTracker(): void {
  const key = currentEpisodeListKey();
  if (key !== episodeShuffleKey) {
    episodeShuffleKey = key;
    episodePlayedIndices = new Set<number>();
  }
}

function markEpisodePlayed(idx: number): void {
  if (idx < 0 || idx >= currentEpisodes.length) return;
  syncEpisodeShuffleTracker();
  episodePlayedIndices.add(idx);
}

function pickNextShuffleEpisodeIndex(curIdx: number): number {
  const len = currentEpisodes.length;
  if (len <= 1) return 0;
  syncEpisodeShuffleTracker();
  if (curIdx >= 0 && curIdx < len) {
    episodePlayedIndices.add(curIdx);
  }
  const candidates: number[] = [];
  for (let i = 0; i < len; i++) {
    if (!episodePlayedIndices.has(i)) candidates.push(i);
  }
  if (candidates.length === 0) {
    episodePlayedIndices.clear();
    // 新一轮首集仅临时排除刚播完的 curIdx，不提前写入已播集合，保证完整覆盖全部 N 集且不连播同一集
    for (let i = 0; i < len; i++) {
      if (i !== curIdx) candidates.push(i);
    }
  }
  const pick = candidates[Math.floor(Math.random() * candidates.length)];
  episodePlayedIndices.add(pick);
  return pick;
}

function applyTheme(id: string): void {
  document.documentElement.dataset.ytjTheme = id || 'dark';
}

function syncVisualState(): void {
  pet.setPlaybackStatus(currentStatus);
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
    episodes: currentEpisodes,
    activeEpisodeVideoId,
    activeEpisodePage,
    collectionKind: currentCollectionKind,
    collectionTitle: currentCollectionTitle,
  };
}

let lastSnapshotPush = 0;
let lastSnapSig = '';
let lastProgressRatio = -1;
let panelOpen = false;
let hudOpen = false;
let anyUiVisible = false;
function pushSnapshot(force = false): void {
  const now = Date.now();
  const snap = buildSnapshot();
  const sig = `${trackIdentityKey(snap.item)}|${snap.status}|${Math.floor(snap.currentTime)}|${Math.floor(snap.duration)}|${snap.volume}|${snap.muted ? 1 : 0}|${snap.engine}|${snap.chapters.length}|${snap.episodes.length}|${snap.activeEpisodeVideoId}|${snap.activeEpisodePage}`;
  const minInterval = anyUiVisible ? 950 : 5000;
  if (!force) {
    if (now - lastSnapshotPush < minInterval) return;
    if (sig === lastSnapSig) return;
  }
  lastSnapshotPush = now;
  lastSnapSig = sig;
  void ipc.syncPlaybackSnapshot(snap);
}

function isCollectionActive(): boolean {
  if (currentItem?.singleEpisode) return false;
  return (
    currentEpisodes.length >= 2 ||
    activeEpisodePage > 1 ||
    (!!currentItem && !!activeEpisodeVideoId && activeEpisodeVideoId !== currentItem.videoId)
  );
}

function findEpisodeIndex(videoId: string, page: number): number {
  if (!currentEpisodes.length) return -1;
  let idx = currentEpisodes.findIndex((e) => e.videoId === videoId && e.page === page);
  if (idx >= 0) return idx;
  if (currentCollectionKind === 'part') {
    idx = currentEpisodes.findIndex((e) => e.page === page);
    if (idx >= 0) return idx;
  }
  return currentEpisodes.findIndex((e) => e.videoId === videoId);
}

function findActiveEpisode(): Episode | null {
  const idx = findEpisodeIndex(activeEpisodeVideoId, activeEpisodePage);
  return idx >= 0 ? currentEpisodes[idx] : null;
}

/** 换曲前严格按旧曲 ID 保存进度，彻底防止串键 */
function saveProgressFor(videoId: string, sec: number): void {
  const id = (videoId || '').trim();
  const s = Math.floor(sec || 0);
  if (!id || s < 3) return;
  state.progressMap[id] = s;
  void ipc.saveProgress(id, s);
}

function saveCollectionProgressFor(
  anchorId: string,
  colKey: string,
  epVid: string,
  epPage: number,
  epTitle: string,
  sec: number
): void {
  const a = (anchorId || '').trim();
  if (!a) return;
  const cp: CollectionProgress = {
    videoId: (epVid || a).trim(),
    page: Math.max(1, Math.floor(epPage || 1)),
    seconds: Math.max(0, Math.floor(sec || 0)),
    title: epTitle || '',
    updatedAt: Date.now(),
  };
  if (!state.collectionProgress) state.collectionProgress = {};
  state.collectionProgress[a] = cp;
  void ipc.saveCollectionProgress(a, cp);
  if (colKey && colKey !== a) {
    state.collectionProgress[colKey] = cp;
    void ipc.saveCollectionProgress(colKey, cp);
  }
}

function saveCurrentPlaybackPosition(): void {
  if (!currentItem) return;
  const pos = effectiveCurrentTime();
  if (isCollectionActive()) {
    const ep = findActiveEpisode();
    const epVid = activeEpisodeVideoId || currentItem.videoId;
    const epPage = activeEpisodePage || 1;
    const epDur = Math.max(ep?.duration || 0, currentDuration || 0);
    const rememberSec = shouldRememberEpisodeProgress(epDur);
    if (rememberSec) {
      saveEpisodeProgressFor(epVid, epPage, pos, epDur);
    }
    saveCollectionProgressFor(
      currentItem.videoId,
      currentCollectionKey,
      epVid,
      epPage,
      ep?.title || '',
      rememberSec ? pos : 0
    );
  } else {
    saveProgressFor(singleProgressKey(currentItem), pos);
  }
}

function clearProgressFor(videoId: string): void {
  if (!videoId) return;
  delete state.progressMap[videoId];
  void ipc.saveProgress(videoId, 0);
}

function clearCollectionProgressFor(anchorId: string, colKey: string): void {
  if (!state.collectionProgress) return;
  if (anchorId) {
    delete state.collectionProgress[anchorId];
    void ipc.saveCollectionProgress(anchorId, null);
  }
  if (colKey && colKey !== anchorId) {
    delete state.collectionProgress[colKey];
    void ipc.saveCollectionProgress(colKey, null);
  }
}

function notifyToast(msg: string, level: 'info' | 'success' | 'error' = 'info'): void {
  if (level === 'error') {
    void emit('toast:notify', { msg, level } satisfies ToastPayload);
  }
}

function playEpisode(
  ep: Episode,
  startSec?: number,
  opts?: { savePrev?: boolean }
): void {
  if (!currentItem || !ep?.videoId) return;
  const targetPage = Math.max(1, ep.page || 1);
  const sameEp = activeEpisodeVideoId === ep.videoId && activeEpisodePage === targetPage;
  if (opts?.savePrev !== false && !sameEp && activeEpisodeVideoId) {
    saveCurrentPlaybackPosition();
  }
  const epDur = ep.duration || 0;
  const cleanStart =
    typeof startSec === 'number'
      ? Math.max(0, Math.floor(startSec || 0))
      : getSavedEpisodeProgress(ep.videoId, targetPage, epDur);
  activeEpisodeVideoId = ep.videoId;
  activeEpisodePage = targetPage;
  currentTime = cleanStart;
  currentDuration = epDur;
  lastProgressRatio = -1;
  restoreChecked = true;
  currentStatus = 'loading';
  markEpisodePlayed(findEpisodeIndex(activeEpisodeVideoId, activeEpisodePage));
  syncVisualState();
  pet.triggerBounce('♪');
  saveCollectionProgressFor(
    currentItem.videoId,
    currentCollectionKey,
    activeEpisodeVideoId,
    activeEpisodePage,
    ep.title,
    shouldRememberEpisodeProgress(epDur) ? cleanStart : 0
  );
  pushSnapshot(true);
  const podMeta = podcastEpisodeMetaMap.get(activeEpisodeVideoId);
  if (resolveTrackSource(currentItem) === 'podcast' && podMeta) {
    currentChapters = podMeta.chapters || [];
    engine?.play(activeEpisodeVideoId, cleanStart, 'podcast', 1, {
      audioUrl: podMeta.audioUrl,
    });
    return;
  }
  engine?.play(activeEpisodeVideoId, cleanStart, 'bilibili', activeEpisodePage);
}

async function startPlayTrack(item: Track): Promise<void> {
  if (!item?.videoId) return;
  const seq = ++activePlaySeq;

  // 换曲瞬间先保存旧曲/旧合集进度（使用旧锚点 ID，严禁串键）
  if (currentItem && trackIdentityKey(currentItem) !== trackIdentityKey(item)) {
    saveCurrentPlaybackPosition();
  }
  episodeShuffleKey = '';
  episodePlayedIndices.clear();
  lastRecordedHistoryKey = '';

  const src = resolveTrackSource(item);
  const isSingleEp = !!item.singleEpisode;
  const explicitPage = item.page && item.page > 1 ? Math.floor(item.page) : 0;
  const savedCol = !isSingleEp && !explicitPage ? state.collectionProgress?.[item.videoId] : undefined;
  const singleSavedSec = isSingleEp
    ? state.progressMap[episodeProgressKey(item.videoId, Math.max(1, Math.floor(item.page || 1)))] || 0
    : state.progressMap[item.videoId] || 0;

  let targetVid = item.videoId;
  let targetPage = 1;
  let startSec = 0;

  if (isSingleEp) {
    targetPage = Math.max(1, Math.floor(item.page || 1));
    startSec = singleSavedSec >= 3 ? singleSavedSec : 0;
  } else if (explicitPage > 0) {
    targetPage = explicitPage;
    startSec = getSavedEpisodeProgress(item.videoId, explicitPage);
  } else if (savedCol) {
    targetVid = savedCol.videoId || item.videoId;
    targetPage = Math.max(1, savedCol.page || 1);
    const epSaved = getSavedEpisodeProgress(targetVid, targetPage);
    startSec = epSaved >= 3 ? epSaved : savedCol.seconds >= 3 ? savedCol.seconds : 0;
  } else if (singleSavedSec >= 3) {
    startSec = singleSavedSec;
  }

  currentItem = isSingleEp
    ? { ...item, source: src, page: targetPage, singleEpisode: true }
    : { ...item, source: src, page: undefined, singleEpisode: undefined };
  currentTime = 0;
  currentDuration = 0;
  currentChapters = [];
  currentEpisodes = [];
  activeEpisodeVideoId = targetVid;
  activeEpisodePage = targetPage;
  currentCollectionKind = '';
  currentCollectionKey = '';
  currentCollectionTitle = '';
  restoreChecked = false;
  lastProgressRatio = -1;
  currentStatus = 'loading';
  currentEngine = 'iframe';
  syncVisualState();
  pet.triggerBounce('♪');
  pushSnapshot(true);

  state.lastSession = { item: currentItem, ts: Date.now() };
  void ipc.saveLastSession(currentItem, Date.now());

  // 后台并发抓取详情（本地音频与单分集独立播放无需拉取整部合集详情）
  if (src !== 'local' && !isSingleEp) {
    void ipc.getVideoDetail(item.videoId, src).then((detail) => {
    if (seq !== activePlaySeq || currentItem?.videoId !== item.videoId) return;
    currentChapters = detail.chapters || [];
    currentEpisodes = detail.episodes || [];
    currentCollectionKind = detail.collectionKind || '';
    currentCollectionKey = detail.collectionKey || '';
    currentCollectionTitle = detail.collectionTitle || '';
    syncEpisodeShuffleTracker();
    markEpisodePlayed(findEpisodeIndex(activeEpisodeVideoId, activeEpisodePage));

    let metaDirty = false;
    if (detail.title && (!currentItem.title || currentItem.title.startsWith('视频 '))) {
      currentItem.title = detail.title;
      metaDirty = true;
    }
    if (detail.channel && !currentItem.channel) {
      currentItem.channel = detail.channel;
      metaDirty = true;
    }
    if (detail.thumb && !currentItem.thumb) {
      currentItem.thumb = detail.thumb;
      metaDirty = true;
    }
    if (detail.duration && currentItem && currentItem.duration !== detail.duration) {
      currentItem.duration = detail.duration;
      backfillDurationInMemory(item.videoId, detail.duration);
    }
    if (metaDirty) {
      backfillMetaInMemory(item.videoId, currentItem.title, currentItem.channel, currentItem.thumb || '');
    }

    // 若未按入口 bvid 命中记录，但命中了 ugc_season 合集级历史位置且当前点的是首集，自动跳转到上次集数与进度
    if (
      !explicitPage &&
      !savedCol &&
      currentCollectionKey &&
      currentEpisodes.length >= 2 &&
      item.videoId === currentEpisodes[0].videoId
    ) {
      const seasonSaved = state.collectionProgress?.[currentCollectionKey];
      if (
        seasonSaved &&
        (seasonSaved.videoId !== targetVid ||
          (seasonSaved.page || 1) !== targetPage ||
          seasonSaved.seconds >= 3)
      ) {
        const matchedIdx = findEpisodeIndex(seasonSaved.videoId, Math.max(1, seasonSaved.page || 1));
        if (matchedIdx >= 0) {
          const ep = currentEpisodes[matchedIdx];
          const epDur = ep.duration || 0;
          const s = shouldRememberEpisodeProgress(epDur)
            ? (() => {
                const epSaved = getSavedEpisodeProgress(ep.videoId, ep.page, epDur);
                return epSaved >= 3 ? epSaved : seasonSaved.seconds >= 3 ? seasonSaved.seconds : 0;
              })()
            : 0;
          playEpisode(ep, s, { savePrev: false });
          return;
        }
      }
    }

    // 合集模式下修正单集总时长显示，并在未提前命中时补恢复 >10 分钟分集断点
    if (currentEpisodes.length >= 2) {
      const curEp = findActiveEpisode();
      const curEpDur = curEp?.duration || 0;
      if (curEpDur > 0 && currentDuration <= 0) {
        currentDuration = curEpDur;
      }
      if (curEpDur > 0 && !shouldRememberEpisodeProgress(curEpDur)) {
        // <=10 分钟分集不恢复历史秒数，清理残留分集进度记录
        const epKey = episodeProgressKey(activeEpisodeVideoId || item.videoId, activeEpisodePage);
        if (state.progressMap[epKey] !== undefined) {
          delete state.progressMap[epKey];
          void ipc.saveProgress(epKey, 0);
        }
      } else if (!explicitPage && !savedCol && effectiveCurrentTime() < 3) {
        const epSaved = getSavedEpisodeProgress(
          activeEpisodeVideoId || item.videoId,
          activeEpisodePage,
          curEpDur || currentDuration || 0
        );
        if (epSaved >= 3) {
          currentTime = epSaved;
          restoreChecked = true;
          engine?.seekTo(epSaved);
        }
      }
    }

    pushSnapshot(true);
  }).catch(() => {});
  }

  if (!engine) {
    notifyToast('播放引擎正在初始化，请稍候', 'info');
    return;
  }
  engine.play(targetVid, startSec, src, targetPage, {
    localPath: currentItem.localPath,
    audioUrl: currentItem.audioUrl,
  });
  if (startSec >= 3) {
    restoreChecked = true;
  }
  pushSnapshot(true);
}

function backfillMetaInMemory(videoId: string, title: string, channel: string, thumb: string): void {
  let dirty = false;
  const apply = (list: Track[]) => {
    for (const t of list) {
      if (t.videoId !== videoId) continue;
      if (!t.singleEpisode && title && (!t.title || t.title.startsWith('视频 '))) {
        t.title = title;
        dirty = true;
      }
      if (channel && !t.channel) {
        t.channel = channel;
        dirty = true;
      }
      if (thumb && !t.thumb) {
        t.thumb = thumb;
        dirty = true;
      }
    }
  };
  apply(state.queue);
  apply(state.favorites);
  if (Array.isArray(state.recentHistory)) {
    apply(state.recentHistory);
  }
  if (dirty) {
    void ipc.saveQueue(state.queue, state.qIndex);
    void ipc.saveFavorites(state.favorites);
    void ipc.saveRecentHistory(state.recentHistory || []);
    void emit('lists:updated', {
      queue: state.queue,
      qIndex: state.qIndex,
      favorites: state.favorites,
      recentHistory: state.recentHistory || [],
    });
  }
}

function backfillDurationInMemory(targetKey: string, durStr: string): void {
  let dirty = false;
  let histDirty = false;
  for (const t of state.queue) {
    if (trackIdentityKey(t) === targetKey && t.duration !== durStr) {
      t.duration = durStr;
      dirty = true;
    }
  }
  for (const t of state.favorites) {
    if (trackIdentityKey(t) === targetKey && t.duration !== durStr) {
      t.duration = durStr;
      dirty = true;
    }
  }
  for (const t of state.recentHistory || []) {
    if (trackIdentityKey(t) === targetKey && t.duration !== durStr) {
      t.duration = durStr;
      histDirty = true;
    }
  }
  for (const t of state.localLibrary || []) {
    if (trackIdentityKey(t) === targetKey && t.duration !== durStr) {
      t.duration = durStr;
      dirty = true;
    }
  }
  if (dirty || histDirty) {
    if (dirty) {
      void ipc.saveQueue(state.queue, state.qIndex);
      void ipc.saveFavorites(state.favorites);
    }
    if (histDirty) {
      void ipc.saveRecentHistory(state.recentHistory || []);
    }
    void emit('lists:updated', {
      queue: state.queue,
      qIndex: state.qIndex,
      favorites: state.favorites,
      recentHistory: state.recentHistory || [],
    });
  }
}

function handleNextEpisode(): void {
  if (!currentItem || currentEpisodes.length < 2) return;
  const curIdx = findEpisodeIndex(activeEpisodeVideoId, activeEpisodePage);
  const epMode = getEpisodePlayMode();
  const nextIdx =
    epMode === 'shuffle'
      ? pickNextShuffleEpisodeIndex(curIdx)
      : curIdx >= 0
        ? (curIdx + 1) % currentEpisodes.length
        : 0;
  playEpisode(currentEpisodes[nextIdx]);
}

function handleNextTrack(fromEnded: boolean): void {
  const epMode = getEpisodePlayMode();
  if (fromEnded && currentItem) {
    if (isCollectionActive()) {
      if (epMode === 'one' || state.settings.playMode === 'one') {
        const ep = findActiveEpisode();
        if (ep) {
          playEpisode(ep, 0, { savePrev: false });
          return;
        }
      }
    } else if (state.settings.playMode === 'one') {
      engine?.seekTo(0);
      engine?.resume();
      return;
    }
  }

  // 合集/分P 优先步进下一集（随机模式下在未播集合内不重复随机切换）
  if (currentEpisodes.length >= 2) {
    const curIdx = findEpisodeIndex(activeEpisodeVideoId, activeEpisodePage);
    if (epMode === 'shuffle') {
      const nextIdx = pickNextShuffleEpisodeIndex(curIdx);
      playEpisode(currentEpisodes[nextIdx], undefined, { savePrev: !fromEnded });
      return;
    }
    if (curIdx >= 0 && curIdx + 1 < currentEpisodes.length) {
      playEpisode(currentEpisodes[curIdx + 1], undefined, { savePrev: !fromEnded });
      return;
    }
    if (fromEnded && state.settings.playMode === 'all' && state.queue.length <= 1) {
      playEpisode(currentEpisodes[0], 0, { savePrev: false });
      return;
    }
    if (fromEnded && currentItem) {
      clearCollectionProgressFor(currentItem.videoId, currentCollectionKey);
    }
  }

  if (!state.queue.length) {
    if (fromEnded && currentItem) {
      clearProgressFor(currentItem.videoId);
    }
    currentStatus = 'idle';
    syncVisualState();
    pushSnapshot(true);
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
    if (currentItem && trackIdentityKey(state.queue[0]) === trackIdentityKey(currentItem)) {
      if (currentEpisodes.length >= 2) {
        playEpisode(currentEpisodes[0], 0);
      } else {
        engine?.seekTo(0);
        engine?.resume();
      }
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
  if (currentTime > 4) {
    engine?.seekTo(0);
    return;
  }
  if (currentEpisodes.length >= 2) {
    const curIdx = findEpisodeIndex(activeEpisodeVideoId, activeEpisodePage);
    if (curIdx > 0) {
      playEpisode(currentEpisodes[curIdx - 1]);
      return;
    }
  }
  if (!state.queue.length) return;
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
  saveCurrentPlaybackPosition();
  activePlaySeq++;
  engine?.stopAll();
  currentItem = null;
  currentStatus = 'idle';
  currentTime = 0;
  currentDuration = 0;
  currentChapters = [];
  currentEpisodes = [];
  episodeShuffleKey = '';
  episodePlayedIndices.clear();
  lastRecordedHistoryKey = '';
  activeEpisodeVideoId = '';
  activeEpisodePage = 1;
  currentCollectionKind = '';
  currentCollectionKey = '';
  currentCollectionTitle = '';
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
  let rubLastX: number | null = null;
  let rubLastDir = 0;
  let rubAccumX = 0;
  let rubDirFlips = 0;
  let rubWindowStart = 0;

  const resetHeadRub = () => {
    rubLastX = null;
    rubLastDir = 0;
    rubAccumX = 0;
    rubDirFlips = 0;
    rubWindowStart = 0;
  };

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
    resetHeadRub();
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
    if (!pointerDown) {
      if (activePetStyle === 'full' && !isEdgeDocked && state.settings.enablePetEasterEggs !== false) {
        const rect = container.getBoundingClientRect();
        const relY = e.clientY - rect.top;
        if (relY >= 0 && relY <= rect.height * 0.54) {
          const now = Date.now();
          if (rubWindowStart === 0 || now - rubWindowStart > 600) {
            rubWindowStart = now;
            rubAccumX = 0;
            rubDirFlips = 0;
            rubLastDir = 0;
            rubLastX = e.clientX;
          } else if (rubLastX !== null) {
            const dx = e.clientX - rubLastX;
            rubLastX = e.clientX;
            if (Math.abs(dx) >= 3) {
              const dir = dx > 0 ? 1 : -1;
              if (rubLastDir !== 0 && dir !== rubLastDir) rubDirFlips += 1;
              rubLastDir = dir;
              rubAccumX += Math.abs(dx);
              if (rubAccumX >= 42 && rubDirFlips >= 1) {
                resetHeadRub();
                pet.triggerHeadRub();
              }
            }
          }
        } else {
          resetHeadRub();
        }
      }
      return;
    }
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
  container.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    if (!pointerDown) {
      void ipc.hideHud();
      void ipc.openTrayMenuAtCursor();
    }
  });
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
    resetHeadRub();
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
  pet.setPetStyle(activePetStyle);
  pet.setTrayIcon(activeTrayIcon);
  pet.setTheme(activeTheme);
  syncVisualState();
  bindPetInteractions(root);

  let payload;
  try {
    payload = await fetchBootstrapWithRetry();
  } catch (e) {
    void ipc.logFrontendDiag('pet', `bootstrap failed permanently: ${String(e)}`);
    return;
  }

  state = payload.state;
  activeTheme = state.settings.theme || 'dark';
  activePetStyle = state.settings.petStyle === 'full' ? 'full' : 'mini';
  activeTrayIcon =
    state.settings.trayIcon === '01' || state.settings.trayIcon === '04'
      ? state.settings.trayIcon
      : '10';
  isEdgeDocked = !!state.settings.petEdgeDocked;
  applyTheme(activeTheme);
  pet.setPetStyle(activePetStyle);
  pet.setTrayIcon(activeTrayIcon);
  pet.setTheme(activeTheme);
  pet.setEasterEggsEnabled(state.settings.enablePetEasterEggs !== false);
  syncVisualState();

function scheduleAmbientSave(): void {
  if (ambientSaveTimer !== null) window.clearTimeout(ambientSaveTimer);
  ambientSaveTimer = window.setTimeout(() => {
    ambientSaveTimer = null;
    if (!ambientEngine) return;
    state.settings.ambient = ambientEngine.getSettings();
    void ipc.saveSettings(state.settings);
  }, 450);
}

function stopSpectrumSampler(): void {
  if (specTimer !== null) {
    window.clearInterval(specTimer);
    specTimer = null;
  }
  specSmooth = { bass: 0, mid: 0, high: 0 };
  pet.setSpectrumEnergy(null);
  if (lastSpecLiveEmitted) {
    lastSpecLiveEmitted = false;
    const offPayload: SpectrumPayload = { bass: 0, mid: 0, high: 0, bars: [], live: false };
    void emit('audio:spectrum', offPayload);
  }
}

function syncSpectrumSampler(): void {
  const shouldRun =
    state.settings.enableSpectrum !== false &&
    currentStatus === 'playing' &&
    engine?.getActiveEngine() === 'stream' &&
    (petVisible || panelOpen);
  if (!shouldRun) {
    stopSpectrumSampler();
    return;
  }
  if (specTimer !== null) return;
  specTimer = window.setInterval(() => {
    if (
      !engine ||
      state.settings.enableSpectrum === false ||
      currentStatus !== 'playing' ||
      engine.getActiveEngine() !== 'stream' ||
      (!petVisible && !panelOpen)
    ) {
      stopSpectrumSampler();
      return;
    }
    if (!engine.sampleSpectrumBins(fftBins)) {
      stopSpectrumSampler();
      return;
    }
    const frame = computeSpectrumFrame(fftBins, specSmooth);
    specSmooth = { bass: frame.bass, mid: frame.mid, high: frame.high };
    if (petVisible) {
      pet.setSpectrumEnergy(specSmooth);
    }
    const now = Date.now();
    if (panelOpen && now - lastSpecEmitAt >= 60) {
      lastSpecEmitAt = now;
      lastSpecLiveEmitted = true;
      const payload: SpectrumPayload = {
        bass: frame.bass,
        mid: frame.mid,
        high: frame.high,
        bars: frame.bars,
        live: true,
      };
      void emit('audio:spectrum', payload);
    }
  }, 42);
}

  engine = new DualAudioEngine({
    onStatus: (st) => {
      currentStatus = st;
      if (st === 'playing' && currentItem) {
        const playKey = `${resolveTrackSource(currentItem)}:${currentItem.videoId}#p${activeEpisodePage || 1}`;
        if (playKey !== lastRecordedHistoryKey) {
          lastRecordedHistoryKey = playKey;
          recordRecentHistory(currentItem, isCollectionActive() ? activeEpisodePage : undefined);
        }
      }
      if (st === 'paused' && currentItem && currentTime > 0) {
        saveCurrentPlaybackPosition();
      }
      syncVisualState();
      syncSpectrumSampler();
      pushSnapshot(true);
    },
    onProgress: (cur, dur) => {
      currentTime = cur;
      if (dur > 0) currentDuration = dur;
      if (!restoreChecked && dur > 0 && currentItem && !isCollectionActive()) {
        restoreChecked = true;
        const saved = state.progressMap[singleProgressKey(currentItem)] || 0;
        if (saved >= 3 && saved < dur - 3 && cur < 2) {
          engine?.seekTo(saved);
        }
      }
      const ratio = currentDuration > 0 ? currentTime / currentDuration : 0;
      if (Math.abs(ratio - lastProgressRatio) >= 0.008) {
        lastProgressRatio = ratio;
        pet.setProgress(ratio);
      }
      pushSnapshot(false);
      const now = Date.now();
      if (
        currentItem &&
        (resolveTrackSource(currentItem) === 'podcast' || activePodcastEpisodeId === currentItem.videoId) &&
        shouldAutoMarkPodcastPlayed(cur, currentDuration)
      ) {
        maybeMarkCurrentPodcastPlayed(currentItem.videoId);
      }
      if (currentItem && currentStatus === 'playing' && now - lastProgressSavedAt > 15000) {
        lastProgressSavedAt = now;
        saveCurrentPlaybackPosition();
      }
    },
    onMeta: (vid, title, channel, dur) => {
      if (!currentItem) return;
      if (vid && activeEpisodeVideoId && vid !== activeEpisodeVideoId) return;
      if (currentEpisodes.length >= 2) {
        if (dur > 0) currentDuration = dur;
        pushSnapshot(true);
        return;
      }
      if (currentItem.singleEpisode) {
        if (title && !currentItem.title) currentItem.title = title;
        if (channel && !currentItem.channel) currentItem.channel = channel;
        if (dur > 0) {
          currentDuration = dur;
          backfillDurationInMemory(trackIdentityKey(currentItem), fmtTime(dur));
        }
        pushSnapshot(true);
        return;
      }
      if (title && (!currentItem.title || currentItem.title.startsWith('视频 '))) {
        currentItem.title = title;
      }
      if (channel && !currentItem.channel) {
        currentItem.channel = channel;
      }
      if (dur > 0) {
        currentDuration = dur;
        backfillDurationInMemory(currentItem.videoId, fmtTime(dur));
      }
      pushSnapshot(true);
    },
    onEpisodePageChanged: (vid, pg) => {
      if (!currentItem || vid !== activeEpisodeVideoId) return;
      if (currentItem.singleEpisode) {
        if (state.settings.playMode === 'one') {
          engine?.play(currentItem.videoId, 0, 'bilibili', activeEpisodePage);
          return;
        }
        clearProgressFor(singleProgressKey(currentItem));
        handleNextTrack(true);
        return;
      }
      if (getEpisodePlayMode() === 'one' || state.settings.playMode === 'one') {
        const oldEp = findActiveEpisode();
        if (oldEp) {
          playEpisode(oldEp, 0, { savePrev: false });
          return;
        }
      }
      clearEpisodeProgressFor(activeEpisodeVideoId, activeEpisodePage);
      activeEpisodePage = Math.max(1, pg);
      currentTime = 0;
      const ep = findActiveEpisode();
      if (ep) currentDuration = ep.duration || 0;
      markEpisodePlayed(findEpisodeIndex(activeEpisodeVideoId, activeEpisodePage));
      saveCollectionProgressFor(
        currentItem.videoId,
        currentCollectionKey,
        activeEpisodeVideoId,
        activeEpisodePage,
        ep?.title || '',
        0
      );
      pushSnapshot(true);
    },
    onEnded: () => {
      if (currentItem) {
        if (
          resolveTrackSource(currentItem) === 'podcast' ||
          activePodcastEpisodeId === currentItem.videoId
        ) {
          maybeMarkCurrentPodcastPlayed(currentItem.videoId);
        }
        if (isCollectionActive()) {
          clearEpisodeProgressFor(activeEpisodeVideoId || currentItem.videoId, activeEpisodePage);
        } else {
          clearProgressFor(singleProgressKey(currentItem));
        }
      }
      handleNextTrack(true);
    },
    onError: (msg) => {
      currentStatus = 'paused';
      syncVisualState();
      pushSnapshot(true);
      notifyToast(msg, 'error');
    },
    onDiag: (msg) => {
      void ipc.logFrontendDiag('pet', msg);
    },
  });
  engine.setAudioProcessing({
    enableLoudnessNorm: state.settings.enableLoudnessNorm !== false,
    enableAudioFade: state.settings.enableAudioFade !== false,
    enableSpectrum: state.settings.enableSpectrum !== false,
  });
  ambientEngine = new AmbientAudioEngine(state.settings.ambient);
  void emit('ambient:state', ambientEngine.getState());
  syncSpectrumSampler();

  pushSnapshot(true);

  // 监听来自面板 / 托盘 / SMTC 的指令
  await listen<{ item: Track }>('player:play-track', (ev) => {
    podcastEpisodeMetaMap.clear();
    activePodcastEpisodeId =
      resolveTrackSource(ev.payload.item) === 'podcast' ? ev.payload.item.videoId : '';
    void startPlayTrack(ev.payload.item);
  });
  await listen<{
    item: Track;
    feedEpisodes?: Array<Track & { durationSecs?: number; chapters?: Chapter[] }>;
    chapters?: Chapter[];
  }>('player:play-podcast-episode', (ev) => {
    const { item, feedEpisodes = [], chapters = [] } = ev.payload;
    if (!item?.videoId) return;
    podcastEpisodeMetaMap.clear();
    activePodcastEpisodeId = item.videoId;
    for (const fe of feedEpisodes) {
      if (fe.audioUrl) {
        podcastEpisodeMetaMap.set(fe.videoId, {
          audioUrl: fe.audioUrl,
          feedUrl: fe.feedUrl || '',
          chapters: fe.chapters || [],
        });
      }
    }
    if (item.audioUrl) {
      podcastEpisodeMetaMap.set(item.videoId, {
        audioUrl: item.audioUrl,
        feedUrl: item.feedUrl || '',
        chapters,
      });
    }
    const src = resolveTrackSource(item);
    void startPlayTrack(item).then(() => {
      if (src !== 'podcast') return;
      if (chapters.length) {
        currentChapters = chapters;
      }
      if (feedEpisodes.length >= 2) {
        currentEpisodes = feedEpisodes.map((fe, idx) => ({
          index: idx + 1,
          videoId: fe.videoId,
          page: 1,
          title: fe.title || fe.videoId,
          duration: fe.durationSecs || 0,
        }));
        currentCollectionKind = 'season';
        currentCollectionKey = item.feedUrl || item.channel || item.videoId;
        currentCollectionTitle = item.channel || '播客单集';
        syncEpisodeShuffleTracker();
        markEpisodePlayed(findEpisodeIndex(activeEpisodeVideoId, 1));
      }
      pushSnapshot(true);
    });
  });
  await listen<{ videoId: string; page: number }>('player:select-episode', (ev) => {
    if (!currentItem || !currentEpisodes.length) return;
    const targetPage = Math.max(1, ev.payload.page || 1);
    const idx = findEpisodeIndex(ev.payload.videoId, targetPage);
    if (idx < 0) return;
    const ep = currentEpisodes[idx];
    const isSame = activeEpisodeVideoId === ep.videoId && activeEpisodePage === Math.max(1, ep.page || 1);
    if (isSame) {
      if (currentStatus === 'paused' || currentStatus === 'idle') {
        engine?.resume();
      }
      return;
    }
    playEpisode(ep);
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
      case 'next_episode':
        handleNextEpisode();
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
    const sec = Math.max(0, ev.payload.seconds);
    engine?.seekTo(sec);
    currentTime = sec;
    if (currentItem) {
      if (sec < 3) {
        if (isCollectionActive()) {
          clearEpisodeProgressFor(activeEpisodeVideoId || currentItem.videoId, activeEpisodePage);
        } else {
          clearProgressFor(singleProgressKey(currentItem));
        }
      } else {
        saveCurrentPlaybackPosition();
      }
    }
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
  await listen<{
    queue: Track[];
    qIndex: number;
    favorites: Track[];
    recentHistory?: Track[];
  }>('lists:sync-from-panel', (ev) => {
    state.queue = ev.payload.queue;
    state.qIndex = ev.payload.qIndex;
    state.favorites = ev.payload.favorites;
    if (Array.isArray(ev.payload.recentHistory)) {
      state.recentHistory = ev.payload.recentHistory;
    }
  });
  await listen<string[]>('podcast:played-updated', (ev) => {
    if (Array.isArray(ev.payload)) {
      state.podcastPlayedIds = ev.payload;
      autoMarkedPlayedIds.clear();
      for (const id of ev.payload) {
        autoMarkedPlayedIds.add(id);
      }
    }
  });
  await listen<PersistedState>('state:reloaded', (ev) => {
    state = ev.payload;
    episodeShuffleKey = '';
    episodePlayedIndices.clear();
    lastRecordedHistoryKey = '';
    activeTheme = state.settings.theme || 'dark';
    activePetStyle = state.settings.petStyle === 'full' ? 'full' : 'mini';
    activeTrayIcon =
      state.settings.trayIcon === '01' || state.settings.trayIcon === '04'
        ? state.settings.trayIcon
        : '10';
    applyTheme(activeTheme);
    pet.setPetStyle(activePetStyle);
    pet.setTrayIcon(activeTrayIcon);
    pet.setTheme(activeTheme);
    pet.setEasterEggsEnabled(state.settings.enablePetEasterEggs !== false);
    pet.setPreviewTheme(null);
    engine?.setAudioProcessing({
      enableLoudnessNorm: state.settings.enableLoudnessNorm !== false,
      enableAudioFade: state.settings.enableAudioFade !== false,
      enableSpectrum: state.settings.enableSpectrum !== false,
    });
    if (ev.payload.settings.ambient && ambientEngine) {
      const nextSt = ambientEngine.applyState({ ...ev.payload.settings.ambient, enabled: false });
      void emit('ambient:state', nextSt);
    }
    syncSpectrumSampler();
  });
  await listen<boolean>('settings:pet-easter-changed', (ev) => {
    state.settings.enablePetEasterEggs = !!ev.payload;
    pet.setEasterEggsEnabled(!!ev.payload);
  });
  await listen<boolean>('settings:spectrum-changed', (ev) => {
    state.settings.enableSpectrum = !!ev.payload;
    engine?.setAudioProcessing({
      enableLoudnessNorm: state.settings.enableLoudnessNorm !== false,
      enableAudioFade: state.settings.enableAudioFade !== false,
      enableSpectrum: state.settings.enableSpectrum,
    });
    syncSpectrumSampler();
  });
  await listen<Partial<AmbientRuntimeState>>('ambient:update', (ev) => {
    if (!ambientEngine || !ev.payload) return;
    const nextSt = ambientEngine.applyState(ev.payload);
    state.settings.ambient = ambientEngine.getSettings();
    void emit('ambient:state', nextSt);
    scheduleAmbientSave();
  });
  await listen('ambient:request-state', () => {
    if (!ambientEngine) return;
    void emit('ambient:state', ambientEngine.getState());
  });
  await listen<{ enableLoudnessNorm: boolean; enableAudioFade: boolean }>('settings:audio-changed', (ev) => {
    state.settings.enableLoudnessNorm = ev.payload.enableLoudnessNorm !== false;
    state.settings.enableAudioFade = ev.payload.enableAudioFade !== false;
    engine?.setAudioProcessing({
      enableLoudnessNorm: state.settings.enableLoudnessNorm,
      enableAudioFade: state.settings.enableAudioFade,
      enableSpectrum: state.settings.enableSpectrum !== false,
    });
  });
  await listen<string>('pet:style-changed', (ev) => {
    activePetStyle = ev.payload === 'full' ? 'full' : 'mini';
    state.settings.petStyle = activePetStyle;
    pet.setPetStyle(activePetStyle);
    syncVisualState();
  });
  await listen<string>('tray:icon-changed', (ev) => {
    activeTrayIcon = ev.payload === '01' || ev.payload === '04' ? ev.payload : '10';
    state.settings.trayIcon = activeTrayIcon;
    pet.setTrayIcon(activeTrayIcon);
  });
  await listen<string>('settings:playmode-changed', (ev) => {
    state.settings.playMode = ev.payload as PersistedState['settings']['playMode'];
  });
  await listen<boolean>('settings:episode-shuffle-changed', (ev) => {
    const next: EpisodePlayMode = ev.payload ? 'shuffle' : 'seq';
    state.settings.episodeShuffle = !!ev.payload;
    state.settings.episodePlayMode = next;
  });
  await listen<EpisodePlayMode>('settings:episode-playmode-changed', (ev) => {
    const next: EpisodePlayMode =
      ev.payload === 'shuffle' || ev.payload === 'one' ? ev.payload : 'seq';
    state.settings.episodePlayMode = next;
    state.settings.episodeShuffle = next === 'shuffle';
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
  await listen<boolean>('pet:visibility-changed', (ev) => {
    petVisible = !!ev.payload;
    syncSpectrumSampler();
  });
  await listen<boolean>('panel:visibility-changed', (ev) => {
    panelOpen = !!ev.payload;
    anyUiVisible = panelOpen || hudOpen;
    syncSpectrumSampler();
  });
  await listen<boolean>('hud:visibility-changed', (ev) => {
    hudOpen = !!ev.payload;
    anyUiVisible = panelOpen || hudOpen;
  });

  void ipc.logFrontendDiag('pet', 'bootstrap ready');
}

void bootstrap();
