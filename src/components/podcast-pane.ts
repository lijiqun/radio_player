import { listen } from '@tauri-apps/api/event';
import type {
  Chapter,
  OpmlCandidate,
  PodcastEpisodeItem,
  PodcastFeed,
  PodcastOverview,
  PodcastRefreshProgress,
  RowState,
  Track,
} from '../types/models';
import { ipc } from '../services/ipc';
import {
  ICON_CHECK,
  ICON_CHECK_CIRCLE,
  ICON_PLUS,
  ICON_REPEAT_ALL,
  ICON_SPIN,
  ICON_TRASH,
  ICON_WAVE,
  ICON_X,
} from '../utils/icons';
import { filterPodcastEpisodesByPlayed } from '../utils/playlist-podcast';
import { appendTrackHighlightedText, searchTracks } from '../utils/track-search';
import { showConfirm } from './confirm-dialog';
import { showToast } from './toast';

export interface PodcastPaneHandlers {
  onPlayEpisode: (
    item: Track,
    feedEpisodes: Array<Track & { durationSecs?: number; chapters?: Chapter[] }>,
    chapters: Chapter[]
  ) => void;
  onAddToQueue: (item: Track) => void;
  onAddManyToQueue: (items: Track[]) => void;
  getRowState: (videoId: string) => RowState;
  getPlayedIds: () => Set<string>;
  onToggleEpisodePlayed: (videoId: string, played: boolean) => void;
  onMarkEpisodesPlayed: (videoIds: string[]) => void;
  onLayoutChanged: () => void;
}

const KIND_LABELS: Record<string, string> = {
  rss: 'RSS',
  youtube: 'YT',
  bilibili: 'B站',
  xiaoyuzhou: '小宇宙',
};

const POD_PAGE_SIZE = 20;

type PodcastViewMode = 'inbox' | 'feeds';

function episodeToTrack(ep: PodcastEpisodeItem): Track & { durationSecs: number; chapters: Chapter[] } {
  return {
    videoId: ep.videoId,
    title: ep.title || ep.videoId,
    channel: ep.channel || ep.feedTitle || '播客',
    duration: ep.duration || '',
    vc: 0,
    pub: ep.pubText || '',
    source: ep.source || 'podcast',
    thumb: ep.thumb || '',
    audioUrl: ep.audioUrl || undefined,
    feedUrl: ep.feedUrl || undefined,
    durationSecs: ep.durationSecs || 0,
    chapters: ep.chapters || [],
  };
}

