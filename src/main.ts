import './styles/themes.css';
import './styles/panel.css';
import { listen, emit } from '@tauri-apps/api/event';
import { AmbientPanel } from './components/ambient-panel';
import { dismissConfirm, showConfirm } from './components/confirm-dialog';
import { PlayerDock } from './components/dock';
import { EpisodesPanel } from './components/episodes-panel';
import { FavoritesPanel } from './components/favorites-panel';
import { PlaylistPopover } from './components/playlist-popover';
import { QueuePanel } from './components/queue-panel';
import { SearchPanel } from './components/search-panel';
import { SkinPanel } from './components/skin-panel';
import { showToast } from './components/toast';
import { ipc } from './services/ipc';
import {
  createDefaultPersistedState,
  type AmbientRuntimeState,
  type ArtistSort,
  type EpisodePlayMode,
  type LocalImportResult,
  type MediaSource,
  type PersistedState,
  type PlaybackSnapshot,
  type Playlist,
  type PlaylistColor,
  type PlayMode,
  type RowState,
  type SpectrumPayload,
  type ToastPayload,
  type Track,
} from './types/models';
import { DEFAULT_AMBIENT_SETTINGS } from './utils/ambient-spectrum';
import { resolveTrackSource, trackIdentityKey } from './utils/format';
import { isTrackInAnyPlaylist, toggleTrackInPlaylist } from './utils/playlist-podcast';
import {
  computeNextQueueIndexAfterMove,
  computeNextQueueIndexAfterRemove,
} from './utils/track-search';

type ActivePopup = 'none' | 'search' | 'favorites' | 'queue' | 'episodes' | 'skin' | 'ambient';

let state: PersistedState = createDefaultPersistedState();
let effectiveProxy: string | null = null;

window.addEventListener('error', (ev) => {
  void ipc.logFrontendDiag('panel', `error: ${ev.message || String(ev.error || 'unknown')}`);
});
window.addEventListener('unhandledrejection', (ev) => {
  void ipc.logFrontendDiag('panel', `unhandledrejection: ${String(ev.reason)}`);
});
document.addEventListener('contextmenu', (e) => {
  const el = e.target as HTMLElement | null;
  if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable)) {
    return;
  }
  e.preventDefault();
});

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
      void ipc.logFrontendDiag('panel', `bootstrap attempt ${i} failed: ${String(e)}`);
      if (i < maxAttempts) {
        await new Promise((r) => window.setTimeout(r, delayMs));
      }
    }
  }
  throw lastErr;
}
let snapshot: PlaybackSnapshot = {
  item: null,
  status: 'idle',
  currentTime: 0,
  duration: 0,
  volume: 100,
  muted: false,
  engine: 'iframe',
  chapters: [],
  episodes: [],
  activeEpisodeVideoId: '',
  activeEpisodePage: 1,
  collectionKind: '',
  collectionTitle: '',
};
let activePopup: ActivePopup = 'none';
let backfillRunning = false;
let panelVisible = true;

let dock: PlayerDock;
let searchPanel: SearchPanel;
let queuePanel: QueuePanel;
let episodesPanel: EpisodesPanel;
let favPanel: FavoritesPanel;
let playlistPopover: PlaylistPopover;
let ambientPanel: AmbientPanel;
let ambientState: AmbientRuntimeState = {
  ...DEFAULT_AMBIENT_SETTINGS,
  enabled: false,
  running: false,
};
let skinPanel: SkinPanel;
let popupSlot: HTMLElement;

function getEpisodePlayMode(): EpisodePlayMode {
  const m = state.settings.episodePlayMode;
  if (m === 'shuffle' || m === 'one' || m === 'seq') return m;
  return state.settings.episodeShuffle ? 'shuffle' : 'seq';
}

function applyTheme(id: string): void {
  document.documentElement.dataset.ytjTheme = id || 'dark';
}

function getTrackRowState(track: Track): RowState {
  const key = trackIdentityKey(track);
  if (snapshot.item && trackIdentityKey(snapshot.item) === key) {
    return snapshot.status === 'loading' ? 'loading' : 'playing';
  }
  if (state.queue.some((x) => trackIdentityKey(x) === key)) return 'queued';
  return '';
}

function getRowState(videoId: string): RowState {
  return getTrackRowState({ videoId } as Track);
}

function isFav(item?: Pick<Track, 'videoId' | 'page' | 'singleEpisode'> | null): boolean {
  const key = trackIdentityKey(item);
  return !!key && state.favorites.some((x) => trackIdentityKey(x) === key);
}

function isEpisodeFav(videoId: string, page: number): boolean {
  return isFav({ videoId, page, singleEpisode: true });
}

function syncListsToPet(): void {
  void emit('lists:sync-from-panel', {
    queue: state.queue,
    qIndex: state.qIndex,
    favorites: state.favorites,
    recentHistory: state.recentHistory || [],
  });
}

function getPlaylists(): Playlist[] {
  if (!Array.isArray(state.playlists)) state.playlists = [];
  return state.playlists;
}

function getPodcastPlayedSet(): Set<string> {
  return new Set(state.podcastPlayedIds || []);
}

function persistPlaylists(next: Playlist[]): void {
  state.playlists = next;
  void ipc.savePlaylists(next).catch((e) => {
    showToast(`保存歌单失败：${String(e)}`, 'error');
  });
  playlistPopover?.refresh();
  refreshAllViews();
}

