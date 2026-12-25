import type {
  ArtistSort,
  MediaSource,
  ProxyMode,
  RowState,
  SearchSort,
  SimilarResponse,
  Track,
} from '../types/models';
import { extractDirectMedia, fmtCount, parseAge, trackThumbUrl } from '../utils/format';
import {
  ICON_FILE_AUDIO,
  ICON_FOLDER,
  ICON_PLAY,
  ICON_PLUS,
  ICON_SEARCH,
  ICON_SLIDERS,
  ICON_SPIN,
  ICON_TRASH,
  ICON_WAVE,
  ICON_X,
} from '../utils/icons';
import { appendTrackHighlightedText, searchTracks } from '../utils/track-search';
import { partitionLocalLibrary } from '../utils/local-folders';
import { showConfirm } from './confirm-dialog';
import { PodcastPane } from './podcast-pane';
import { showToast } from './toast';

export interface SearchPanelHandlers {
  onClose: () => void;
  onPlayTrack: (item: Track) => void;
  onAddToQueue: (item: Track) => void;
  onDirectPlayId: (videoId: string, source: MediaSource, page?: number) => void;
  onSearchSubmit: (q: string, source: MediaSource) => Promise<{ items: Track[]; hasMore: boolean }>;
  onSearchMore: () => Promise<{ items: Track[]; hasMore: boolean }>;
  onSuggest: (q: string, source: MediaSource) => Promise<string[]>;
  getSource: () => MediaSource;
  onChangeSource: (source: MediaSource) => void;
  getRowState: (videoId: string) => RowState;
  getHistory: () => string[];
  onSaveHistory: (history: string[]) => void;
  getArtistSort: () => ArtistSort;
  onChangeArtistSort: (sort: ArtistSort) => void;
  getSettingsState: () => {
    proxyMode: ProxyMode;
    customProxy: string;
    apiKey: string;
    effectiveProxy: string | null;
    enableSmtc: boolean;
    enableLoudnessNorm: boolean;
    enableAudioFade: boolean;
    enablePetEasterEggs: boolean;
    enableSpectrum: boolean;
  };
  onSaveSettingsPartial: (partial: {
    proxyMode?: ProxyMode;
    customProxy?: string;
    apiKey?: string;
    enableSmtc?: boolean;
    enableLoudnessNorm?: boolean;
    enableAudioFade?: boolean;
    enablePetEasterEggs?: boolean;
    enableSpectrum?: boolean;
  }) => void;
  onOpenYoutubeLogin: () => Promise<void>;
  onOpenBilibiliLogin: () => Promise<void>;
  onOpenDataDir: () => Promise<void>;
  onTestProxy: (proxyMode: ProxyMode, customProxy: string) => Promise<{ ok: boolean; message: string }>;
  onExportBackup: () => Promise<void>;
  onImportBackup: (json: string) => Promise<void>;
  onClearProgress: () => Promise<void>;
  getLocalLibrary: () => Track[];
  onPickLocalFiles: () => Promise<void>;
  onPickLocalFolder: () => Promise<void>;
  onPlayAllLocal: (items: Track[]) => void;
  onRemoveLocalTrack: (videoId: string) => Promise<void>;
  onRemoveLocalTracks: (videoIds: string[]) => Promise<void>;
  onClearLocalLibrary: () => Promise<void>;
  onPruneLocalMissing: () => Promise<void>;
  onRevealLocalFile: (localPath: string) => Promise<void>;
  onCheckLocalMissing: () => Promise<string[]>;
  onPlayPodcastEpisode: (
    item: Track,
    feedEpisodes: Array<Track & { durationSecs?: number; chapters?: import('../types/models').Chapter[] }>,
    chapters: import('../types/models').Chapter[]
  ) => void;
  onAddManyToQueue: (items: Track[]) => void;
  getPodcastPlayedIds: () => Set<string>;
  onTogglePodcastPlayed: (videoId: string, played: boolean) => void;
  onMarkPodcastsPlayed: (videoIds: string[]) => void;
  onLayoutChanged: () => void;
}

export class SearchPanel {
  el: HTMLElement;
  private qEl: HTMLInputElement;
  private qClearBtn: HTMLButtonElement;
  private goBtn: HTMLButtonElement;
  private sugEl: HTMLElement;
  private similarBarEl: HTMLElement;
  private sortBarEl: HTMLElement;
  private sortSegEl: HTMLElement;
  private sortCtxEl: HTMLElement;
  private listEl: HTMLElement;
  private localToolbarEl: HTMLElement;
  private localPruneBtn: HTMLButtonElement;
  private localPlayAllBtn: HTMLButtonElement;
  private localClearBtn: HTMLButtonElement;
  private localDirBarEl: HTMLElement;
  private localDirTitleEl: HTMLElement;
  private localDirDelBtn: HTMLButtonElement;
  private localSearchWrapEl: HTMLElement;
  private localSearchInputEl: HTMLInputElement;
  private localSearchClearBtn: HTMLButtonElement;
  private localMatchStatEl: HTMLElement;
  private localListEl: HTMLElement;
  private podcastPaneEl: HTMLElement;
  private podcastPane: PodcastPane;
  private settingsEl: HTMLElement;
  private proxyInputEl: HTMLInputElement;
  private apiInputEl: HTMLInputElement;
  private proxyTestBtn: HTMLButtonElement;
  private gearBtn: HTMLButtonElement;
  private fileInputEl: HTMLInputElement;

  private handlers: SearchPanelHandlers;
  private searchOriginal: Track[] = [];
  private searchRendered: Track[] = [];
  private localSearchQuery = '';
  private localFiltered: Track[] = [];
  private localMissingIds = new Set<string>();
  private activeLocalDirKey: string | null = null;
  private artistMode = false;
  private artistAuthor = '';
  private artistReqSeq = 0;
  private similarMode = false;
  private similarSeedTitle = '';
  private similarTags: string[] = [];
  private similarFilteredKnown = 0;
  private similarReqSeq = 0;
  private searchSort: SearchSort = 'rel';
  private hasMore = false;
  private busyMore = false;
  private sugSeq = 0;
  private sugTimer: number | null = null;
  private sugItems: string[] = [];
  private sugActiveIdx = -1;