function formatRelativePubTs(ts: number): string {
  if (!ts || ts <= 0) return '';
  const now = Math.floor(Date.now() / 1000);
  if (ts >= now) return '刚刚';
  const diff = now - ts;
  if (diff < 3600) return `${Math.max(1, Math.floor(diff / 60))}分钟前`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}小时前`;
  if (diff < 30 * 86400) return `${Math.floor(diff / 86400)}天前`;
  if (diff < 365 * 86400) return `${Math.floor(diff / (30 * 86400))}个月前`;
  return `${Math.floor(diff / (365 * 86400))}年前`;
}

export class PodcastPane {
  el: HTMLElement;
  private inputEl: HTMLInputElement;
  private subBtn: HTMLButtonElement;
  private opmlBtn: HTMLButtonElement;
  private refreshBtn: HTMLButtonElement;
  private subrowEl: HTMLElement;
  private modeInboxBtn: HTMLButtonElement;
  private modeFeedsBtn: HTMLButtonElement;
  private unreadTotalEl: HTMLElement;
  private progressEl: HTMLElement;
  private clearBtn: HTMLButtonElement;
  private inboxBarEl: HTMLElement;
  private queueAllBtn: HTMLButtonElement;
  private markAllPlayedBtn: HTMLButtonElement;
  private showPlayedBtn: HTMLButtonElement;
  private feedBarEl: HTMLElement;
  private feedBarTitleEl: HTMLElement;
  private hidePlayedBtn: HTMLButtonElement;
  private filterWrapEl: HTMLElement;
  private filterInputEl: HTMLInputElement;
  private filterClearBtn: HTMLButtonElement;
  private filterStatEl: HTMLElement;
  private opmlBarEl: HTMLElement;
  private opmlConfirmBtn: HTMLButtonElement;
  private listEl: HTMLElement;
  private pagerEl: HTMLElement;
  private pagerFirstBtn: HTMLButtonElement;
  private pagerPrevBtn: HTMLButtonElement;
  private pagerInfoEl: HTMLElement;
  private pagerNextBtn: HTMLButtonElement;
  private pagerLastBtn: HTMLButtonElement;

  private handlers: PodcastPaneHandlers;
  private overview: PodcastOverview = { feeds: [], recentItems: [] };
  private viewMode: PodcastViewMode = 'feeds';
  private userPickedMode = false;
  private showPlayedInInbox = false;
  private hidePlayedInFeed = false;
  private activeFeed: PodcastFeed | null = null;
  private activeFeedEpisodes: PodcastEpisodeItem[] = [];
  private opmlCandidates: OpmlCandidate[] = [];
  private filterQuery = '';
  private epPage = 1;
  private epTotalPages = 1;
  private loadedOnce = false;
  private refreshing = false;
  private refreshDone = 0;
  private refreshTotal = 0;

  constructor(handlers: PodcastPaneHandlers) {
    this.handlers = handlers;
    this.el = document.createElement('div');
    this.el.className = 'rp-pod-wrap';
    this.el.innerHTML = `
      <div class="rp-pod-toolbar">
        <input class="rp-input rp-pod-in" type="text" placeholder="粘贴 RSS / YouTube RSS / 小宇宙链接" autocomplete="off" spellcheck="false" />
        <button class="rp-mini-btn rp-pod-sub" type="button">订阅</button>
        <button class="rp-mini-btn rp-pod-opml" type="button" title="导入 OPML 并勾选订阅">OPML</button>
        <button class="rp-btn rp-pod-refresh" type="button" title="刷新订阅">${ICON_REPEAT_ALL}</button>
      </div>
      <div class="rp-pod-subrow">
        <div class="rp-pod-seg" role="tablist" aria-label="播客视图">
          <button class="rp-pod-segbtn rp-pod-mode-inbox" type="button">收件箱 (0)</button>
          <button class="rp-pod-segbtn rp-pod-mode-feeds" type="button">订阅 (0)</button>
        </div>
        <div class="rp-pod-summary">
          <span class="rp-pod-unread-total" style="display:none"></span>
          <span class="rp-pod-progress" style="display:none"></span>
        </div>
        <button class="rp-btn rp-pod-clear" type="button" title="清空全部订阅">${ICON_TRASH}</button>
      </div>
      <div class="rp-pod-inboxbar" style="display:none">
        <button class="rp-pl-act-btn primary rp-pod-qall" type="button">+ 全部入队</button>
        <button class="rp-pl-act-btn rp-pod-mall" type="button">✓ 全部已听</button>
        <span class="rp-spacer"></span>
        <button class="rp-toggle-pill rp-pod-showplayed" type="button">显示已听</button>
      </div>
      <div class="rp-pod-feedbar" style="display:none">
        <button class="rp-mini-btn rp-pod-back" type="button">← 返回</button>
        <span class="rp-pod-feedtitle"></span>
        <button class="rp-toggle-pill rp-pod-hideplayed" type="button">隐藏已听</button>
        <button class="rp-itembtn rp-pod-unsub" type="button" title="取消订阅">${ICON_TRASH}</button>
      </div>
      <div class="rp-pod-opmlbar" style="display:none">
        <button class="rp-mini-btn rp-opml-media" type="button">仅音视频</button>
        <button class="rp-mini-btn rp-opml-all" type="button">全选</button>
        <span class="rp-spacer"></span>
        <button class="rp-mini-btn rp-opml-cancel" type="button">取消</button>
        <button class="rp-mini-btn rp-opml-ok" type="button">导入 (0)</button>
      </div>
      <div class="rp-list-searchwrap rp-pod-filterwrap" style="display:none">
        <input class="rp-list-q rp-pod-filter" type="text" placeholder="筛选单集：标题 / 节目 / 拼音" autocomplete="off" spellcheck="false" />
        <span class="rp-list-match-stat rp-pod-stat"></span>
        <button class="rp-btn rp-list-qclear rp-pod-fclear" type="button" title="清空筛选">${ICON_X}</button>
      </div>
      <div class="rp-list rp-pod-list"></div>
      <div class="rp-pod-pager" style="display:none">
        <button class="rp-mini-btn rp-pod-pbtn rp-pod-first" type="button" title="第一页">«</button>
        <button class="rp-mini-btn rp-pod-pbtn rp-pod-prev" type="button">上一页</button>
        <span class="rp-pod-pageinfo">1 / 1</span>
        <button class="rp-mini-btn rp-pod-pbtn rp-pod-next" type="button">下一页</button>
        <button class="rp-mini-btn rp-pod-pbtn rp-pod-last" type="button" title="最后一页">»</button>
      </div>
    `;

    this.inputEl = this.el.querySelector('.rp-pod-in')!;
    this.subBtn = this.el.querySelector('.rp-pod-sub')!;
    this.opmlBtn = this.el.querySelector('.rp-pod-opml')!;
    this.refreshBtn = this.el.querySelector('.rp-pod-refresh')!;
    this.subrowEl = this.el.querySelector('.rp-pod-subrow')!;
    this.modeInboxBtn = this.el.querySelector('.rp-pod-mode-inbox')!;
    this.modeFeedsBtn = this.el.querySelector('.rp-pod-mode-feeds')!;
    this.unreadTotalEl = this.el.querySelector('.rp-pod-unread-total')!;
    this.progressEl = this.el.querySelector('.rp-pod-progress')!;
    this.clearBtn = this.el.querySelector('.rp-pod-clear')!;
    this.inboxBarEl = this.el.querySelector('.rp-pod-inboxbar')!;
    this.queueAllBtn = this.el.querySelector('.rp-pod-qall')!;
    this.markAllPlayedBtn = this.el.querySelector('.rp-pod-mall')!;
    this.showPlayedBtn = this.el.querySelector('.rp-pod-showplayed')!;
    this.feedBarEl = this.el.querySelector('.rp-pod-feedbar')!;
    this.feedBarTitleEl = this.el.querySelector('.rp-pod-feedtitle')!;
    this.hidePlayedBtn = this.el.querySelector('.rp-pod-hideplayed')!;
    this.filterWrapEl = this.el.querySelector('.rp-pod-filterwrap')!;
    this.filterInputEl = this.el.querySelector('.rp-pod-filter')!;
    this.filterClearBtn = this.el.querySelector('.rp-pod-fclear')!;
    this.filterStatEl = this.el.querySelector('.rp-pod-stat')!;
    this.opmlBarEl = this.el.querySelector('.rp-pod-opmlbar')!;
    this.opmlConfirmBtn = this.el.querySelector('.rp-opml-ok')!;
    this.listEl = this.el.querySelector('.rp-pod-list')!;
    this.pagerEl = this.el.querySelector('.rp-pod-pager')!;
    this.pagerFirstBtn = this.el.querySelector('.rp-pod-first')!;
    this.pagerPrevBtn = this.el.querySelector('.rp-pod-prev')!;
    this.pagerInfoEl = this.el.querySelector('.rp-pod-pageinfo')!;
    this.pagerNextBtn = this.el.querySelector('.rp-pod-next')!;
    this.pagerLastBtn = this.el.querySelector('.rp-pod-last')!;

    this.bindEvents();
    void listen<PodcastRefreshProgress>('podcast:refresh-progress', (ev) => {
      const p = ev.payload;
      if (!p) return;
      this.overview = p.overview;
      this.refreshDone = p.done;
      this.refreshTotal = p.total;
      if (this.activeFeed && this.activeFeed.id === p.feedId) {
        const activeId = this.activeFeed.id;
        void (async () => {
          const updatedFeed = this.overview.feeds.find((f) => f.id === activeId);
          if (updatedFeed && (updatedFeed.unreadCount || 0) > 0) {
            try {
              this.overview = await ipc.markPodcastFeedRead(activeId);
            } catch {
              // ignore
            }
          }
          try {
            this.activeFeedEpisodes = await ipc.getPodcastFeedEpisodes(activeId);
          } catch {
            // ignore
          }
          this.render();
          this.handlers.onLayoutChanged();
        })();
        return;
      }
      this.render();
      this.handlers.onLayoutChanged();
    });
  }

  private bindEvents(): void {
    this.subBtn.addEventListener('click', () => void this.handleSubscribe());
    this.inputEl.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        void this.handleSubscribe();
      }
    });
    this.opmlBtn.addEventListener('click', () => void this.handlePickOpml());
    this.refreshBtn.addEventListener('click', () => {
      void this.refreshNow(this.activeFeed?.id || null, true);
    });

    this.modeInboxBtn.addEventListener('click', () => {
      if (this.viewMode === 'inbox') return;
      this.userPickedMode = true;
      this.viewMode = 'inbox';
      this.epPage = 1;
      this.filterQuery = '';
      this.filterInputEl.value = '';
      this.render();
      this.listEl.scrollTop = 0;
      this.handlers.onLayoutChanged();
    });

    this.modeFeedsBtn.addEventListener('click', () => {
      if (this.viewMode === 'feeds') return;
      this.userPickedMode = true;
      this.viewMode = 'feeds';
      this.epPage = 1;
      this.filterQuery = '';
      this.filterInputEl.value = '';
      this.render();
      this.listEl.scrollTop = 0;
      this.handlers.onLayoutChanged();
    });

    this.queueAllBtn.addEventListener('click', () => {
      const playedSet = this.handlers.getPlayedIds();
      const unplayed = filterPodcastEpisodesByPlayed(this.overview.recentItems, playedSet, false);
      if (!unplayed.length) {
        showToast('收件箱没有未听单集', 'info');
        return;
      }
      this.handlers.onAddManyToQueue(unplayed.map(episodeToTrack));
    });

    this.markAllPlayedBtn.addEventListener('click', async () => {
      const playedSet = this.handlers.getPlayedIds();
      const unplayed = filterPodcastEpisodesByPlayed(this.overview.recentItems, playedSet, false);
      if (!unplayed.length) {
        showToast('全部单集都已听完', 'info');
        return;
      }
      const ok = await showConfirm({
        title: '全部标为已听',
        message: `确定将收件箱中的 ${unplayed.length} 条单集全部标为已听吗？`,
        confirmText: '全部已听',
      });
      if (!ok) return;
      this.handlers.onMarkEpisodesPlayed(unplayed.map((ep) => ep.videoId));
    });

    this.showPlayedBtn.addEventListener('click', () => {
      this.showPlayedInInbox = !this.showPlayedInInbox;
      this.epPage = 1;
      this.render();
      this.listEl.scrollTop = 0;
      this.handlers.onLayoutChanged();
    });

    this.hidePlayedBtn.addEventListener('click', () => {
      this.hidePlayedInFeed = !this.hidePlayedInFeed;
      this.epPage = 1;
      this.render();
      this.listEl.scrollTop = 0;
      this.handlers.onLayoutChanged();
    });

    this.clearBtn.addEventListener('click', async () => {
      if (!this.overview.feeds.length) return;
      const ok = await showConfirm({
        title: '清空全部订阅',
        message: `确定清空全部 ${this.overview.feeds.length} 个订阅地址及缓存吗？`,
        confirmText: '清空',
      });
      if (!ok) return;
      try {
        this.overview = await ipc.clearPodcastFeeds();
        this.activeFeed = null;
        this.activeFeedEpisodes = [];
        this.filterQuery = '';
        this.filterInputEl.value = '';
        this.render();
        this.listEl.scrollTop = 0;
        this.handlers.onLayoutChanged();
        showToast('已清空全部订阅', 'info');
      } catch (e) {
        showToast(`清空订阅失败：${String(e)}`, 'error');
      }
    });

    this.el.querySelector('.rp-pod-back')!.addEventListener('click', () => {
      this.activeFeed = null;
      this.epPage = 1;
      this.filterQuery = '';
      this.filterInputEl.value = '';
      this.render();
      this.listEl.scrollTop = 0;
      this.handlers.onLayoutChanged();
    });
    this.el.querySelector('.rp-pod-unsub')!.addEventListener('click', async () => {
      if (!this.activeFeed) return;
      const ok = await showConfirm({
        title: '取消订阅',
        message: `确定取消订阅「${this.activeFeed.title}」吗？`,
        confirmText: '删除',
      });
      if (!ok) return;
      try {
        this.overview = await ipc.removePodcastFeed(this.activeFeed.id);
        this.activeFeed = null;
        this.activeFeedEpisodes = [];
        this.render();
        this.listEl.scrollTop = 0;
        this.handlers.onLayoutChanged();
        showToast('已取消订阅', 'info');
      } catch (e) {
        showToast(`取消订阅失败：${String(e)}`, 'error');
      }
    });

    this.el.querySelector('.rp-opml-media')!.addEventListener('click', () => {
      this.opmlCandidates.forEach((c) => {
        c.selected = c.kind === 'youtube' || c.kind === 'bilibili' || c.kind === 'xiaoyuzhou' || /podcast|播客|fm|radio/i.test(`${c.title} ${c.feedUrl} ${c.category}`);
      });
      this.render();
    });
    this.el.querySelector('.rp-opml-all')!.addEventListener('click', () => {
      const allSelected = this.opmlCandidates.every((c) => c.selected);
      this.opmlCandidates.forEach((c) => {
        c.selected = !allSelected;
      });
      this.render();
    });
    this.el.querySelector('.rp-opml-cancel')!.addEventListener('click', () => {
      this.opmlCandidates = [];
      this.render();
      this.listEl.scrollTop = 0;
      this.handlers.onLayoutChanged();
    });
    this.opmlConfirmBtn.addEventListener('click', () => void this.handleConfirmOpml());

    this.filterInputEl.addEventListener('input', () => {
      this.filterQuery = this.filterInputEl.value;
      this.epPage = 1;
      this.render();
      this.listEl.scrollTop = 0;
      this.handlers.onLayoutChanged();
    });
    this.filterClearBtn.addEventListener('click', () => {
      this.filterQuery = '';
      this.epPage = 1;
      this.filterInputEl.value = '';
      this.render();
      this.listEl.scrollTop = 0;
      this.handlers.onLayoutChanged();
      this.filterInputEl.focus();
    });

    const goPage = (target: number) => {
      const next = Math.min(this.epTotalPages, Math.max(1, target));
      if (next === this.epPage) return;
      this.epPage = next;
      this.render();
      this.listEl.scrollTop = 0;
      this.handlers.onLayoutChanged();
    };
    this.pagerFirstBtn.addEventListener('click', () => goPage(1));
    this.pagerPrevBtn.addEventListener('click', () => goPage(this.epPage - 1));
    this.pagerNextBtn.addEventListener('click', () => goPage(this.epPage + 1));
    this.pagerLastBtn.addEventListener('click', () => goPage(this.epTotalPages));
  }

  async open(): Promise<void> {
    try {
      this.overview = await ipc.getPodcastOverview();
      this.loadedOnce = true;
      if (!this.userPickedMode) {
        this.viewMode = this.overview.recentItems.length > 0 ? 'inbox' : 'feeds';
      }
      this.render();
      this.listEl.scrollTop = 0;
      this.handlers.onLayoutChanged();
    } catch {
      this.render();
      this.listEl.scrollTop = 0;
    }
    if (this.overview.feeds.length > 0 && !this.refreshing) {
      void this.refreshNow(null, false);
    }
  }

  async handleSubscribe(): Promise<void> {
    const raw = this.inputEl.value.trim();
    if (!raw) return;
    if (/xiaoyuzhoufm\.com\/episode\//i.test(raw)) {
      this.subBtn.disabled = true;
      try {
        const ep = await ipc.resolveXiaoyuzhouEpisode(raw);
        const tr = episodeToTrack(ep);
        this.inputEl.value = '';
        this.handlers.onPlayEpisode(tr, [tr], ep.chapters || []);
        showToast(`正在播放：${tr.title}`, 'success');
      } catch (e) {
        showToast(String(e), 'error');
      } finally {
        this.subBtn.disabled = false;
      }
      return;
    }

    this.subBtn.disabled = true;
    this.subBtn.textContent = '…';
    try {
      this.overview = await ipc.subscribePodcastInput(raw);
      this.inputEl.value = '';
      this.activeFeed = null;
      this.render();
      this.listEl.scrollTop = 0;
      this.handlers.onLayoutChanged();
      showToast('订阅成功', 'success');
    } catch (e) {
      showToast(`订阅失败：${String(e)}`, 'error');
    } finally {
      this.subBtn.disabled = false;
      this.subBtn.textContent = '订阅';
    }
  }

  async handlePickOpml(): Promise<void> {
    try {
      const list = await ipc.pickOpmlFile();
      if (!list.length) return;
      this.opmlCandidates = list;
      this.render();
      this.listEl.scrollTop = 0;
      this.handlers.onLayoutChanged();
    } catch (e) {
      showToast(`读取 OPML 失败：${String(e)}`, 'error');
    }
  }

  async handleConfirmOpml(): Promise<void> {
    const selected = this.opmlCandidates.filter((c) => c.selected);
    if (!selected.length) {
      showToast('请至少勾选一个订阅源', 'info');
      return;
    }
    this.opmlConfirmBtn.disabled = true;
    this.opmlConfirmBtn.textContent = '导入中…';
    try {
      const res = await ipc.importOpmlFeeds(selected);
      this.opmlCandidates = [];
      this.overview = res.overview;
      this.activeFeed = null;
      this.render();
      this.listEl.scrollTop = 0;
      this.handlers.onLayoutChanged();
      showToast(
        `已导入 ${selected.length} 个订阅，拉取更新 ${res.updatedFeeds} 个${res.failedFeeds > 0 ? `，失败 ${res.failedFeeds} 个` : ''}`,
        'success'
      );
    } catch (e) {
      showToast(`导入 OPML 失败：${String(e)}`, 'error');
    } finally {
      this.opmlConfirmBtn.disabled = false;
    }
  }

  async refreshNow(feedId: string | null, force: boolean): Promise<void> {
    if (this.refreshing) return;
    this.refreshing = true;
    this.refreshBtn.innerHTML = ICON_SPIN;
    this.refreshBtn.disabled = true;
    try {
      const res = await ipc.refreshPodcasts(feedId, force);
      this.overview = res.overview;
      if (this.activeFeed) {
        const activeId = this.activeFeed.id;
        const updatedFeed = this.overview.feeds.find((f) => f.id === activeId);
        if (updatedFeed && (updatedFeed.unreadCount || 0) > 0) {
          this.overview = await ipc.markPodcastFeedRead(activeId);
        }
        this.activeFeedEpisodes = await ipc.getPodcastFeedEpisodes(activeId);
      }
      this.render();
      this.handlers.onLayoutChanged();
      if (force) {
        showToast(
          res.newItems > 0
            ? `已更新 ${res.newItems} 条新内容（304 跳过 ${res.skipped304} 个）`
            : `已是最新（更新 ${res.updatedFeeds}，304 跳过 ${res.skipped304}${res.failedFeeds ? `，失败 ${res.failedFeeds}` : ''}）`,
          res.failedFeeds > 0 && res.updatedFeeds === 0 ? 'error' : 'info'
        );
      } else if (res.newItems > 0) {
        showToast(`播客已更新 ${res.newItems} 条新内容`, 'success');
      }
    } catch (e) {
      if (force) showToast(`刷新失败：${String(e)}`, 'error');
    } finally {
      this.refreshing = false;
      this.refreshDone = 0;
      this.refreshTotal = 0;
      this.refreshBtn.innerHTML = ICON_REPEAT_ALL;
      this.refreshBtn.disabled = false;
      this.render();
    }
  }

  syncRowStates(): void {
    if (this.loadedOnce) this.render();
  }

  syncPlayedStates(): void {
    if (this.loadedOnce) this.render();
  }

  render(): void {
    const inOpml = this.opmlCandidates.length > 0;
    const inFeed = !inOpml && !!this.activeFeed;
    const inInbox = !inOpml && !this.activeFeed && this.viewMode === 'inbox';
    const playedSet = this.handlers.getPlayedIds();
    const unplayedInboxCount = filterPodcastEpisodesByPlayed(
      this.overview.recentItems,
      playedSet,
      false
    ).length;

    this.subrowEl.style.display = !inOpml && !this.activeFeed ? 'flex' : 'none';
    this.inboxBarEl.style.display = inInbox ? 'flex' : 'none';
    this.feedBarEl.style.display = inFeed ? 'flex' : 'none';
    this.opmlBarEl.style.display = inOpml ? 'flex' : 'none';

    this.modeInboxBtn.textContent = `收件箱 (${unplayedInboxCount})`;
    this.modeFeedsBtn.textContent = `订阅 (${this.overview.feeds.length})`;
    this.modeInboxBtn.classList.toggle('rp-active', this.viewMode === 'inbox');
    this.modeFeedsBtn.classList.toggle('rp-active', this.viewMode === 'feeds');

    this.showPlayedBtn.classList.toggle('active', this.showPlayedInInbox);
    this.showPlayedBtn.textContent = this.showPlayedInInbox ? '✓ 显示已听' : '显示已听';
    this.hidePlayedBtn.classList.toggle('active', this.hidePlayedInFeed);
    this.hidePlayedBtn.textContent = this.hidePlayedInFeed ? '✓ 已隐藏已听' : '隐藏已听';

    const totalUnread = this.overview.feeds.reduce((s, f) => s + (f.unreadCount || 0), 0);
    if (totalUnread > 0 && !this.refreshing) {
      this.unreadTotalEl.textContent = `${totalUnread} 条更新`;
      this.unreadTotalEl.style.display = 'inline-flex';
    } else {
      this.unreadTotalEl.style.display = 'none';
    }
    if (this.refreshing && this.refreshTotal > 0) {
      this.progressEl.textContent = `更新中 ${this.refreshDone}/${this.refreshTotal}`;
      this.progressEl.style.display = 'inline-flex';
    } else {
      this.progressEl.style.display = 'none';
    }
    this.clearBtn.title = '清空全部订阅';
    this.clearBtn.disabled = this.overview.feeds.length === 0;

    this.listEl.textContent = '';

    if (inOpml) {
      this.filterWrapEl.style.display = 'none';
      this.pagerEl.style.display = 'none';
      const selectedCount = this.opmlCandidates.filter((c) => c.selected).length;
      this.opmlConfirmBtn.textContent = `导入 (${selectedCount})`;
      const frag = document.createDocumentFragment();
      for (const c of this.opmlCandidates) {
        const row = document.createElement('label');
        row.className = 'rp-item rp-opml-row';
        const cb = document.createElement('input');
        cb.type = 'checkbox';
        cb.checked = c.selected;
        cb.addEventListener('change', () => {
          c.selected = cb.checked;
          const cnt = this.opmlCandidates.filter((x) => x.selected).length;
          this.opmlConfirmBtn.textContent = `导入 (${cnt})`;
        });
        const main = document.createElement('div');
        main.className = 'rp-itemmain';
        const t = document.createElement('div');
        t.className = 'rp-itemtitle';
        t.textContent = c.title;
        const sub = document.createElement('div');
        sub.className = 'rp-itemsub';
        const kindLabel = KIND_LABELS[c.kind] || 'RSS';
        sub.textContent = [kindLabel, c.category].filter(Boolean).join(' · ');
        main.appendChild(t);
        main.appendChild(sub);
        row.appendChild(cb);
        row.appendChild(main);
        frag.appendChild(row);
      }
      this.listEl.appendChild(frag);
      return;
    }

    if (inFeed && this.activeFeed) {
      this.feedBarTitleEl.textContent = this.activeFeed.title;
      this.feedBarTitleEl.title = this.activeFeed.feedUrl;
      this.renderEpisodeList(this.activeFeedEpisodes, true, !this.hidePlayedInFeed, false);
      return;
    }

    if (inInbox) {
      this.renderEpisodeList(this.overview.recentItems, false, this.showPlayedInInbox, true);
      return;
    }

    this.filterWrapEl.style.display = 'none';
    this.pagerEl.style.display = 'none';
    if (!this.overview.feeds.length) {
      const s = document.createElement('div');
      s.className = 'rp-status';
      s.textContent = '暂无订阅：在上方粘贴 RSS / YouTube RSS / 小宇宙链接，或点 OPML 批量导入';
      this.listEl.appendChild(s);
      return;
    }
    const frag = document.createDocumentFragment();
    for (const f of this.overview.feeds) {
      const unread = f.unreadCount || 0;
      const row = document.createElement('div');
      row.className = 'rp-item rp-pod-feed-row' + (unread > 0 ? ' rp-pod-has-unread' : '');
      row.title = `${f.title || f.feedUrl}\n${f.feedUrl}`;

      if (unread > 0) {
        const badge = document.createElement('span');
        badge.className = 'rp-pod-badge';
        badge.textContent = unread > 99 ? '99+' : String(unread);
        badge.title = `有 ${unread} 条新更新`;
        row.appendChild(badge);
      }

      const main = document.createElement('div');
      main.className = 'rp-itemmain';
      const t = document.createElement('div');
      t.className = 'rp-itemtitle';
      t.textContent = f.title || f.feedUrl;
      const sub = document.createElement('div');
      sub.className = 'rp-itemsub';
      sub.textContent = [
        KIND_LABELS[f.kind] || 'RSS',
        `${f.itemCount} 条`,
        formatRelativePubTs(f.latestPubTs),
      ]
        .filter(Boolean)
        .join(' · ');
      main.appendChild(t);
      main.appendChild(sub);

      const delBtn = document.createElement('button');
      delBtn.className = 'rp-itembtn rp-feed-del';
      delBtn.type = 'button';
      delBtn.innerHTML = ICON_TRASH;
      delBtn.title = '删除该订阅';
      delBtn.addEventListener('click', async (e) => {
        e.stopPropagation();
        const ok = await showConfirm({
          title: '删除订阅',
          message: `确定删除订阅「${f.title || f.feedUrl}」吗？`,
          confirmText: '删除',
        });
        if (!ok) return;
        try {
          this.overview = await ipc.removePodcastFeed(f.id);
          this.render();
          this.handlers.onLayoutChanged();
          showToast('已删除订阅', 'info');
        } catch (err) {
          showToast(`删除订阅失败：${String(err)}`, 'error');
        }
      });

      row.appendChild(main);
      row.appendChild(delBtn);
      row.addEventListener('click', async () => {
        const hadUnread = (f.unreadCount || 0) > 0;
        f.unreadCount = 0;
        this.activeFeed = f;
        this.epPage = 1;
        this.filterQuery = '';
        this.filterInputEl.value = '';
        const [eps, updatedOverview] = await Promise.all([
          ipc.getPodcastFeedEpisodes(f.id),
          hadUnread ? ipc.markPodcastFeedRead(f.id).catch(() => null) : Promise.resolve(null),
        ]);
        if (updatedOverview) {
          this.overview = updatedOverview;
        }
        this.activeFeedEpisodes = eps;
        this.render();
        this.listEl.scrollTop = 0;
        this.handlers.onLayoutChanged();
      });
      frag.appendChild(row);
    }
    this.listEl.appendChild(frag);
  }

  private renderEpisodeList(
    eps: PodcastEpisodeItem[],
    injectFeedList: boolean,
    includePlayed: boolean,
    isInbox: boolean
  ): void {
    const playedSet = this.handlers.getPlayedIds();
    const visibleEps = filterPodcastEpisodesByPlayed(eps, playedSet, includePlayed);
    this.filterWrapEl.style.display = eps.length > 0 ? 'flex' : 'none';
    const q = this.filterQuery.trim();
    this.filterClearBtn.classList.toggle('rp-show', !!q);
    this.filterStatEl.classList.toggle('rp-show', !!q);

    if (!visibleEps.length) {
      this.pagerEl.style.display = 'none';
      const s = document.createElement('div');
      s.className = 'rp-status';
      if (!eps.length) {
        s.textContent = this.overview.feeds.length
          ? '暂无单集缓存，点击右上角刷新拉取'
          : '粘贴播客 RSS / YouTube 频道 RSS / 小宇宙链接，或导入 OPML 开始伴听';
      } else if (isInbox && !includePlayed) {
        s.textContent = '收件箱已清空，全部单集都已听完（可点「显示已听」回看）';
      } else {
        s.textContent = '当前筛选下没有单集（可关闭「隐藏已听」查看全部）';
      }
      this.listEl.appendChild(s);
      return;
    }

    const allTracks = visibleEps.map(episodeToTrack);
    const results = searchTracks(allTracks, q);
    this.filterStatEl.textContent = q ? `${results.length}/${allTracks.length}` : '';

    if (!results.length) {
      this.pagerEl.style.display = 'none';
      const s = document.createElement('div');
      s.className = 'rp-status';
      s.textContent = '没有匹配的单集';
      this.listEl.appendChild(s);
      return;
    }

    const totalPages = Math.max(1, Math.ceil(results.length / POD_PAGE_SIZE));
    this.epTotalPages = totalPages;
    if (this.epPage > totalPages) this.epPage = totalPages;
    if (this.epPage < 1) this.epPage = 1;

    if (totalPages > 1) {
      this.pagerEl.style.display = 'flex';
      this.pagerInfoEl.textContent = `${this.epPage} / ${totalPages} · 共 ${results.length} 条`;
      this.pagerFirstBtn.disabled = this.epPage <= 1;
      this.pagerPrevBtn.disabled = this.epPage <= 1;
      this.pagerNextBtn.disabled = this.epPage >= totalPages;
      this.pagerLastBtn.disabled = this.epPage >= totalPages;
    } else {
      this.pagerEl.style.display = 'none';
    }

    const start = (this.epPage - 1) * POD_PAGE_SIZE;
    const pageResults = results.slice(start, start + POD_PAGE_SIZE);

    const frag = document.createDocumentFragment();
    for (const r of pageResults) {
      const ep = visibleEps[r.origIdx];
      const tr = allTracks[r.origIdx];
      const st = this.handlers.getRowState(tr.videoId);
      const played = playedSet.has(ep.videoId);
      const row = document.createElement('div');
      row.className =
        'rp-item' +
        (st === 'playing' || st === 'loading' ? ' rp-rowplaying' : '') +
        (played ? ' rp-ep-played' : '');
      row.title = tr.title;

      const main = document.createElement('div');
      main.className = 'rp-itemmain';
      const title = document.createElement('div');
      title.className = 'rp-itemtitle';
      appendTrackHighlightedText(title, tr.title, r.titleHitIndices);

      const sub = document.createElement('div');
      sub.className = 'rp-itemsub';
      const parts: string[] = [];
      if (ep.source === 'youtube') parts.push('YT');
      else if (ep.source === 'bilibili') parts.push('B站');
      else parts.push('播客');
      if (st === 'playing') parts.push('正在播放');
      else if (st === 'loading') parts.push('加载中…');
      else if (ep.feedTitle && !injectFeedList) parts.push(ep.feedTitle);
      const pubLabel = ep.pubTs > 0 ? formatRelativePubTs(ep.pubTs) : ep.pubText;
      if (pubLabel) parts.push(pubLabel);
      if (ep.duration) parts.push(ep.duration);
      if (played) parts.push('已听');
      sub.textContent = parts.filter(Boolean).join(' · ');

      main.appendChild(title);
      main.appendChild(sub);

      const playedBtn = document.createElement('button');
      playedBtn.className = 'rp-itembtn rp-played-btn' + (played ? ' is-played' : '');
      playedBtn.type = 'button';
      playedBtn.innerHTML = played ? ICON_CHECK_CIRCLE : ICON_CHECK;
      playedBtn.title = played ? '标为未听' : '标为已听';
      playedBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.handlers.onToggleEpisodePlayed(ep.videoId, !played);
      });

      const addBtn = document.createElement('button');
      addBtn.className = 'rp-itembtn rp-addbtn' + (st === 'queued' ? ' rp-added' : '');
      addBtn.type = 'button';
      addBtn.innerHTML = st === 'playing' ? ICON_WAVE : st === 'loading' ? ICON_SPIN : ICON_PLUS;
      addBtn.title = st === 'queued' ? '已在队列' : '加入队列';
      addBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.handlers.onAddToQueue(tr);
      });

      row.append(main, playedBtn, addBtn);
      row.addEventListener('click', () => {
        const listForPopup = injectFeedList && tr.source === 'podcast' ? allTracks : [];
        this.handlers.onPlayEpisode(tr, listForPopup, ep.chapters || []);
      });
      frag.appendChild(row);
    }
    this.listEl.appendChild(frag);
  }
}