function createPlaylist(name: string, color: PlaylistColor): Playlist | null {
  const trimmed = name.trim().slice(0, 24);
  if (!trimmed) return null;
  const current = getPlaylists();
  if (current.length >= 30) {
    showToast('最多支持 30 个自定义歌单', 'info');
    return null;
  }
  const nowSec = Math.floor(Date.now() / 1000);
  const pl: Playlist = {
    id: `pl:${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    name: trimmed,
    color,
    items: [],
    createdAt: nowSec,
    updatedAt: nowSec,
  };
  persistPlaylists([...current, pl]);
  showToast(`已创建歌单「${trimmed}」`, 'success');
  return pl;
}

function toggleTrackInCustomPlaylist(playlistId: string, track: Track): void {
  const target = getPlaylists().find((p) => p.id === playlistId);
  if (!target) return;
  const { playlists, added } = toggleTrackInPlaylist(getPlaylists(), playlistId, track);
  persistPlaylists(playlists);
  showToast(
    added ? `已加入歌单「${target.name}」` : `已从「${target.name}」移除`,
    'info'
  );
}

function addManyToQueue(items: Track[]): void {
  if (!items.length) return;
  let added = 0;
  for (const it of items) {
    const key = trackIdentityKey(it);
    if (!key || state.queue.some((q) => trackIdentityKey(q) === key)) continue;
    state.queue.push({ ...it });
    added += 1;
  }
  if (added === 0) {
    showToast('所选曲目均已在队列中', 'info');
    return;
  }
  if (!snapshot.item && state.qIndex < 0) {
    state.qIndex = 0;
    void ipc.saveQueue(state.queue, state.qIndex);
    syncListsToPet();
    void emit('player:play-track', { item: state.queue[0] });
    refreshAllViews();
    showToast(`已加入队列并开始播放（共 ${added} 条）`, 'success');
    return;
  }
  void ipc.saveQueue(state.queue, state.qIndex);
  syncListsToPet();
  refreshAllViews();
  showToast(`已追加 ${added} 条到队列`, 'success');
}

function refreshAllViews(): void {
  dock.render(snapshot);
  dock.syncFavState(isFav(snapshot.item), isTrackInAnyPlaylist(getPlaylists(), snapshot.item));
  dock.syncThemeTitle(state.settings.theme);
  queuePanel.render(
    state.queue,
    state.qIndex,
    state.favorites,
    state.settings.playMode,
    snapshot.status
  );
  if (activePopup === 'episodes') {
    if ((snapshot.episodes?.length || 0) < 2) {
      setPopup('none');
      return;
    }
    episodesPanel.render(snapshot, getEpisodePlayMode(), false);
  }
  favPanel.render(state.favorites, state.recentHistory || [], getPlaylists(), snapshot.item);
  playlistPopover?.refresh();
  searchPanel.syncRowStates();
}

function measureDesiredPanelHeight(app: HTMLElement): number {
  const appCs = window.getComputedStyle(app);
  const padY = (parseFloat(appCs.paddingTop) || 0) + (parseFloat(appCs.paddingBottom) || 0);
  const gap = parseFloat(appCs.rowGap) || 8;
  let total = padY + dock.el.getBoundingClientRect().height;

  const card = popupSlot.firstElementChild as HTMLElement | null;
  if (card) {
    const cardCs = window.getComputedStyle(card);
    const cardPadBorder =
      (parseFloat(cardCs.paddingTop) || 0) +
      (parseFloat(cardCs.paddingBottom) || 0) +
      (parseFloat(cardCs.borderTopWidth) || 0) +
      (parseFloat(cardCs.borderBottomWidth) || 0);
    let cardContent = 0;
    for (const child of Array.from(card.children) as HTMLElement[]) {
      const chCs = window.getComputedStyle(child);
      if (chCs.display === 'none') continue;
      const marginY = (parseFloat(chCs.marginTop) || 0) + (parseFloat(chCs.marginBottom) || 0);
      if (child.classList.contains('rp-list') || child.classList.contains('rp-settings')) {
        const maxH = parseFloat(chCs.maxHeight);
        cardContent +=
          (Number.isFinite(maxH) && maxH > 0
            ? Math.min(child.scrollHeight, maxH)
            : child.scrollHeight) + marginY;
      } else if (child.classList.contains('rp-podcast-pane')) {
        cardContent += Math.min(child.scrollHeight || 220, 420) + marginY;
      } else {
        cardContent += child.getBoundingClientRect().height + marginY;
      }
    }
    total += gap + cardPadBorder + cardContent;
  }
  return Math.ceil(total);
}

function measureDockOnlyHeight(app: HTMLElement): number {
  const appCs = window.getComputedStyle(app);
  const padY = (parseFloat(appCs.paddingTop) || 0) + (parseFloat(appCs.paddingBottom) || 0);
  return Math.ceil(padY + dock.el.getBoundingClientRect().height);
}

let resizeTimer: number | null = null;
let hideResetTimer: number | null = null;
function cancelPendingResize(): void {
  if (resizeTimer !== null) {
    window.clearTimeout(resizeTimer);
    resizeTimer = null;
  }
}
function scheduleResize(): void {
  cancelPendingResize();
  resizeTimer = window.setTimeout(() => {
    resizeTimer = null;
    if (!panelVisible) return;
    const app = document.getElementById('panel-app');
    if (!app) return;
    window.scrollTo(0, 0);
    const h = measureDesiredPanelHeight(app);
    if (h > 0) void ipc.resizeAndAnchorPanel(h);
  }, 24);
}

function setPopup(next: ActivePopup, skipResize = false): void {
  if (next === 'episodes' && (snapshot.episodes?.length || 0) < 2) {
    next = 'none';
  }
  if (activePopup === 'skin' && next !== 'skin') {
    skinPanel.clearPreview();
  }
  activePopup = next;
  popupSlot.textContent = '';

  if (next === 'search') {
    popupSlot.appendChild(searchPanel.el);
  } else if (next === 'favorites') {
    favPanel.render(state.favorites, state.recentHistory || [], getPlaylists(), snapshot.item);
    popupSlot.appendChild(favPanel.el);
    void backfillDurations();
  } else if (next === 'queue') {
    queuePanel.render(
      state.queue,
      state.qIndex,
      state.favorites,
      state.settings.playMode,
      snapshot.status
    );
    popupSlot.appendChild(queuePanel.el);
    void backfillDurations();
  } else if (next === 'episodes') {
    episodesPanel.render(snapshot, getEpisodePlayMode(), true);
    popupSlot.appendChild(episodesPanel.el);
  } else if (next === 'skin') {
    skinPanel.setCurrentTheme(state.settings.theme);
    popupSlot.appendChild(skinPanel.el);
  } else if (next === 'ambient') {
    ambientPanel.render(ambientState);
    popupSlot.appendChild(ambientPanel.el);
  }

  dock.syncActivePopup(next);
  if (!skipResize) scheduleResize();
}

function resetPanelOverlaysSilent(): void {
  dismissConfirm();
  playlistPopover?.close();
  skinPanel.clearPreview();
  dock.collapseChapters();
  searchPanel.closeOverlays();
  episodesPanel.resetSearch();
  favPanel.resetFilter();
  queuePanel.resetFilter();
  if (activePopup !== 'none') {
    setPopup('none', true);
  }
}

function togglePopup(target: Exclude<ActivePopup, 'none'>): void {
  if (activePopup === target) {
    setPopup('none');
  } else {
    setPopup(target);
    if (target === 'search') searchPanel.openForSearch();
  }
}

function playAndPromote(item: Track): void {
  if (!item?.videoId) return;
  const key = trackIdentityKey(item);
  const exist = state.queue.findIndex((x) => trackIdentityKey(x) === key);
  if (exist >= 0) state.queue.splice(exist, 1);
  state.queue.unshift({ ...item });
  state.qIndex = 0;
  void ipc.saveQueue(state.queue, state.qIndex);
  syncListsToPet();
  void emit('player:play-track', { item });
  refreshAllViews();
}

function addToQueue(item: Track): void {
  if (!snapshot.item) {
    playAndPromote(item);
    return;
  }
  const key = trackIdentityKey(item);
  if (state.queue.some((x) => trackIdentityKey(x) === key)) {
    return;
  }
  state.queue.push({ ...item });
  void ipc.saveQueue(state.queue, state.qIndex);
  syncListsToPet();
  refreshAllViews();
}

function toggleFavoriteItem(item: Track): void {
  const key = trackIdentityKey(item);
  const idx = state.favorites.findIndex((x) => trackIdentityKey(x) === key);
  if (idx >= 0) {
    state.favorites.splice(idx, 1);
  } else {
    state.favorites.unshift({ ...item });
  }
  void ipc.saveFavorites(state.favorites);
  syncListsToPet();
  refreshAllViews();
}

async function backfillDurations(): Promise<void> {
  if (backfillRunning) return;
  const missing = new Set<string>();
  state.queue.forEach((t) => {
    if (!t.duration && !t.singleEpisode && resolveTrackSource(t) !== 'local') missing.add(t.videoId);
  });
  state.favorites.forEach((t) => {
    if (!t.duration && !t.singleEpisode && resolveTrackSource(t) !== 'local') missing.add(t.videoId);
  });
  getPlaylists().forEach((pl) => {
    pl.items.forEach((t) => {
      if (!t.duration && !t.singleEpisode && resolveTrackSource(t) !== 'local') missing.add(t.videoId);
    });
  });
  (state.recentHistory || []).forEach((t) => {
    if (!t.duration && !t.singleEpisode && resolveTrackSource(t) !== 'local') missing.add(t.videoId);
  });
  if (!missing.size) return;

  backfillRunning = true;
  try {
    const filled = await ipc.batchFillDurations([...missing]);
    const keys = Object.keys(filled);
    if (!keys.length) return;
    keys.forEach((id) => {
      const dur = filled[id];
      state.queue.forEach((t) => {
        if (t.videoId === id && !t.singleEpisode) t.duration = dur;
      });
      state.favorites.forEach((t) => {
        if (t.videoId === id && !t.singleEpisode) t.duration = dur;
      });
      getPlaylists().forEach((pl) => {
        pl.items.forEach((t) => {
          if (t.videoId === id && !t.singleEpisode) t.duration = dur;
        });
      });
      (state.recentHistory || []).forEach((t) => {
        if (t.videoId === id && !t.singleEpisode) t.duration = dur;
      });
    });
    syncListsToPet();
    refreshAllViews();
  } catch {
    // 静默
  } finally {
    backfillRunning = false;
  }
}

function bindLocalShortcuts(): void {
  // 纠偏 M-1：Space / ← / → / Ctrl+→ 仅作为主面板聚焦且非输入框时的窗口内局部快捷键
  window.addEventListener('keydown', (e) => {
    const el = document.activeElement as HTMLElement | null;
    const isInput =
      el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable);

    if (e.key === 'Escape' && !isInput) {
      if (activePopup !== 'none') setPopup('none');
      else void ipc.hidePanel();
      return;
    }
    if (isInput) return;

    if (e.code === 'Space') {
      e.preventDefault();
      void emit('player:media-command', 'toggle');
    } else if (e.ctrlKey && e.code === 'ArrowRight') {
      e.preventDefault();
      void emit('player:media-command', 'next_episode');
    } else if (e.code === 'ArrowRight') {
      e.preventDefault();
      void emit('player:seek-by', { delta: 5 });
    } else if (e.code === 'ArrowLeft') {
      e.preventDefault();
      void emit('player:seek-by', { delta: -5 });
    }
  });
}

async function bootstrap(): Promise<void> {
  // 首帧同步挂载播放坞与 4 个互斥面板，随后再从后端水合状态
  applyTheme(state.settings.theme);

  const root = document.getElementById('panel-app');
  if (!root) {
    void ipc.logFrontendDiag('panel', '#panel-app root missing');
    return;
  }
  popupSlot = document.createElement('div');
  popupSlot.className = 'rp-popup-slot';

  dock = new PlayerDock({
    onToggleSearch: () => togglePopup('search'),
    onToggleFavorites: () => togglePopup('favorites'),
    onToggleQueue: () => togglePopup('queue'),
    onToggleSkin: () => togglePopup('skin'),
    onMinimize: () => {
      skinPanel.clearPreview();
      void ipc.hidePanel();
    },
    onClose: () => {
      void emit('player:media-command', 'close');
      setPopup('none');
      void ipc.hidePanel();
    },
    onShowArtist: (item) => {
      const src = resolveTrackSource(item);
      if (src !== 'bilibili' && src !== 'youtube') return;
      if (state.settings.source !== src) {
        state.settings.source = src;
        void ipc.saveSettings(state.settings);
      }
      setPopup('search');
      searchPanel.showArtistResults(item.channel, () =>
        ipc.getAuthorVideos(item.videoId, item.channel, state.settings.artistSort === 'hot', src)
      );
    },
    onShowSimilar: (item) => {
      const src = resolveTrackSource(item);
      if (src !== 'bilibili' && src !== 'youtube') return;
      if (state.settings.source !== src) {
        state.settings.source = src;
        void ipc.saveSettings(state.settings);
      }
      setPopup('search');
      searchPanel.showSimilarResults(item.title || item.videoId, () =>
        ipc.getSimilarVideos(item.videoId, item.title || '', item.channel || '', src)
      );
    },
    onToggleFavCurrent: () => {
      if (!snapshot.item) {
        showToast('当前没有播放中的曲目', 'info');
        return;
      }
      toggleFavoriteItem(snapshot.item);
    },
    onOpenPlaylistPicker: (item, anchorEl) => {
      playlistPopover.open(item, anchorEl);
    },
    onToggleEpisodes: () => togglePopup('episodes'),
    onToggleAmbient: () => togglePopup('ambient'),
    onLayoutChanged: scheduleResize,
  });

  searchPanel = new SearchPanel({
    onClose: () => setPopup('none'),
    onPlayTrack: (it) => playAndPromote(it),
    onAddToQueue: (it) => addToQueue(it),
    onDirectPlayId: (vid, src, page) => {
      if (src === 'podcast' && vid.startsWith('pod:xyz:')) {
        const eid = vid.slice('pod:xyz:'.length);
        const url = `https://www.xiaoyuzhoufm.com/episode/${eid}`;
        showToast('正在解析小宇宙单集…', 'info');
        void ipc
          .resolveXiaoyuzhouEpisode(url)
          .then((ep) => {
            const tr: Track = {
              videoId: ep.videoId,
              title: ep.title,
              channel: ep.channel || '小宇宙',
              duration: ep.duration,
              vc: 0,
              source: 'podcast',
              thumb: ep.thumb,
              audioUrl: ep.audioUrl,
              feedUrl: ep.feedUrl,
            };
            const exist = state.queue.findIndex((x) => x.videoId === tr.videoId);
            if (exist >= 0) state.queue.splice(exist, 1);
            state.queue.unshift(tr);
            state.qIndex = 0;
            void ipc.saveQueue(state.queue, state.qIndex);
            syncListsToPet();
            void emit('player:play-podcast-episode', {
              item: tr,
              feedEpisodes: [],
              chapters: ep.chapters || [],
            });
            refreshAllViews();
          })
          .catch((e) => showToast(String(e), 'error'));
        return;
      }
      playAndPromote({
        videoId: vid,
        source: src,
        title: `视频 ${vid}`,
        channel: '',
        duration: '',
        vc: 0,
        page,
      });
    },
    onSearchSubmit: (q, src) => ipc.searchVideos(q, src),
    onSearchMore: () => ipc.searchMore(),
    onSuggest: (q, src) => ipc.searchSuggest(q, src),
    getSource: () => state.settings.source || 'bilibili',
    onChangeSource: (src: MediaSource) => {
      state.settings.source = src;
      void ipc.saveSettings(state.settings);
    },
    getRowState,
    getHistory: () => state.searchHistory,
    onSaveHistory: (hist) => {
      state.searchHistory = hist;
      void ipc.saveSearchHistory(hist);
    },
    getArtistSort: () => state.settings.artistSort,
    onChangeArtistSort: (sort: ArtistSort) => {
      state.settings.artistSort = sort;
      void ipc.saveSettings(state.settings);
    },
    getSettingsState: () => ({
      proxyMode: state.settings.proxyMode,
      customProxy: state.settings.customProxy,
      apiKey: state.settings.apiKey,
      effectiveProxy,
      enableSmtc: !!state.settings.enableSmtc,
      enableLoudnessNorm: state.settings.enableLoudnessNorm !== false,
      enableAudioFade: state.settings.enableAudioFade !== false,
      enablePetEasterEggs: state.settings.enablePetEasterEggs !== false,
      enableSpectrum: state.settings.enableSpectrum !== false,
    }),
    onSaveSettingsPartial: (partial) => {
      Object.assign(state.settings, partial);
      void ipc.saveSettings(state.settings);
    },
    onOpenYoutubeLogin: async () => {
      try {
        await ipc.openYoutubeLogin();
      } catch (e) {
        showToast(`打开登录窗口失败：${String(e)}`, 'error');
      }
    },
    onOpenBilibiliLogin: async () => {
      try {
        await ipc.openBilibiliLogin();
      } catch (e) {
        showToast(`打开 B站登录窗口失败：${String(e)}`, 'error');
      }
    },
    onOpenDataDir: async () => {
      try {
        await ipc.openDataDir();
      } catch (e) {
        showToast(`打开诊断日志目录失败：${String(e)}`, 'error');
      }
    },
    onTestProxy: (pm, cp) => ipc.testProxy(pm, cp),
    onExportBackup: async () => {
      const json = await ipc.exportBackup();
      const blob = new Blob([json], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `chaiyinyin_backup_${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
      showToast('已导出本地备份文件', 'success');
    },
    onImportBackup: async (json) => {
      try {
        state = await ipc.importBackup(json);
        applyTheme(state.settings.theme);
        searchPanel.syncSettingsUI();
        void emit('settings:episode-playmode-changed', getEpisodePlayMode());
        syncListsToPet();
        refreshAllViews();
        showToast('备份导入成功', 'success');
      } catch (e) {
        showToast(`导入失败：${String(e)}`, 'error');
      }
    },
    onClearProgress: async () => {
      const ok = await showConfirm({
        title: '清空播放进度',
        message: '清空所有曲目与合集的断点续播进度吗？',
        confirmText: '清空',
      });
      if (!ok) return;
      const n = await ipc.clearAllProgress();
      state.progressMap = {};
      state.collectionProgress = {};
      showToast(`已清空 ${n} 条播放进度`, 'success');
    },
    getLocalLibrary: () => state.localLibrary || [],
    onPickLocalFiles: async () => {
      try {
        const res = await ipc.pickLocalFiles();
        state.localLibrary = res.library;
        searchPanel.renderLocalLibrary();
        scheduleResize();
        if (res.added > 0) {
          showToast(
            res.skipped > 0
              ? `已导入 ${res.added} 首本地音频（跳过重复 ${res.skipped} 首）`
              : `已导入 ${res.added} 首本地音频`,
            'success'
          );
        }
      } catch (e) {
        showToast(`导入本地文件失败：${String(e)}`, 'error');
      }
    },
    onPickLocalFolder: async () => {
      try {
        const res = await ipc.pickLocalFolder();
        state.localLibrary = res.library;
        searchPanel.renderLocalLibrary();
        scheduleResize();
        if (res.added > 0) {
          showToast(
            res.skipped > 0
              ? `已导入 ${res.added} 首本地音频（跳过重复 ${res.skipped} 首）`
              : `已导入 ${res.added} 首本地音频`,
            'success'
          );
        }
      } catch (e) {
        showToast(`导入目录失败：${String(e)}`, 'error');
      }
    },
    onPlayAllLocal: (items) => {
      if (!items.length) return;
      state.queue = items.map((x) => ({ ...x }));
      state.qIndex = 0;
      void ipc.saveQueue(state.queue, state.qIndex);
      syncListsToPet();
      void emit('player:play-track', { item: state.queue[0] });
      refreshAllViews();
    },
    onRemoveLocalTrack: async (videoId) => {
      state.localLibrary = await ipc.removeLocalTrack(videoId);
      searchPanel.renderLocalLibrary();
      scheduleResize();
    },
    onRemoveLocalTracks: async (videoIds) => {
      try {
        state.localLibrary = await ipc.removeLocalTracks(videoIds);
        searchPanel.renderLocalLibrary();
        scheduleResize();
        showToast('已移除该文件夹', 'info');
      } catch (e) {
        showToast(`移除文件夹失败：${String(e)}`, 'error');
      }
    },
    onClearLocalLibrary: async () => {
      try {
        await ipc.clearLocalLibrary();
        state.localLibrary = [];
        searchPanel.setLocalMissingIds([]);
        searchPanel.renderLocalLibrary();
        scheduleResize();
        showToast('已清空本地曲库', 'info');
      } catch (e) {
        showToast(`清空本地曲库失败：${String(e)}`, 'error');
      }
    },
    onPruneLocalMissing: async () => {
      const res = await ipc.pruneLocalMissing();
      state.localLibrary = res.library;
      searchPanel.setLocalMissingIds([]);
      searchPanel.renderLocalLibrary();
      scheduleResize();
      showToast(`已清理 ${res.skipped} 条失效本地音频`, 'success');
    },
    onRevealLocalFile: async (localPath) => {
      try {
        await ipc.revealLocalFile(localPath);
      } catch (e) {
        showToast(String(e), 'error');
      }
    },
    onCheckLocalMissing: () => ipc.checkLocalMissing().catch(() => []),
    onPlayPodcastEpisode: (item, feedEpisodes, chapters) => {
      const exist = state.queue.findIndex((x) => x.videoId === item.videoId);
      if (exist >= 0) state.queue.splice(exist, 1);
      state.queue.unshift({ ...item });
      state.qIndex = 0;
      void ipc.saveQueue(state.queue, state.qIndex);
      syncListsToPet();
      void emit('player:play-podcast-episode', { item, feedEpisodes, chapters });
      refreshAllViews();
    },
    onAddManyToQueue: (items) => addManyToQueue(items),
    getPodcastPlayedIds: getPodcastPlayedSet,
    onTogglePodcastPlayed: (videoId, played) => {
      void ipc
        .markPodcastEpisodePlayed(videoId, played)
        .then((ids) => {
          state.podcastPlayedIds = ids;
          searchPanel.syncPodcastPlayed();
          showToast(played ? '已标为已听' : '已标为未听', 'info');
        })
        .catch((e) => showToast(`更新已听状态失败：${String(e)}`, 'error'));
    },
    onMarkPodcastsPlayed: (videoIds) => {
      if (!videoIds.length) return;
      const merged = [...videoIds, ...(state.podcastPlayedIds || [])];
      void ipc
        .savePodcastPlayedIds(merged)
        .then((ids) => {
          state.podcastPlayedIds = ids;
          searchPanel.syncPodcastPlayed();
          showToast(`已将 ${videoIds.length} 条单集标为已听`, 'success');
        })
        .catch((e) => showToast(`批量标记失败：${String(e)}`, 'error'));
    },
    onLayoutChanged: scheduleResize,
  });

  queuePanel = new QueuePanel({
    onClose: () => setPopup('none'),
    onPlayIndex: (idx) => {
      const item = state.queue[idx];
      if (!item) return;
      state.qIndex = idx;
      void ipc.saveQueue(state.queue, state.qIndex);
      syncListsToPet();
      void emit('player:play-track', { item });
      refreshAllViews();
    },
    onRemoveIndex: (idx) => {
      if (idx < 0 || idx >= state.queue.length) return;
      state.queue.splice(idx, 1);
      state.qIndex = computeNextQueueIndexAfterRemove(state.qIndex, idx, state.queue.length);
      void ipc.saveQueue(state.queue, state.qIndex);
      syncListsToPet();
      refreshAllViews();
      scheduleResize();
    },
    onMoveIndex: (fromIdx, toIdx) => {
      if (
        fromIdx === toIdx ||
        fromIdx < 0 ||
        toIdx < 0 ||
        fromIdx >= state.queue.length ||
        toIdx >= state.queue.length
      ) {
        return;
      }
      const [moved] = state.queue.splice(fromIdx, 1);
      state.queue.splice(toIdx, 0, moved);
      state.qIndex = computeNextQueueIndexAfterMove(state.qIndex, fromIdx, toIdx);
      void ipc.saveQueue(state.queue, state.qIndex);
      syncListsToPet();
      refreshAllViews();
    },
    onToggleFav: (item) => toggleFavoriteItem(item),
    onClearAll: async () => {
      if (!state.queue.length) return;
      const ok = await showConfirm({
        title: '清空队列',
        message: `确定清空播放队列（共 ${state.queue.length} 首）吗？`,
        confirmText: '清空',
      });
      if (!ok) return;
      state.queue = [];
      state.qIndex = -1;
      queuePanel.resetFilter();
      void ipc.saveQueue(state.queue, state.qIndex);
      syncListsToPet();
      refreshAllViews();
      scheduleResize();
    },
    onCycleMode: () => {
      const order: PlayMode[] = ['seq', 'all', 'one'];
      const next = order[(order.indexOf(state.settings.playMode) + 1) % order.length];
      state.settings.playMode = next;
      void ipc.saveSettings(state.settings);
      void emit('settings:playmode-changed', next);
      refreshAllViews();
    },
    onLayoutChanged: scheduleResize,
  });

  episodesPanel = new EpisodesPanel({
    onClose: () => setPopup('none'),
    onCycleMode: () => {
      const order: EpisodePlayMode[] = ['seq', 'shuffle', 'one'];
      const next = order[(order.indexOf(getEpisodePlayMode()) + 1) % order.length];
      state.settings.episodePlayMode = next;
      state.settings.episodeShuffle = next === 'shuffle';
      void ipc.saveSettings(state.settings);
      void emit('settings:episode-playmode-changed', next);
      if (activePopup === 'episodes') {
        episodesPanel.render(snapshot, next, false);
      }
    },
    onNextEpisode: () => {
      if ((snapshot.episodes?.length || 0) < 2) return;
      void emit('player:media-command', 'next_episode');
    },
    onToggleFavoriteEpisode: (item) => toggleFavoriteItem(item),
    isEpisodeFav,
  });

  playlistPopover = new PlaylistPopover({
    getPlaylists,
    onToggleTrack: (playlistId, track) => toggleTrackInCustomPlaylist(playlistId, track),
    onCreateAndAdd: (name, track) => {
      const created = createPlaylist(name, 'cyan');
      if (!created) return;
      const { playlists } = toggleTrackInPlaylist(getPlaylists(), created.id, track);
      persistPlaylists(playlists);
    },
  });

  favPanel = new FavoritesPanel({
    onClose: () => setPopup('none'),
    onPlay: (item) => playAndPromote(item),
    onRemoveFavorite: (item) => {
      toggleFavoriteItem(item);
      scheduleResize();
    },
    onToggleFavorite: (item) => toggleFavoriteItem(item),
    onAddToQueue: (item) => addToQueue(item),
    onRemoveHistory: (item) => {
      const keySrc = resolveTrackSource(item);
      const idKey = trackIdentityKey(item);
      state.recentHistory = (state.recentHistory || []).filter(
        (x) => !(resolveTrackSource(x) === keySrc && trackIdentityKey(x) === idKey)
      );
      void ipc.saveRecentHistory(state.recentHistory);
      syncListsToPet();
      refreshAllViews();
      scheduleResize();
    },
    onClearFavorites: async () => {
      if (!state.favorites.length) return;
      const ok = await showConfirm({
        title: '清空全部收藏',
        message: `确定清空全部收藏（共 ${state.favorites.length} 首）吗？`,
        confirmText: '清空',
      });
      if (!ok) return;
      state.favorites = [];
      favPanel.resetFilter();
      void ipc.saveFavorites([]);
      syncListsToPet();
      refreshAllViews();
      scheduleResize();
      showToast('已清空全部收藏', 'info');
    },
    onClearHistory: async () => {
      if (!(state.recentHistory || []).length) return;
      const ok = await showConfirm({
        title: '清空最近播放历史',
        message: `确定清空最近播放历史（共 ${state.recentHistory.length} 首）吗？`,
        confirmText: '清空',
      });
      if (!ok) return;
      state.recentHistory = [];
      favPanel.resetFilter();
      void ipc.saveRecentHistory([]);
      syncListsToPet();
      refreshAllViews();
      scheduleResize();
    },
    onCreatePlaylist: createPlaylist,
    onUpdatePlaylist: (id, name, color) => {
      const nowSec = Math.floor(Date.now() / 1000);
      const next = getPlaylists().map((p) =>
        p.id === id ? { ...p, name: name.trim().slice(0, 24), color, updatedAt: nowSec } : p
      );
      persistPlaylists(next);
      showToast(`已更新歌单「${name.trim()}」`, 'success');
    },
    onDeletePlaylist: async (playlist) => {
      const ok = await showConfirm({
        title: '删除歌单',
        message: `确定删除歌单「${playlist.name}」吗？不会删除默认收藏中的曲目。`,
        confirmText: '删除',
      });
      if (!ok) return;
      const next = getPlaylists().filter((p) => p.id !== playlist.id);
      persistPlaylists(next);
      scheduleResize();
      showToast(`已删除歌单「${playlist.name}」`, 'info');
    },
    onClearPlaylist: async (playlist) => {
      if (!playlist.items.length) return;
      const ok = await showConfirm({
        title: '清空歌单',
        message: `确定清空歌单「${playlist.name}」中的 ${playlist.items.length} 首曲目吗？`,
        confirmText: '清空',
      });
      if (!ok) return;
      const nowSec = Math.floor(Date.now() / 1000);
      const next = getPlaylists().map((p) =>
        p.id === playlist.id ? { ...p, items: [], updatedAt: nowSec } : p
      );
      favPanel.resetFilter();
      persistPlaylists(next);
      scheduleResize();
      showToast(`已清空歌单「${playlist.name}」`, 'info');
    },
    onRemoveFromPlaylist: (playlistId, item) => {
      const key = trackIdentityKey(item);
      const target = getPlaylists().find((p) => p.id === playlistId);
      if (!target) return;
      const nowSec = Math.floor(Date.now() / 1000);
      const next = getPlaylists().map((p) =>
        p.id === playlistId
          ? { ...p, items: p.items.filter((x) => trackIdentityKey(x) !== key), updatedAt: nowSec }
          : p
      );
      persistPlaylists(next);
      scheduleResize();
      showToast(`已从「${target.name}」移除`, 'info');
    },
    onToggleTrackInPlaylist: (playlistId, item) => toggleTrackInCustomPlaylist(playlistId, item),
    onPlayPlaylist: (items, label) => {
      if (!items.length) return;
      state.queue = items.map((x) => ({ ...x }));
      state.qIndex = 0;
      void ipc.saveQueue(state.queue, state.qIndex);
      syncListsToPet();
      void emit('player:play-track', { item: state.queue[0] });
      refreshAllViews();
      showToast(`已用「${label}」替换队列 (${items.length} 首)`, 'success');
    },
    onAppendPlaylist: (items, label) => {
      if (!items.length) return;
      addManyToQueue(items);
      void label;
    },
    onImportPlaylist: () => {
      void ipc
        .importPlaylistFile()
        .then((imported) => {
          if (!imported) return;
          state.playlists = [...getPlaylists(), imported];
          favPanel.selectPlaylist(imported.id);
          refreshAllViews();
          scheduleResize();
          showToast(`已导入歌单「${imported.name}」（${imported.items.length} 首）`, 'success');
        })
        .catch((e) => showToast(`导入歌单失败：${String(e)}`, 'error'));
    },
    onExportPlaylist: (playlist) => {
      void ipc
        .exportPlaylistFile(playlist.id)
        .then((saved) => {
          if (saved) showToast(`已导出歌单「${playlist.name}」`, 'success');
        })
        .catch((e) => showToast(`导出歌单失败：${String(e)}`, 'error'));
    },
    onOpenPlaylistPicker: (item, anchorEl) => {
      playlistPopover.open(item, anchorEl);
    },
    getRowState: getTrackRowState,
    isFav,
    onLayoutChanged: scheduleResize,
  });

  ambientPanel = new AmbientPanel({
    onClose: () => setPopup('none'),
    onUpdate: (partial) => {
      ambientState = { ...ambientState, ...partial };
      ambientPanel.render(ambientState);
      void emit('ambient:update', partial);
    },
  });

  skinPanel = new SkinPanel({
    onClose: () => setPopup('none'),
    onSelectTheme: (themeId) => {
      state.settings.theme = themeId;
      applyTheme(themeId);
      dock.syncThemeTitle(themeId);
      void ipc.saveSettings(state.settings);
    },
  });

  root.appendChild(popupSlot);
  root.appendChild(dock.el);

  refreshAllViews();
  bindLocalShortcuts();
  scheduleResize();

  try {
    const { payload, snap } = await fetchBootstrapWithRetry();
    state = payload.state;
    effectiveProxy = payload.effectiveProxy;
    snapshot = snap;
    applyTheme(state.settings.theme);
    searchPanel.syncSourceUI();
    searchPanel.syncSettingsUI();
    skinPanel.setCurrentTheme(state.settings.theme);
    ambientState = {
      ...DEFAULT_AMBIENT_SETTINGS,
      ...(state.settings.ambient || {}),
      enabled: false,
      running: false,
    };
    ambientPanel.render(ambientState);
    dock.syncAmbientState(false);
    void emit('ambient:request-state', {});
    const initialOpen = new URLSearchParams(window.location.search).get('open');
    if (initialOpen === 'search') {
      setPopup('search');
      searchPanel.openForSearch();
    } else if (initialOpen === 'settings') {
      setPopup('search');
      searchPanel.openForSettings();
    }
    refreshAllViews();
    scheduleResize();
  } catch (e) {
    void ipc.logFrontendDiag('panel', `bootstrap failed permanently: ${String(e)}`);
    showToast('后端状态加载失败，请查看诊断日志', 'error');
  }

  // 全局事件监听
  await listen<PlaybackSnapshot>('player:snapshot', (ev) => {
    const prev = snapshot;
    snapshot = ev.payload;
    if (!panelVisible) return;
    const epCountChanged = prev.episodes.length !== snapshot.episodes.length;
    const epChanged =
      prev.activeEpisodeVideoId !== snapshot.activeEpisodeVideoId ||
      prev.activeEpisodePage !== snapshot.activeEpisodePage;
    const onlyProgressChanged =
      prev.item?.videoId === snapshot.item?.videoId &&
      prev.status === snapshot.status &&
      prev.engine === snapshot.engine &&
      prev.chapters.length === snapshot.chapters.length &&
      !epCountChanged &&
      !epChanged;
    if (onlyProgressChanged) {
      dock.render(snapshot);
    } else {
      refreshAllViews();
      if (activePopup === 'episodes') {
        if ((snapshot.episodes?.length || 0) < 2) {
          setPopup('none');
        } else {
          if (epChanged) {
            episodesPanel.render(snapshot, getEpisodePlayMode(), true);
          }
          if (epCountChanged) {
            scheduleResize();
          }
        }
      }
    }
  });
  await listen<{
    queue: Track[];
    qIndex: number;
    favorites: Track[];
    recentHistory?: Track[];
  }>('lists:updated', (ev) => {
    state.queue = ev.payload.queue;
    state.qIndex = ev.payload.qIndex;
    state.favorites = ev.payload.favorites;
    if (Array.isArray(ev.payload.recentHistory)) {
      state.recentHistory = ev.payload.recentHistory;
    }
    refreshAllViews();
  });
  await listen<string[]>('podcast:played-updated', (ev) => {
    if (Array.isArray(ev.payload)) {
      state.podcastPlayedIds = ev.payload;
      searchPanel.syncPodcastPlayed();
    }
  });
  await listen<AmbientRuntimeState>('ambient:state', (ev) => {
    if (!ev.payload) return;
    ambientState = ev.payload;
    ambientPanel.render(ambientState);
    dock.syncAmbientState(!!ambientState.running);
  });
  await listen<SpectrumPayload>('audio:spectrum', (ev) => {
    if (!panelVisible) return;
    dock.renderSpectrum(ev.payload || null, state.settings.enableSpectrum !== false);
  });
  await listen<string>('theme:changed', (ev) => {
    state.settings.theme = ev.payload;
    applyTheme(ev.payload);
    skinPanel.setCurrentTheme(ev.payload);
    dock.syncThemeTitle(ev.payload);
  });
  await listen('theme:restore-preview', () => {
    skinPanel.clearPreview();
    applyTheme(state.settings.theme);
  });
  await listen<ToastPayload>('toast:notify', (ev) => {
    if (ev.payload?.msg) showToast(ev.payload.msg, ev.payload.level || 'info');
  });
  await listen<LocalImportResult>('local:library-updated', (ev) => {
    const res = ev.payload;
    if (!res) return;
    state.localLibrary = res.library || [];
    state.settings.source = 'local';
    void ipc.saveSettings(state.settings);
    if (activePopup !== 'search') {
      setPopup('search');
    } else {
      searchPanel.syncSourceUI();
      searchPanel.renderLocalLibrary();
      scheduleResize();
    }
    if (res.added > 0) {
      showToast(`拖放导入 ${res.added} 首本地音频`, 'success');
    } else if (res.skipped > 0) {
      showToast(`所选 ${res.skipped} 首已在本地曲库中`, 'info');
    } else {
      showToast('未检测到 MP3 / FLAC / M4A / WAV 文件', 'info');
    }
  });
  await listen('shortcut:open-search', () => {
    setPopup('search');
    searchPanel.openForSearch();
  });
  await listen('shortcut:open-settings', () => {
    setPopup('search');
    searchPanel.openForSettings();
  });
  await listen<boolean>('panel:visibility-changed', (ev) => {
    panelVisible = !!ev.payload;
    if (!panelVisible) {
      dock.renderSpectrum(null, false);
      // 取消挂起的 resize，避免隐藏瞬间对 DWM/WebView2 触发闪烁残影；
      // 仅向后端同步纯播放坞期望高度供下次展开使用，待窗口彻底隐藏后再静默卸载浮窗 DOM
      cancelPendingResize();
      const app = document.getElementById('panel-app');
      if (app) {
        const dockOnlyH = measureDockOnlyHeight(app);
        if (dockOnlyH > 0) void ipc.resizeAndAnchorPanel(dockOnlyH);
      }
      if (hideResetTimer !== null) window.clearTimeout(hideResetTimer);
      hideResetTimer = window.setTimeout(() => {
        hideResetTimer = null;
        if (!panelVisible) resetPanelOverlaysSilent();
      }, 160);
    } else {
      if (hideResetTimer !== null) {
        window.clearTimeout(hideResetTimer);
        hideResetTimer = null;
        resetPanelOverlaysSilent();
      }
      refreshAllViews();
      scheduleResize();
      void ipc
        .getPlaybackSnapshot()
        .then((s) => {
          snapshot = s;
          if (!panelVisible) return;
          refreshAllViews();
          scheduleResize();
        })
        .catch(() => {});
    }
  });

  void ipc.logFrontendDiag('panel', 'bootstrap ready');
}

void bootstrap();