  constructor(handlers: SearchPanelHandlers) {
    this.handlers = handlers;
    this.el = document.createElement('div');
    this.el.className = 'rp-card';
    this.el.innerHTML = `
      <div class="rp-phead">
        <span class="rp-ptitle">音频搜索</span>
        <button class="rp-btn rp-gear" title="桌面设置">${ICON_SLIDERS}</button>
        <button class="rp-btn rp-sclose" title="关闭">${ICON_X}</button>
      </div>
      <div class="rp-src-tabs" role="tablist" aria-label="音源切换">
        <button class="rp-src-opt" data-src="bilibili" type="button">B站</button>
        <button class="rp-src-opt" data-src="youtube" type="button">YouTube</button>
        <button class="rp-src-opt" data-src="podcast" type="button">播客</button>
        <button class="rp-src-opt" data-src="local" type="button">本地</button>
      </div>
      <div class="rp-searchwrap">
        <div class="rp-searchrow">
          <div class="rp-input-box">
            <input class="rp-q" type="text" placeholder="搜 B站关键词，或粘贴 BV 号 / 链接" />
            <button class="rp-btn rp-qclear" title="清空">${ICON_X}</button>
          </div>
          <button class="rp-btn rp-go" title="搜索">${ICON_SEARCH}</button>
        </div>
        <div class="rp-sugwrap"></div>
      </div>
      <div class="rp-similar-bar" style="display:none"></div>
      <div class="rp-sortbar">
        <div class="rp-sort-seg"></div>
        <span class="rp-sort-ctx"></span>
        <button class="rp-itembtn rp-sort-clear" type="button" title="清空搜索结果">${ICON_TRASH}</button>
      </div>
      <div class="rp-list rp-results"></div>
      <div class="rp-local-toolbar" style="display:none">
        <button class="rp-mini-btn rp-local-btn rp-local-pick-files" type="button">${ICON_FILE_AUDIO}<span>导入文件</span></button>
        <button class="rp-mini-btn rp-local-btn rp-local-pick-dir" type="button">${ICON_FOLDER}<span>导入目录</span></button>
        <button class="rp-mini-btn rp-local-btn rp-local-play-all" type="button" title="按当前列表全部播放">${ICON_PLAY}<span>全播</span></button>
        <button class="rp-mini-btn rp-local-btn rp-local-prune" type="button" title="清理已移动或删除的失效条目" style="display:none">${ICON_TRASH}<span>清理</span></button>
        <button class="rp-btn rp-local-clear" type="button" title="清空本地曲库">${ICON_TRASH}</button>
      </div>
      <div class="rp-local-dirbar" style="display:none">
        <button class="rp-mini-btn rp-local-dirback" type="button">← 返回</button>
        <span class="rp-local-dirtitle"></span>
        <button class="rp-itembtn rp-local-dirdel" type="button" title="移除该文件夹">${ICON_TRASH}</button>
      </div>
      <div class="rp-list-searchwrap rp-local-searchwrap" style="display:none">
        <input class="rp-list-q rp-local-q" type="text" placeholder="筛选本地曲目：歌名 / 歌手 / 拼音" autocomplete="off" spellcheck="false" />
        <span class="rp-list-match-stat rp-local-match-stat"></span>
        <button class="rp-btn rp-list-qclear rp-local-qclear" type="button" title="清空筛选">${ICON_X}</button>
      </div>
      <div class="rp-list rp-local-list" style="display:none"></div>
      <div class="rp-podcast-pane" style="display:none"></div>
      <div class="rp-settings">
        <div class="rp-set-title">
          <span>桌面设置</span>
          <button class="rp-set-ghost-btn rp-clear-prog" type="button" title="清空全部断点进度">清空进度</button>
        </div>
        <div class="rp-set-row">
          <span class="rp-set-label">代理(YT)</span>
          <div class="rp-set-seg" data-group="proxy">
            <button class="rp-seg-btn" type="button" data-val="system">系统</button>
            <button class="rp-seg-btn" type="button" data-val="custom">自定义</button>
            <button class="rp-seg-btn" type="button" data-val="direct">直连</button>
          </div>
        </div>
        <div class="rp-set-row rp-custom-proxy-row">
          <span class="rp-set-label">代理地址</span>
          <input class="rp-input rp-proxy-in" type="text" placeholder="http://127.0.0.1:7890" />
          <button class="rp-mini-btn rp-proxy-test" type="button">测速</button>
        </div>
        <div class="rp-set-sep" role="separator"></div>
        <div class="rp-set-row rp-set-toggle-row" data-toggle="smtc" title="开启后在 Windows 锁屏和音量浮层显示播放信息并响应媒体键">
          <span class="rp-set-label">锁屏媒体</span>
          <button class="rp-switch" type="button" role="switch" aria-checked="false" data-setting="smtc" aria-label="锁屏媒体">
            <span class="rp-switch-knob"></span>
          </button>
        </div>
        <div class="rp-set-row rp-set-toggle-row" data-toggle="loudness" title="使用 Web Audio 软压限平滑不同视频响度差（对 B站纯音频等直连流生效）">
          <span class="rp-set-label">响度均衡</span>
          <button class="rp-switch" type="button" role="switch" aria-checked="true" data-setting="loudness" aria-label="响度均衡">
            <span class="rp-switch-knob"></span>
          </button>
        </div>
        <div class="rp-set-row rp-set-toggle-row" data-toggle="fade" title="切歌、播放与暂停时执行 0.5 秒平滑音量淡入淡出">
          <span class="rp-set-label">淡入淡出</span>
          <button class="rp-switch" type="button" role="switch" aria-checked="true" data-setting="fade" aria-label="淡入淡出">
            <span class="rp-switch-knob"></span>
          </button>
        </div>
        <div class="rp-set-row rp-set-toggle-row" data-toggle="easter" title="大柴犬形态的深夜行为彩蛋与摸头互动">
          <span class="rp-set-label">大柴彩蛋</span>
          <button class="rp-switch" type="button" role="switch" aria-checked="true" data-setting="easter" aria-label="大柴彩蛋">
            <span class="rp-switch-knob"></span>
          </button>
        </div>
        <div class="rp-set-row rp-set-toggle-row" data-toggle="spectrum" title="仅对 B站 / 播客 / 本地原生直连流生效，暂停自动停采；播 YouTube 柔和回退">
          <span class="rp-set-label">真频谱律动</span>
          <button class="rp-switch" type="button" role="switch" aria-checked="true" data-setting="spectrum" aria-label="真频谱律动">
            <span class="rp-switch-knob"></span>
          </button>
        </div>
        <div class="rp-set-sep" role="separator"></div>
        <div class="rp-set-row">
          <span class="rp-set-label">账号登录</span>
          <div class="rp-set-actions rp-login-btns">
            <button class="rp-mini-btn rp-bili-login" type="button">哔哩哔哩</button>
            <button class="rp-mini-btn rp-yt-login" type="button">YouTube</button>
          </div>
        </div>
        <div class="rp-set-row">
          <span class="rp-set-label">API Key</span>
          <input class="rp-input rp-api-in" type="password" placeholder="可选，搜索兜底" />
        </div>
        <div class="rp-set-row">
          <span class="rp-set-label">本地备份</span>
          <div class="rp-set-actions">
            <button class="rp-mini-btn rp-exp-btn" type="button">导出</button>
            <button class="rp-mini-btn rp-imp-btn" type="button">导入</button>
          </div>
          <input class="rp-imp-file" type="file" accept=".json" style="display:none" />
        </div>
        <div class="rp-set-row">
          <span class="rp-set-label">诊断日志</span>
          <div class="rp-set-actions">
            <button class="rp-mini-btn rp-open-data-dir" type="button">打开日志目录</button>
          </div>
        </div>
      </div>
    `;

    this.qEl = this.el.querySelector('.rp-q')!;
    this.qClearBtn = this.el.querySelector('.rp-qclear')!;
    this.goBtn = this.el.querySelector('.rp-go')!;
    this.sugEl = this.el.querySelector('.rp-sugwrap')!;
    this.similarBarEl = this.el.querySelector('.rp-similar-bar')!;
    this.sortBarEl = this.el.querySelector('.rp-sortbar')!;
    this.sortSegEl = this.el.querySelector('.rp-sort-seg')!;
    this.sortCtxEl = this.el.querySelector('.rp-sort-ctx')!;
    this.listEl = this.el.querySelector('.rp-results')!;
    this.localToolbarEl = this.el.querySelector('.rp-local-toolbar')!;
    this.localPruneBtn = this.el.querySelector('.rp-local-prune')!;
    this.localPlayAllBtn = this.el.querySelector('.rp-local-play-all')!;
    this.localClearBtn = this.el.querySelector('.rp-local-clear')!;
    this.localDirBarEl = this.el.querySelector('.rp-local-dirbar')!;
    this.localDirTitleEl = this.el.querySelector('.rp-local-dirtitle')!;
    this.localDirDelBtn = this.el.querySelector('.rp-local-dirdel')!;
    this.localSearchWrapEl = this.el.querySelector('.rp-local-searchwrap')!;
    this.localSearchInputEl = this.el.querySelector('.rp-local-q')!;
    this.localSearchClearBtn = this.el.querySelector('.rp-local-qclear')!;
    this.localMatchStatEl = this.el.querySelector('.rp-local-match-stat')!;
    this.localListEl = this.el.querySelector('.rp-local-list')!;
    this.podcastPaneEl = this.el.querySelector('.rp-podcast-pane')!;
    this.podcastPane = new PodcastPane({
      onPlayEpisode: (item, feedEpisodes, chapters) =>
        this.handlers.onPlayPodcastEpisode(item, feedEpisodes, chapters),
      onAddToQueue: (item) => this.handlers.onAddToQueue(item),
      onAddManyToQueue: (items) => this.handlers.onAddManyToQueue(items),
      getRowState: (vid) => this.handlers.getRowState(vid),
      getPlayedIds: () => this.handlers.getPodcastPlayedIds(),
      onToggleEpisodePlayed: (vid, played) => this.handlers.onTogglePodcastPlayed(vid, played),
      onMarkEpisodesPlayed: (vids) => this.handlers.onMarkPodcastsPlayed(vids),
      onLayoutChanged: () => this.handlers.onLayoutChanged(),
    });
    this.podcastPaneEl.appendChild(this.podcastPane.el);
    this.settingsEl = this.el.querySelector('.rp-settings')!;
    this.proxyInputEl = this.el.querySelector('.rp-proxy-in')!;
    this.apiInputEl = this.el.querySelector('.rp-api-in')!;
    this.proxyTestBtn = this.el.querySelector('.rp-proxy-test')!;
    this.gearBtn = this.el.querySelector('.rp-gear')!;
    this.fileInputEl = this.el.querySelector('.rp-imp-file')!;

    this.bindEvents();
    this.syncSourceUI();
  }

  syncSourceUI(): void {
    const src = this.handlers.getSource();
    this.el.querySelectorAll<HTMLButtonElement>('.rp-src-opt').forEach((b) => {
      b.classList.toggle('rp-active', b.dataset.src === src);
    });
    const isRemote = src === 'bilibili' || src === 'youtube';
    const isLocal = src === 'local';
    const isPodcast = src === 'podcast';

    this.el.dataset.sourceMode = src;
    (this.el.querySelector('.rp-searchwrap') as HTMLElement).style.display = isRemote ? '' : 'none';
    if (!isRemote || !this.similarMode || !this.similarTags.length) {
      this.similarBarEl.style.display = 'none';
    } else {
      this.similarBarEl.style.display = 'flex';
    }
    this.sortBarEl.style.display = isRemote ? '' : 'none';
    this.listEl.style.display = isRemote ? '' : 'none';
    this.localToolbarEl.style.display = isLocal ? 'flex' : 'none';
    this.localListEl.style.display = isLocal ? '' : 'none';
    this.podcastPaneEl.style.display = isPodcast ? '' : 'none';
    if (!isLocal) {
      this.localDirBarEl.style.display = 'none';
      this.localSearchWrapEl.style.display = 'none';
    }

    if (isRemote) {
      this.qEl.placeholder =
        src === 'bilibili'
          ? '搜 B站关键词，或粘贴 BV 号 / 链接'
          : '搜 YouTube，或粘贴视频 ID / 链接';
    }
    if (isLocal) {
      this.renderLocalLibrary();
    }
  }

  private bindEvents(): void {
    this.el.querySelectorAll<HTMLButtonElement>('.rp-src-opt').forEach((btn) => {
      btn.addEventListener('click', () => {
        const next = btn.dataset.src as MediaSource;
        if (!next || next === this.handlers.getSource()) return;
        this.artistMode = false;
        this.artistReqSeq++;
        this.clearSimilarMode();
        this.handlers.onChangeSource(next);
        this.hideSuggest();
        if (this.settingsEl.classList.contains('rp-show')) {
          this.syncSourceUI();
          return;
        }
        this.syncSourceUI();
        if (next === 'local') {
          this.renderLocalLibrary();
          this.localListEl.scrollTop = 0;
          void this.handlers.onCheckLocalMissing().then((ids) => this.setLocalMissingIds(ids));
          this.handlers.onLayoutChanged();
          return;
        }
        if (next === 'podcast') {
          void this.podcastPane.open();
          this.handlers.onLayoutChanged();
          return;
        }
        const q = this.qEl.value.trim();
        this.listEl.scrollTop = 0;
        if (q) {
          void this.doSearch();
        } else {
          this.renderHistory();
          this.handlers.onLayoutChanged();
        }
      });
    });

    this.el.querySelector('.rp-local-pick-files')!.addEventListener('click', () => {
      void this.handlers.onPickLocalFiles();
    });
    this.el.querySelector('.rp-local-pick-dir')!.addEventListener('click', () => {
      void this.handlers.onPickLocalFolder();
    });
    this.localPlayAllBtn.addEventListener('click', () => {
      const valid = this.localFiltered.filter((t) => !this.localMissingIds.has(t.videoId));
      if (!valid.length) {
        showToast('没有可播放的本地音频', 'info');
        return;
      }
      this.handlers.onPlayAllLocal(valid);
    });
    this.localPruneBtn.addEventListener('click', () => {
      void this.handlers.onPruneLocalMissing();
    });
    this.localClearBtn.addEventListener('click', async () => {
      const library = this.handlers.getLocalLibrary();
      if (!library.length) return;
      const ok = await showConfirm({
        title: '清空本地曲库',
        message: `确定清空本地曲库（共 ${library.length} 首）吗？不会删除硬盘原文件。`,
        confirmText: '清空',
      });
      if (!ok) return;
      this.localSearchQuery = '';
      this.localSearchInputEl.value = '';
      this.activeLocalDirKey = null;
      await this.handlers.onClearLocalLibrary();
      this.localListEl.scrollTop = 0;
    });
    this.el.querySelector('.rp-local-dirback')!.addEventListener('click', () => {
      this.activeLocalDirKey = null;
      this.localSearchQuery = '';
      this.localSearchInputEl.value = '';
      this.renderLocalLibrary();
      this.localListEl.scrollTop = 0;
      this.handlers.onLayoutChanged();
    });
    this.localDirDelBtn.addEventListener('click', async () => {
      if (!this.activeLocalDirKey) return;
      const { folders } = partitionLocalLibrary(this.handlers.getLocalLibrary());
      const cur = folders.find((g) => g.key === this.activeLocalDirKey);
      if (!cur) return;
      const ok = await showConfirm({
        title: '移除文件夹',
        message: `确定从曲库移除「${cur.name}」（共 ${cur.tracks.length} 首）吗？不会删除硬盘原文件。`,
        confirmText: '移除',
      });
      if (!ok) return;
      this.activeLocalDirKey = null;
      this.localSearchQuery = '';
      this.localSearchInputEl.value = '';
      await this.handlers.onRemoveLocalTracks(cur.tracks.map((t) => t.videoId));
      this.localListEl.scrollTop = 0;
    });
    this.el.querySelector('.rp-sort-clear')!.addEventListener('click', () => {
      this.qEl.value = '';
      this.qClearBtn.classList.remove('rp-show');
      this.artistMode = false;
      this.artistAuthor = '';
      this.clearSimilarMode();
      this.searchOriginal = [];
      this.searchRendered = [];
      this.hasMore = false;
      this.renderSortBar();
      this.renderHistory();
      this.listEl.scrollTop = 0;
      this.handlers.onLayoutChanged();
    });
    this.localSearchInputEl.addEventListener('input', () => {
      this.localSearchQuery = this.localSearchInputEl.value;
      this.renderLocalLibrary();
      this.localListEl.scrollTop = 0;
      this.handlers.onLayoutChanged();
    });
    this.localSearchInputEl.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        const firstValid = this.localFiltered.find((t) => !this.localMissingIds.has(t.videoId));
        if (firstValid) this.handlers.onPlayTrack(firstValid);
      } else if (e.key === 'Escape' && this.localSearchInputEl.value) {
        e.preventDefault();
        e.stopPropagation();
        this.localSearchQuery = '';
        this.localSearchInputEl.value = '';
        this.renderLocalLibrary();
        this.localListEl.scrollTop = 0;
        this.handlers.onLayoutChanged();
      }
    });
    this.localSearchClearBtn.addEventListener('click', () => {
      this.localSearchQuery = '';
      this.localSearchInputEl.value = '';
      this.renderLocalLibrary();
      this.localListEl.scrollTop = 0;
      this.handlers.onLayoutChanged();
      this.localSearchInputEl.focus();
    });

    this.el.querySelector('.rp-sclose')!.addEventListener('click', () => {
      this.hideSuggest();
      this.handlers.onClose();
    });

    this.gearBtn.addEventListener('click', () => this.toggleSettings());

    this.qClearBtn.addEventListener('click', () => {
      this.qEl.value = '';
      this.qClearBtn.classList.remove('rp-show');
      this.hideSuggest();
      this.qEl.focus();
    });

    this.goBtn.addEventListener('click', () => void this.doSearch());

    this.qEl.addEventListener('input', () => {
      const raw = this.qEl.value;
      this.qClearBtn.classList.toggle('rp-show', raw.length > 0);
      const trimmed = raw.trim();
      if (this.sugTimer !== null) window.clearTimeout(this.sugTimer);
      if (trimmed.length < 2 || extractDirectMedia(trimmed) !== null) {
        this.hideSuggest();
        return;
      }
      this.sugTimer = window.setTimeout(() => void this.fetchSuggest(trimmed), 280);
    });

    this.qEl.addEventListener('keydown', (e) => {
      const sugVisible = this.sugEl.classList.contains('rp-show') && this.sugItems.length > 0;
      if (e.key === 'ArrowDown' && sugVisible) {
        e.preventDefault();
        this.sugActiveIdx = (this.sugActiveIdx + 1) % this.sugItems.length;
        this.highlightSuggest();
        return;
      }
      if (e.key === 'ArrowUp' && sugVisible) {
        e.preventDefault();
        this.sugActiveIdx = (this.sugActiveIdx - 1 + this.sugItems.length) % this.sugItems.length;
        this.highlightSuggest();
        return;
      }
      if (e.key === 'Escape') {
        if (sugVisible) {
          e.stopPropagation();
          this.hideSuggest();
        }
        return;
      }
      if (e.key === 'Enter') {
        if (sugVisible && this.sugActiveIdx >= 0) {
          this.qEl.value = this.sugItems[this.sugActiveIdx];
          this.qClearBtn.classList.add('rp-show');
        }
        this.hideSuggest();
        void this.doSearch();
      }
    });

    this.qEl.addEventListener('blur', () => {
      window.setTimeout(() => this.hideSuggest(), 150);
    });

    // 粘贴 YouTube / B站 ID 或链接直接播放
    this.qEl.addEventListener('change', () => {
      const raw = this.qEl.value.trim();
      const direct = extractDirectMedia(raw);
      if (direct) {
        this.qEl.value = '';
        this.qClearBtn.classList.remove('rp-show');
        this.hideSuggest();
        this.handlers.onDirectPlayId(direct.videoId, direct.source, direct.page);
      }
    });

    // 滚动分页
    this.listEl.addEventListener('scroll', () => {
      if (this.artistMode || !this.hasMore || this.busyMore) return;
      if (this.listEl.scrollHeight - this.listEl.scrollTop - this.listEl.clientHeight <= 56) {
        void this.loadMore();
      }
    });

    // 设置抽屉交互
    this.settingsEl.querySelectorAll<HTMLButtonElement>('[data-group="proxy"] .rp-seg-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const val = btn.dataset.val as ProxyMode;
        this.handlers.onSaveSettingsPartial({ proxyMode: val });
        this.syncSettingsUI();
      });
    });
    this.settingsEl.querySelectorAll<HTMLElement>('.rp-set-toggle-row').forEach((row) => {
      row.addEventListener('click', () => {
        const key = row.dataset.toggle;
        const cur = this.handlers.getSettingsState();
        if (key === 'smtc') {
          const next = !cur.enableSmtc;
          this.handlers.onSaveSettingsPartial({ enableSmtc: next });
          this.syncSettingsUI();
          showToast(next ? '已开启锁屏与音量浮层媒体显示' : '已隐藏锁屏与音量浮层媒体信息', 'info');
        } else if (key === 'loudness') {
          const next = !cur.enableLoudnessNorm;
          this.handlers.onSaveSettingsPartial({ enableLoudnessNorm: next });
          this.syncSettingsUI();
          showToast(next ? '已开启软响度均衡（直连流生效）' : '已关闭软响度均衡', 'info');
        } else if (key === 'fade') {
          const next = !cur.enableAudioFade;
          this.handlers.onSaveSettingsPartial({ enableAudioFade: next });
          this.syncSettingsUI();
          showToast(next ? '已开启 0.5s 淡入淡出' : '已关闭淡入淡出', 'info');
        } else if (key === 'easter') {
          const next = !cur.enablePetEasterEggs;
          this.handlers.onSaveSettingsPartial({ enablePetEasterEggs: next });
          this.syncSettingsUI();
          showToast(next ? '已开启大柴犬时段彩蛋与摸头互动' : '已关闭大柴犬彩蛋与摸头互动', 'info');
        } else if (key === 'spectrum') {
          const next = !cur.enableSpectrum;
          this.handlers.onSaveSettingsPartial({ enableSpectrum: next });
          this.syncSettingsUI();
          showToast(next ? '已开启实时频谱与桌宠真律动' : '已关闭实时频谱采样', 'info');
        }
      });
    });
    this.proxyInputEl.addEventListener('change', () => {
      const val = this.proxyInputEl.value.trim();
      if (val) {
        this.handlers.onSaveSettingsPartial({ proxyMode: 'custom', customProxy: val });
        this.syncSettingsUI();
        showToast(`已切换为自定义代理：${val}`, 'success');
      } else {
        this.handlers.onSaveSettingsPartial({ customProxy: '' });
        showToast('代理地址已清空', 'info');
      }
    });
    this.apiInputEl.addEventListener('change', () => {
      this.handlers.onSaveSettingsPartial({ apiKey: this.apiInputEl.value.trim() });
      showToast('API Key 已保存', 'success');
    });
    this.proxyTestBtn.addEventListener('click', async () => {
      this.proxyTestBtn.disabled = true;
      this.proxyTestBtn.textContent = '…';
      try {
        const raw = this.proxyInputEl.value.trim();
        let cur = this.handlers.getSettingsState();
        let mode: ProxyMode = cur.proxyMode;
        if (raw && cur.proxyMode === 'system') {
          mode = 'custom';
          this.handlers.onSaveSettingsPartial({ proxyMode: 'custom', customProxy: raw });
          this.syncSettingsUI();
        } else if (cur.proxyMode === 'custom') {
          this.handlers.onSaveSettingsPartial({ customProxy: raw });
        }
        const res = await this.handlers.onTestProxy(mode, raw);
        showToast(res.message, res.ok ? 'success' : 'error');
      } finally {
        this.proxyTestBtn.disabled = false;
        this.proxyTestBtn.textContent = '测速';
      }
    });
    this.settingsEl.querySelector('.rp-yt-login')!.addEventListener('click', () => {
      void this.handlers.onOpenYoutubeLogin();
    });
    this.settingsEl.querySelector('.rp-bili-login')!.addEventListener('click', () => {
      void this.handlers.onOpenBilibiliLogin();
    });
    this.settingsEl.querySelector('.rp-open-data-dir')!.addEventListener('click', () => {
      void this.handlers.onOpenDataDir();
    });
    this.settingsEl.querySelector('.rp-exp-btn')!.addEventListener('click', () => {
      void this.handlers.onExportBackup();
    });
    this.settingsEl.querySelector('.rp-imp-btn')!.addEventListener('click', () => {
      this.fileInputEl.click();
    });
    this.fileInputEl.addEventListener('change', async () => {
      const file = this.fileInputEl.files?.[0];
      if (!file) return;
      const text = await file.text();
      await this.handlers.onImportBackup(text);
      this.fileInputEl.value = '';
    });
    this.settingsEl.querySelector('.rp-clear-prog')!.addEventListener('click', () => {
      void this.handlers.onClearProgress();
    });
  }

  openForSearch(): void {
    this.el.classList.remove('rp-settings-open');
    this.settingsEl.classList.remove('rp-show');
    this.gearBtn.classList.remove('rp-active');
    const src = this.handlers.getSource();
    this.syncSourceUI();
    if (src === 'local') {
      void this.handlers.onCheckLocalMissing().then((ids) => this.setLocalMissingIds(ids));
      this.handlers.onLayoutChanged();
      return;
    }
    if (src === 'podcast') {
      void this.podcastPane.open();
      this.handlers.onLayoutChanged();
      return;
    }
    this.artistMode = false;
    this.artistAuthor = '';
    this.searchOriginal = [];
    this.searchRendered = [];
    this.hasMore = false;
    this.renderSortBar();
    this.renderHistory();
    this.handlers.onLayoutChanged();
    window.setTimeout(() => this.qEl.focus(), 80);
  }

  openForSettings(): void {
    this.hideSuggest();
    this.el.classList.add('rp-settings-open');
    this.settingsEl.classList.add('rp-show');
    this.gearBtn.classList.add('rp-active');
    this.syncSettingsUI();
    this.handlers.onLayoutChanged();
  }

  closeOverlays(): void {
    this.hideSuggest();
    this.el.classList.remove('rp-settings-open');
    this.settingsEl.classList.remove('rp-show');
    this.gearBtn.classList.remove('rp-active');
  }

  toggleSettings(force?: boolean): void {
    const show = force !== undefined ? force : !this.settingsEl.classList.contains('rp-show');
    if (show) this.hideSuggest();
    this.el.classList.toggle('rp-settings-open', show);
    this.settingsEl.classList.toggle('rp-show', show);
    this.gearBtn.classList.toggle('rp-active', show);
    if (show) {
      this.syncSettingsUI();
    }
    this.handlers.onLayoutChanged();
  }

  syncSettingsUI(): void {
    const cur = this.handlers.getSettingsState();
    this.settingsEl.querySelectorAll<HTMLButtonElement>('[data-group="proxy"] .rp-seg-btn').forEach((b) => {
      b.classList.toggle('rp-active', b.dataset.val === cur.proxyMode);
    });
    const switchMap: Record<string, boolean> = {
      smtc: !!cur.enableSmtc,
      loudness: !!cur.enableLoudnessNorm,
      fade: !!cur.enableAudioFade,
      easter: !!cur.enablePetEasterEggs,
      spectrum: !!cur.enableSpectrum,
    };
    this.settingsEl.querySelectorAll<HTMLButtonElement>('.rp-switch[data-setting]').forEach((sw) => {
      const on = !!switchMap[sw.dataset.setting || ''];
      sw.classList.toggle('is-on', on);
      sw.setAttribute('aria-checked', on ? 'true' : 'false');
    });
    this.proxyInputEl.value = cur.customProxy;
    this.apiInputEl.value = cur.apiKey;
    this.proxyInputEl.placeholder =
      cur.proxyMode === 'system'
        ? cur.effectiveProxy
          ? `当前系统代理: ${cur.effectiveProxy}`
          : '未检测到系统代理（可输入自定义）'
        : 'http://127.0.0.1:7890';
    const customRow = this.settingsEl.querySelector('.rp-custom-proxy-row') as HTMLElement;
    customRow.style.opacity = cur.proxyMode === 'custom' ? '1' : '0.78';
  }

  private async fetchSuggest(q: string): Promise<void> {
    const seq = ++this.sugSeq;
    try {
      const list = await this.handlers.onSuggest(q, this.handlers.getSource());
      if (seq !== this.sugSeq) return; // 丢弃过期响应
      this.renderSuggest(list.slice(0, 8));
    } catch {
      // 联想失败静默
    }
  }

  private renderSuggest(list: string[]): void {
    this.sugItems = list;
    this.sugActiveIdx = -1;
    this.sugEl.textContent = '';
    if (!list.length) {
      const wasShown = this.sugEl.classList.contains('rp-show');
      this.sugEl.classList.remove('rp-show');
      if (wasShown) this.handlers.onLayoutChanged();
      return;
    }
    list.forEach((s, idx) => {
      const row = document.createElement('div');
      row.className = 'rp-sug';
      row.title = s;
      const ico = document.createElement('span');
      ico.className = 'rp-sugico';
      ico.innerHTML = ICON_SEARCH;
      const tx = document.createElement('span');
      tx.className = 'rp-sugtx';
      tx.textContent = s;
      row.appendChild(ico);
      row.appendChild(tx);
      row.addEventListener('mousedown', (e) => {
        e.preventDefault();
        this.qEl.value = s;
        this.qClearBtn.classList.add('rp-show');
        this.sugActiveIdx = idx;
        this.hideSuggest();
        void this.doSearch();
      });
      this.sugEl.appendChild(row);
    });
    this.sugEl.classList.add('rp-show');
    this.handlers.onLayoutChanged();
  }

  private highlightSuggest(): void {
    Array.from(this.sugEl.children).forEach((el, i) => {
      el.classList.toggle('rp-sug-act', i === this.sugActiveIdx);
    });
  }

  private hideSuggest(): void {
    const wasShown = this.sugEl.classList.contains('rp-show');
    this.sugEl.classList.remove('rp-show');
    this.sugItems = [];
    this.sugActiveIdx = -1;
    if (wasShown) this.handlers.onLayoutChanged();
  }

  private renderSkeleton(): void {
    this.listEl.textContent = '';
    for (let i = 0; i < 6; i++) {
      const row = document.createElement('div');
      row.className = 'rp-skrow';
      row.innerHTML = `
        <span class="rp-skthumb"></span>
        <span class="rp-sklines">
          <i class="rp-skline rp-l1"></i>
          <i class="rp-skline rp-l2"></i>
        </span>`;
      this.listEl.appendChild(row);
    }
    this.handlers.onLayoutChanged();
  }

  /** 已拍板决策 #3：搜索框下方 24px 紧凑分段排序条 */
  private renderSortBar(): void {
    const hasResults = this.searchOriginal.length > 0;
    this.sortBarEl.classList.toggle('rp-show', hasResults);
    if (!hasResults) return;

    this.sortSegEl.textContent = '';
    if (this.artistMode) {
      const cur = this.handlers.getArtistSort();
      const opts: Array<{ id: ArtistSort; label: string }> = [
        { id: 'hot', label: '热门' },
        { id: 'new', label: '最新' },
      ];
      opts.forEach((o) => {
        const b = document.createElement('button');
        b.className = 'rp-sort-opt' + (cur === o.id ? ' rp-active' : '');
        b.textContent = o.label;
        b.addEventListener('click', () => {
          this.handlers.onChangeArtistSort(o.id);
          this.renderSortBar();
          this.applySortAndRender();
        });
        this.sortSegEl.appendChild(b);
      });
      this.sortCtxEl.textContent = this.artistAuthor;
      this.sortCtxEl.title = '';
    } else {
      const opts: Array<{ id: SearchSort; label: string }> = [
        { id: 'rel', label: this.similarMode ? '猜你喜欢' : '默认' },
        { id: 'hot', label: '热门' },
        { id: 'new', label: '最新' },
      ];
      opts.forEach((o) => {
        const b = document.createElement('button');
        b.className = 'rp-sort-opt' + (this.searchSort === o.id ? ' rp-active' : '');
        b.textContent = o.label;
        b.addEventListener('click', () => {
          this.searchSort = o.id;
          this.renderSortBar();
          this.applySortAndRender();
        });
        this.sortSegEl.appendChild(b);
      });
      if (this.similarMode) {
        this.sortCtxEl.textContent = `共 ${this.searchOriginal.length} 条`;
        this.sortCtxEl.title =
          this.similarFilteredKnown > 0
            ? `基于「${this.similarSeedTitle}」与本地喜好重排，已自动过滤 ${this.similarFilteredKnown} 首已收藏/已在队列曲目`
            : `基于「${this.similarSeedTitle}」与本地喜好重排`;
      } else {
        this.sortCtxEl.textContent = `${this.searchOriginal.length} 条`;
        this.sortCtxEl.title = '';
      }
    }
  }

  private applySortAndRender(): void {
    // 严格保留 searchOriginal 原始获取序基准，避免多次排序后回不去默认序
    const list = this.searchOriginal.slice();
    if (this.artistMode) {
      if (this.handlers.getArtistSort() === 'hot') {
        list.sort((a, b) => (b.vc || 0) - (a.vc || 0));
      }
    } else {
      if (this.searchSort === 'hot') {
        list.sort((a, b) => (b.vc || 0) - (a.vc || 0));
      } else if (this.searchSort === 'new') {
        list.sort((a, b) => parseAge(a.pub) - parseAge(b.pub));
      }
    }
    this.searchRendered = list;
    this.listEl.textContent = '';
    this.appendRows(list, this.artistMode);
    this.updateMoreBar();
    this.handlers.onLayoutChanged();
  }

  private appendRows(items: Track[], showViews: boolean): void {
    items.forEach((it) => {
      const row = document.createElement('div');
      row.className = 'rp-item';
      row.dataset.videoId = it.videoId;
      row.dataset.views = showViews ? '1' : '';
      row.title = it.title || it.videoId;

      const thumb = document.createElement('img');
      thumb.className = 'rp-thumb';
      thumb.loading = 'lazy';
      thumb.referrerPolicy = 'no-referrer';
      thumb.alt = '';
      const thumbSrc = trackThumbUrl(it);
      if (thumbSrc) {
        thumb.src = thumbSrc;
      } else {
        thumb.style.visibility = 'hidden';
      }
      thumb.onerror = () => {
        thumb.style.visibility = 'hidden';
      };

      const main = document.createElement('div');
      main.className = 'rp-itemmain';
      const title = document.createElement('div');
      title.className = 'rp-itemtitle';
      title.textContent = it.title || it.videoId;
      const sub = document.createElement('div');
      sub.className = 'rp-itemsub';
      main.appendChild(title);
      main.appendChild(sub);

      const actBtn = document.createElement('button');
      actBtn.className = 'rp-itembtn rp-addbtn';
      actBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.handlers.onAddToQueue(it);
      });

      row.appendChild(thumb);
      row.appendChild(main);
      row.appendChild(actBtn);
      row.addEventListener('click', () => {
        this.handlers.onPlayTrack(it);
      });

      this.updateRowStateEl(row, it);
      this.listEl.appendChild(row);
    });
  }

  private updateRowStateEl(row: HTMLElement, it: Track): void {
    const st = this.handlers.getRowState(it.videoId);
    const showViews = row.dataset.views === '1';
    row.classList.toggle('rp-rowplaying', st === 'playing' || st === 'loading');

    const sub = row.querySelector('.rp-itemsub')!;
    const vc = it.vc ? ` · ${fmtCount(it.vc)}` : '';
    const dur = it.duration ? ` · ${it.duration}` : '';
    if (st === 'loading') {
      sub.innerHTML = `<span class="rp-badge-inline rp-badge-loading">加载中…</span>${vc}${dur}`;
    } else if (st === 'playing') {
      sub.innerHTML = `<span class="rp-badge-inline">正在播放</span>${vc}${dur}`;
    } else if (st === 'queued') {
      sub.textContent = `已在队列${vc}${dur}`;
    } else if (showViews) {
      sub.textContent = `${it.vc ? fmtCount(it.vc) : it.channel}${dur}`;
    } else {
      sub.textContent = `${it.channel}${vc}${dur}`;
    }

    const btn = row.querySelector('.rp-addbtn') as HTMLButtonElement;
    if (st === 'loading') {
      btn.classList.remove('rp-wave', 'rp-added');
      btn.innerHTML = ICON_SPIN;
      btn.title = '加载中…';
    } else if (st === 'playing') {
      btn.classList.remove('rp-added');
      btn.classList.add('rp-wave');
      btn.innerHTML = ICON_WAVE;
      btn.title = '正在播放';
    } else if (st === 'queued') {
      btn.classList.remove('rp-wave');
      btn.classList.add('rp-added');
      btn.innerHTML = ICON_PLUS;
      btn.title = '已在队列';
    } else {
      btn.classList.remove('rp-wave', 'rp-added');
      btn.innerHTML = ICON_PLUS;
      btn.title = '加入队列';
    }
  }

  setLocalMissingIds(ids: string[]): void {
    this.localMissingIds = new Set(ids);
    if (this.handlers.getSource() === 'local') {
      this.renderLocalLibrary();
    } else if (this.handlers.getSource() === 'podcast') {
      this.podcastPane.syncRowStates();
    }
  }

  private createLocalTrackRow(it: Track, titleHitIndices: number[]): HTMLElement {
    const missing = this.localMissingIds.has(it.videoId);
    const st = this.handlers.getRowState(it.videoId);
    const row = document.createElement('div');
    row.className =
      'rp-item' +
      (st === 'playing' || st === 'loading' ? ' rp-rowplaying' : '') +
      (missing ? ' rp-item-missing' : '');
    row.dataset.videoId = it.videoId;
    row.title = missing
      ? `${it.localPath || it.title}（文件已移动或删除）`
      : it.localPath || it.title;

    const main = document.createElement('div');
    main.className = 'rp-itemmain';
    const title = document.createElement('div');
    title.className = 'rp-itemtitle';
    appendTrackHighlightedText(title, it.title || it.videoId, titleHitIndices);

    const sub = document.createElement('div');
    sub.className = 'rp-itemsub';
    if (missing) {
      const badge = document.createElement('span');
      badge.className = 'rp-badge-missing';
      badge.textContent = '已失效';
      sub.appendChild(badge);
      if (it.channel) sub.appendChild(document.createTextNode(` · ${it.channel}`));
    } else {
      const parts: string[] = [];
      if (st === 'loading') parts.push('加载中…');
      else if (st === 'playing') parts.push('正在播放');
      else if (st === 'queued') parts.push('已在队列');
      if (it.channel) parts.push(it.channel);
      if (it.duration) parts.push(it.duration);
      sub.textContent = parts.join(' · ');
    }
    main.appendChild(title);
    if (sub.childNodes.length > 0) main.appendChild(sub);
    row.appendChild(main);

    if (!missing) {
      const addBtn = document.createElement('button');
      addBtn.className = 'rp-itembtn rp-addbtn' + (st === 'queued' ? ' rp-added' : '');
      addBtn.innerHTML = st === 'playing' ? ICON_WAVE : st === 'loading' ? ICON_SPIN : ICON_PLUS;
      addBtn.title = st === 'queued' ? '已在队列' : '加入队列';
      addBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.handlers.onAddToQueue(it);
      });
      row.appendChild(addBtn);

      if (it.localPath) {
        const revealBtn = document.createElement('button');
        revealBtn.className = 'rp-itembtn';
        revealBtn.innerHTML = ICON_FOLDER;
        revealBtn.title = '在资源管理器中定位文件';
        revealBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          void this.handlers.onRevealLocalFile(it.localPath!);
        });
        row.appendChild(revealBtn);
      }
    }

    const delBtn = document.createElement('button');
    delBtn.className = 'rp-itembtn';
    delBtn.innerHTML = ICON_X;
    delBtn.title = '从本地曲库移除';
    delBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      void this.handlers.onRemoveLocalTrack(it.videoId);
    });
    row.appendChild(delBtn);

    row.addEventListener('click', () => {
      if (missing) {
        showToast('该本地文件不存在或已被移动，可点顶部「清理」移除', 'error');
        return;
      }
      this.handlers.onPlayTrack(it);
    });
    return row;
  }

  renderLocalLibrary(): void {
    const library = this.handlers.getLocalLibrary();
    const isLocalTab = this.handlers.getSource() === 'local';
    const { folders, looseTracks } = partitionLocalLibrary(library);

    const activeGroup = this.activeLocalDirKey
      ? folders.find((g) => g.key === this.activeLocalDirKey) || null
      : null;
    if (!activeGroup) {
      this.activeLocalDirKey = null;
    }

    this.localPlayAllBtn.disabled = library.length === 0;
    this.localClearBtn.disabled = library.length === 0;

    const missingCount = library.filter((t) => this.localMissingIds.has(t.videoId)).length;
    this.localPruneBtn.style.display = missingCount > 0 ? 'inline-flex' : 'none';
    const pruneSpan = this.localPruneBtn.querySelector('span');
    if (pruneSpan) pruneSpan.textContent = `清理(${missingCount})`;

    this.localDirBarEl.style.display = isLocalTab && !!activeGroup ? 'flex' : 'none';
    this.localSearchWrapEl.style.display = isLocalTab && library.length > 0 ? 'flex' : 'none';

    const q = this.localSearchQuery.trim();
    this.localSearchClearBtn.classList.toggle('rp-show', !!q);
    this.localMatchStatEl.classList.toggle('rp-show', !!q);

    this.localListEl.textContent = '';
    if (!library.length) {
      this.localFiltered = [];
      const empty = document.createElement('div');
      empty.className = 'rp-status';
      empty.textContent = '点击上方按钮导入，或直接拖放 MP3 / FLAC / M4A / WAV 文件与文件夹到此窗口';
      this.localListEl.appendChild(empty);
      return;
    }

    if (activeGroup) {
      this.localDirTitleEl.textContent = `${activeGroup.name} (${activeGroup.tracks.length})`;
      this.localDirTitleEl.title = activeGroup.dirPath || activeGroup.name;
      this.localSearchInputEl.placeholder = '筛选当前文件夹：歌名 / 歌手 / 拼音';

      const results = searchTracks(activeGroup.tracks, q);
      this.localFiltered = results.map((r) => r.track);
      this.localMatchStatEl.textContent = q ? `${results.length}/${activeGroup.tracks.length}` : '';

      if (!results.length) {
        const empty = document.createElement('div');
        empty.className = 'rp-status';
        empty.textContent = '未找到匹配的本地曲目，可尝试拼音或首字母';
        this.localListEl.appendChild(empty);
        return;
      }

      const frag = document.createDocumentFragment();
      for (const r of results) {
        frag.appendChild(this.createLocalTrackRow(r.track, r.titleHitIndices));
      }
      this.localListEl.appendChild(frag);
      return;
    }

    // 默认顶层统一视图：文件夹列表在上，无文件夹的散文件单曲直接列在文件夹下方
    this.localSearchInputEl.placeholder = '筛选文件夹或曲目：名称 / 歌手 / 拼音';
    const ql = q.toLowerCase();
    const matchedFolders = q
      ? folders.filter((g) => {
          if (g.name.toLowerCase().includes(ql) || g.dirPath.toLowerCase().includes(ql)) {
            return true;
          }
          return searchTracks(g.tracks, q).length > 0;
        })
      : folders;
    const matchedLoose = searchTracks(looseTracks, q);

    const folderMatchedTracks: Track[] = [];
    for (const g of matchedFolders) {
      if (!q || g.name.toLowerCase().includes(ql) || g.dirPath.toLowerCase().includes(ql)) {
        folderMatchedTracks.push(...g.tracks);
      } else {
        folderMatchedTracks.push(...searchTracks(g.tracks, q).map((r) => r.track));
      }
    }
    this.localFiltered = [...folderMatchedTracks, ...matchedLoose.map((r) => r.track)];
    this.localMatchStatEl.textContent = q
      ? `${matchedFolders.length + matchedLoose.length}/${folders.length + looseTracks.length}`
      : '';

    if (!matchedFolders.length && !matchedLoose.length) {
      const empty = document.createElement('div');
      empty.className = 'rp-status';
      empty.textContent = '未找到匹配的文件夹或曲目';
      this.localListEl.appendChild(empty);
      return;
    }

    const frag = document.createDocumentFragment();
    for (const g of matchedFolders) {
      const missCnt = g.tracks.filter((t) => this.localMissingIds.has(t.videoId)).length;
      const row = document.createElement('div');
      row.className = 'rp-item rp-folder-row';
      row.title = g.dirPath || g.name;

      const ico = document.createElement('span');
      ico.className = 'rp-folder-ico';
      ico.innerHTML = ICON_FOLDER;

      const main = document.createElement('div');
      main.className = 'rp-itemmain';
      const title = document.createElement('div');
      title.className = 'rp-itemtitle';
      title.textContent = g.name;
      const sub = document.createElement('div');
      sub.className = 'rp-itemsub';
      const parts = [`${g.tracks.length} 首`];
      if (missCnt > 0) parts.push(`失效 ${missCnt} 首`);
      sub.textContent = parts.join(' · ');
      main.appendChild(title);
      main.appendChild(sub);

      const playBtn = document.createElement('button');
      playBtn.className = 'rp-itembtn';
      playBtn.type = 'button';
      playBtn.innerHTML = ICON_PLAY;
      playBtn.title = '播放该文件夹';
      playBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        const valid = g.tracks.filter((t) => !this.localMissingIds.has(t.videoId));
        if (!valid.length) {
          showToast('该文件夹没有可播放的音频', 'info');
          return;
        }
        this.handlers.onPlayAllLocal(valid);
      });

      const delBtn = document.createElement('button');
      delBtn.className = 'rp-itembtn';
      delBtn.type = 'button';
      delBtn.innerHTML = ICON_TRASH;
      delBtn.title = '移除该文件夹';
      delBtn.addEventListener('click', async (e) => {
        e.stopPropagation();
        const ok = await showConfirm({
          title: '移除文件夹',
          message: `确定从曲库移除「${g.name}」（共 ${g.tracks.length} 首）吗？不会删除硬盘原文件。`,
          confirmText: '移除',
        });
        if (!ok) return;
        await this.handlers.onRemoveLocalTracks(g.tracks.map((t) => t.videoId));
      });

      row.appendChild(ico);
      row.appendChild(main);
      row.appendChild(playBtn);
      row.appendChild(delBtn);
      row.addEventListener('click', () => {
        this.activeLocalDirKey = g.key;
        this.localSearchQuery = '';
        this.localSearchInputEl.value = '';
        this.renderLocalLibrary();
        this.localListEl.scrollTop = 0;
        this.handlers.onLayoutChanged();
      });
      frag.appendChild(row);
    }

    if (matchedFolders.length > 0 && matchedLoose.length > 0) {
      const sep = document.createElement('div');
      sep.className = 'rp-local-sep';
      sep.setAttribute('role', 'separator');
      frag.appendChild(sep);
    }

    for (const r of matchedLoose) {
      frag.appendChild(this.createLocalTrackRow(r.track, r.titleHitIndices));
    }

    this.localListEl.appendChild(frag);
  }

  syncRowStates(): void {
    this.listEl.querySelectorAll<HTMLElement>('.rp-item').forEach((row) => {
      const id = row.dataset.videoId;
      const it = this.searchRendered.find((x) => x.videoId === id);
      if (it) this.updateRowStateEl(row, it);
    });
    if (this.handlers.getSource() === 'local') {
      this.renderLocalLibrary();
    } else if (this.handlers.getSource() === 'podcast') {
      this.podcastPane.syncRowStates();
    }
  }

  syncPodcastPlayed(): void {
    if (this.handlers.getSource() === 'podcast') {
      this.podcastPane.syncPlayedStates();
    }
  }

  private updateMoreBar(): void {
    const old = this.listEl.querySelector('.rp-morebar');
    if (old) old.remove();
    if (!this.artistMode && this.hasMore) {
      const bar = document.createElement('div');
      bar.className = 'rp-morebar';
      bar.textContent = this.busyMore ? '加载更多中…' : '↓ 下滑加载更多';
      this.listEl.appendChild(bar);
    }
  }

  private clearSimilarMode(): void {
    this.similarMode = false;
    this.similarSeedTitle = '';
    this.similarTags = [];
    this.similarFilteredKnown = 0;
    this.similarReqSeq++;
    this.similarBarEl.textContent = '';
    this.similarBarEl.style.display = 'none';
  }

  private renderSimilarBar(): void {
    this.similarBarEl.textContent = '';
    if (!this.similarMode || !this.similarTags.length) {
      this.similarBarEl.style.display = 'none';
      return;
    }
    const label = document.createElement('span');
    label.className = 'rp-sim-label';
    label.textContent = '相似';
    label.title = `点击任意标签词可继续深挖`;
    this.similarBarEl.appendChild(label);

    for (const tag of this.similarTags) {
      const chip = document.createElement('button');
      chip.className = 'rp-sim-chip';
      chip.type = 'button';
      chip.textContent = tag;
      chip.title = `按「${tag}」继续搜索`;
      chip.addEventListener('click', () => {
        this.qEl.value = tag;
        this.qClearBtn.classList.add('rp-show');
        void this.doSearch();
      });
      this.similarBarEl.appendChild(chip);
    }
    this.similarBarEl.style.display = 'flex';
  }

  private async doSearch(): Promise<void> {
    const q = this.qEl.value.trim();
    if (!q) return;
    this.hideSuggest();
    const direct = extractDirectMedia(q);
    if (direct) {
      this.qEl.value = '';
      this.qClearBtn.classList.remove('rp-show');
      this.handlers.onDirectPlayId(direct.videoId, direct.source, direct.page);
      return;
    }

    const hist = [q, ...this.handlers.getHistory().filter((x) => x !== q)].slice(0, 10);
    this.handlers.onSaveHistory(hist);

    this.artistMode = false;
    this.artistAuthor = '';
    this.clearSimilarMode();
    this.searchSort = 'rel';
    this.searchOriginal = [];
    this.searchRendered = [];
    this.hasMore = false;
    this.renderSortBar();
    this.renderSkeleton();
    this.listEl.scrollTop = 0;
    this.goBtn.disabled = true;

    try {
      const res = await this.handlers.onSearchSubmit(q, this.handlers.getSource());
      this.searchOriginal = res.items.slice();
      this.hasMore = res.hasMore;
      if (!res.items.length) {
        this.listEl.innerHTML = '<div class="rp-status">没有找到相关结果</div>';
        this.handlers.onLayoutChanged();
        return;
      }
      this.renderSortBar();
      this.applySortAndRender();
    } catch (e) {
      this.listEl.innerHTML = `<div class="rp-status rp-err">搜索失败：${String(e)}</div>`;
      this.handlers.onLayoutChanged();
    } finally {
      this.goBtn.disabled = false;
    }
  }

  private async loadMore(): Promise<void> {
    this.busyMore = true;
    this.updateMoreBar();
    try {
      const res = await this.handlers.onSearchMore();
      this.hasMore = res.hasMore;
      if (res.items.length) {
        this.searchOriginal.push(...res.items);
        if (this.searchSort === 'rel') {
          this.searchRendered.push(...res.items);
          const old = this.listEl.querySelector('.rp-morebar');
          if (old) old.remove();
          this.appendRows(res.items, false);
        } else {
          this.applySortAndRender();
        }
        this.renderSortBar();
      }
    } catch {
      // ignore
    } finally {
      this.busyMore = false;
      this.updateMoreBar();
      this.handlers.onLayoutChanged();
    }
  }

  showArtistResults(author: string, loader: () => Promise<Track[]>): void {
    this.el.classList.remove('rp-settings-open');
    this.settingsEl.classList.remove('rp-show');
    this.gearBtn.classList.remove('rp-active');
    this.hideSuggest();
    this.clearSimilarMode();
    this.syncSourceUI();
    this.qEl.value = author;
    this.qClearBtn.classList.add('rp-show');
    this.artistMode = true;
    this.artistAuthor = author;
    const reqSeq = ++this.artistReqSeq;
    this.searchOriginal = [];
    this.searchRendered = [];
    this.hasMore = false;
    this.renderSortBar();
    this.renderSkeleton();
    this.listEl.scrollTop = 0;
    this.handlers.onLayoutChanged();

    loader()
      .then((items) => {
        if (reqSeq !== this.artistReqSeq || !this.artistMode) return;
        if (!items.length) {
          this.listEl.innerHTML = '<div class="rp-status">未找到该作者的其他视频</div>';
          this.handlers.onLayoutChanged();
          return;
        }
        this.searchOriginal = items.slice();
        this.renderSortBar();
        this.applySortAndRender();
      })
      .catch((e) => {
        if (reqSeq !== this.artistReqSeq || !this.artistMode) return;
        this.artistMode = false;
        this.listEl.innerHTML = `<div class="rp-status rp-err">获取作者作品失败：${String(e)}</div>`;
        this.handlers.onLayoutChanged();
      });
  }

  showSimilarResults(seedTitle: string, loader: () => Promise<SimilarResponse>): void {
    this.el.classList.remove('rp-settings-open');
    this.settingsEl.classList.remove('rp-show');
    this.gearBtn.classList.remove('rp-active');
    this.hideSuggest();
    this.clearSimilarMode();
    this.artistMode = false;
    this.artistAuthor = '';
    this.artistReqSeq++;
    this.syncSourceUI();

    this.similarMode = true;
    this.similarSeedTitle = seedTitle;
    this.searchSort = 'rel';
    const reqSeq = ++this.similarReqSeq;
    this.searchOriginal = [];
    this.searchRendered = [];
    this.hasMore = false;
    this.renderSortBar();
    this.renderSkeleton();
    this.listEl.scrollTop = 0;
    this.handlers.onLayoutChanged();

    loader()
      .then((res) => {
        if (reqSeq !== this.similarReqSeq || !this.similarMode) return;
        this.similarTags = res.tags || [];
        this.similarFilteredKnown = res.filteredKnown || 0;
        this.renderSimilarBar();
        if (!res.items.length) {
          this.searchOriginal = [];
          this.renderSortBar();
          this.listEl.innerHTML =
            res.filteredKnown > 0
              ? '<div class="rp-status">相关结果均已在你的收藏或队列中，可点上方标签继续探索</div>'
              : '<div class="rp-status">暂未找到更多相似内容，可点上方标签继续搜索</div>';
          this.handlers.onLayoutChanged();
          return;
        }
        this.searchOriginal = res.items.slice();
        this.renderSortBar();
        this.applySortAndRender();
      })
      .catch((e) => {
        if (reqSeq !== this.similarReqSeq || !this.similarMode) return;
        this.clearSimilarMode();
        this.listEl.innerHTML = `<div class="rp-status rp-err">搜相似失败：${String(e)}</div>`;
        this.handlers.onLayoutChanged();
      });
  }

  private renderHistory(): void {
    const hist = this.handlers.getHistory();
    this.listEl.textContent = '';
    if (!hist.length) {
      this.listEl.innerHTML =
        this.handlers.getSource() === 'bilibili'
          ? '<div class="rp-status">输入关键词搜索 B站，或粘贴 BV 链接</div>'
          : '<div class="rp-status">输入关键词搜索，或粘贴 YouTube 链接</div>';
      return;
    }

    const hh = document.createElement('div');
    hh.className = 'rp-hhrow';
    const label = document.createElement('span');
    label.style.flex = '1';
    label.textContent = '搜索历史';
    const clearBtn = document.createElement('button');
    clearBtn.className = 'rp-itembtn';
    clearBtn.innerHTML = ICON_TRASH;
    clearBtn.title = '清空搜索历史';
    clearBtn.addEventListener('click', async () => {
      const ok = await showConfirm({
        title: '清空搜索历史',
        message: '确定清空全部搜索历史吗？',
        confirmText: '清空',
      });
      if (!ok) return;
      this.handlers.onSaveHistory([]);
      this.renderHistory();
      this.listEl.scrollTop = 0;
      this.handlers.onLayoutChanged();
    });
    hh.appendChild(label);
    hh.appendChild(clearBtn);
    this.listEl.appendChild(hh);

    const wrap = document.createElement('div');
    wrap.className = 'rp-histwrap';
    hist.forEach((q) => {
      const chip = document.createElement('span');
      chip.className = 'rp-histchip';
      chip.title = q;
      const tx = document.createElement('span');
      tx.className = 'rp-chiptext';
      tx.textContent = q;
      const x = document.createElement('span');
      x.className = 'rp-chipx';
      x.innerHTML = ICON_X;
      x.title = '删除';
      x.addEventListener('click', (e) => {
        e.stopPropagation();
        this.handlers.onSaveHistory(this.handlers.getHistory().filter((v) => v !== q));
        this.renderHistory();
        this.handlers.onLayoutChanged();
      });
      chip.appendChild(tx);
      chip.appendChild(x);
      chip.addEventListener('click', () => {
        this.qEl.value = q;
        this.qClearBtn.classList.add('rp-show');
        void this.doSearch();
      });
      wrap.appendChild(chip);
    });
    this.listEl.appendChild(wrap);
  }
}
