import type {
  Chapter,
  OpmlCandidate,
  PodcastEpisodeItem,
  PodcastFeed,
  PodcastOverview,
  RowState,
  Track,
} from '../types/models';
import { ipc } from '../services/ipc';
import { ICON_PLUS, ICON_REPEAT_ALL, ICON_SPIN, ICON_TRASH, ICON_WAVE, ICON_X } from '../utils/icons';
import { appendTrackHighlightedText, searchTracks } from '../utils/track-search';
import { showConfirm } from './confirm-dialog';
import { showToast } from './toast';

type PodSubTab = 'recent' | 'feeds';

export interface PodcastPaneHandlers {
  onPlayEpisode: (
    item: Track,
    feedEpisodes: Array<Track & { durationSecs?: number; chapters?: Chapter[] }>,
    chapters: Chapter[]
  ) => void;
  onAddToQueue: (item: Track) => void;
  getRowState: (videoId: string) => RowState;
  onLayoutChanged: () => void;
}

const KIND_LABELS: Record<string, string> = {
  rss: 'RSS',
  youtube: 'YT',
  bilibili: 'B站',
  xiaoyuzhou: '小宇宙',
};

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

export class PodcastPane {
  el: HTMLElement;
  private inputEl: HTMLInputElement;
  private subBtn: HTMLButtonElement;
  private opmlBtn: HTMLButtonElement;
  private refreshBtn: HTMLButtonElement;
  private subrowEl: HTMLElement;
  private recentTabBtn: HTMLButtonElement;
  private feedsTabBtn: HTMLButtonElement;
  private clearBtn: HTMLButtonElement;
  private feedBarEl: HTMLElement;
  private feedBarTitleEl: HTMLElement;
  private filterWrapEl: HTMLElement;
  private filterInputEl: HTMLInputElement;
  private filterClearBtn: HTMLButtonElement;
  private filterStatEl: HTMLElement;
  private opmlBarEl: HTMLElement;
  private opmlConfirmBtn: HTMLButtonElement;
  private listEl: HTMLElement;

  private handlers: PodcastPaneHandlers;
  private subTab: PodSubTab = 'recent';
  private overview: PodcastOverview = { feeds: [], recentItems: [] };
  private activeFeed: PodcastFeed | null = null;
  private activeFeedEpisodes: PodcastEpisodeItem[] = [];
  private opmlCandidates: OpmlCandidate[] = [];
  private filterQuery = '';
  private loadedOnce = false;
  private refreshing = false;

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
        <div class="rp-pod-subtabs">
          <button class="rp-pod-subtab rp-active" data-tab="recent" type="button">最近更新</button>
          <button class="rp-pod-subtab" data-tab="feeds" type="button">全部订阅 (0)</button>
        </div>
        <button class="rp-btn rp-pod-clear" type="button" title="清空列表">${ICON_TRASH}</button>
      </div>
      <div class="rp-pod-feedbar" style="display:none">
        <button class="rp-mini-btn rp-pod-back" type="button">← 返回</button>
        <span class="rp-pod-feedtitle"></span>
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
    `;

    this.inputEl = this.el.querySelector('.rp-pod-in')!;
    this.subBtn = this.el.querySelector('.rp-pod-sub')!;
    this.opmlBtn = this.el.querySelector('.rp-pod-opml')!;
    this.refreshBtn = this.el.querySelector('.rp-pod-refresh')!;
    this.subrowEl = this.el.querySelector('.rp-pod-subrow')!;
    this.recentTabBtn = this.el.querySelector('[data-tab="recent"]')!;
    this.feedsTabBtn = this.el.querySelector('[data-tab="feeds"]')!;
    this.clearBtn = this.el.querySelector('.rp-pod-clear')!;
    this.feedBarEl = this.el.querySelector('.rp-pod-feedbar')!;
    this.feedBarTitleEl = this.el.querySelector('.rp-pod-feedtitle')!;
    this.filterWrapEl = this.el.querySelector('.rp-pod-filterwrap')!;
    this.filterInputEl = this.el.querySelector('.rp-pod-filter')!;
    this.filterClearBtn = this.el.querySelector('.rp-pod-fclear')!;
    this.filterStatEl = this.el.querySelector('.rp-pod-stat')!;
    this.opmlBarEl = this.el.querySelector('.rp-pod-opmlbar')!;
    this.opmlConfirmBtn = this.el.querySelector('.rp-opml-ok')!;
    this.listEl = this.el.querySelector('.rp-pod-list')!;

    this.bindEvents();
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

    this.recentTabBtn.addEventListener('click', () => {
      this.subTab = 'recent';
      this.activeFeed = null;
      this.filterQuery = '';
      this.filterInputEl.value = '';
      this.render();
      this.listEl.scrollTop = 0;
      this.handlers.onLayoutChanged();
    });
    this.feedsTabBtn.addEventListener('click', () => {
      this.subTab = 'feeds';
      this.activeFeed = null;
      this.filterQuery = '';
      this.filterInputEl.value = '';
      this.render();
      this.listEl.scrollTop = 0;
      this.handlers.onLayoutChanged();
    });
    this.clearBtn.addEventListener('click', async () => {
      if (this.subTab === 'recent') {
        if (!this.overview.recentItems.length) return;
        const ok = await showConfirm({
          title: '清空单集缓存',
          message: '确定清空全部已缓存的单集列表吗？订阅地址会保留，点击刷新可重新拉取。',
          confirmText: '清空',
        });
        if (!ok) return;
        try {
          this.overview = await ipc.clearPodcastCache();
          this.filterQuery = '';
          this.filterInputEl.value = '';
          this.render();
          this.listEl.scrollTop = 0;
          this.handlers.onLayoutChanged();
          showToast('已清空单集缓存', 'info');
        } catch (e) {
          showToast(`清空缓存失败：${String(e)}`, 'error');
        }
      } else {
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
      }
    });

    this.el.querySelector('.rp-pod-back')!.addEventListener('click', () => {
      this.activeFeed = null;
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
      this.render();
      this.listEl.scrollTop = 0;
      this.handlers.onLayoutChanged();
    });
    this.filterClearBtn.addEventListener('click', () => {
      this.filterQuery = '';
      this.filterInputEl.value = '';
      this.render();
      this.listEl.scrollTop = 0;
      this.handlers.onLayoutChanged();
      this.filterInputEl.focus();
    });
  }

  async open(): Promise<void> {
    try {
      this.overview = await ipc.getPodcastOverview();
      this.loadedOnce = true;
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
      this.subTab = 'recent';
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
      this.subTab = 'feeds';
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
        this.activeFeedEpisodes = await ipc.getPodcastFeedEpisodes(this.activeFeed.id);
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
      this.refreshBtn.innerHTML = ICON_REPEAT_ALL;
      this.refreshBtn.disabled = false;
    }
  }

  syncRowStates(): void {
    if (this.loadedOnce) this.render();
  }

  render(): void {
    const inOpml = this.opmlCandidates.length > 0;
    this.subrowEl.style.display = !inOpml && !this.activeFeed ? 'flex' : 'none';
    this.feedBarEl.style.display = !inOpml && !!this.activeFeed ? 'flex' : 'none';
    this.opmlBarEl.style.display = inOpml ? 'flex' : 'none';

    this.recentTabBtn.classList.toggle('rp-active', this.subTab === 'recent');
    this.feedsTabBtn.classList.toggle('rp-active', this.subTab === 'feeds');
    this.feedsTabBtn.textContent = `全部订阅 (${this.overview.feeds.length})`;
    if (this.subTab === 'recent') {
      this.clearBtn.title = '清空单集缓存';
      this.clearBtn.disabled = this.overview.recentItems.length === 0;
    } else {
      this.clearBtn.title = '清空全部订阅';
      this.clearBtn.disabled = this.overview.feeds.length === 0;
    }

    this.listEl.textContent = '';

    if (inOpml) {
      this.filterWrapEl.style.display = 'none';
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

    if (this.activeFeed) {
      this.feedBarTitleEl.textContent = this.activeFeed.title;
      this.feedBarTitleEl.title = this.activeFeed.feedUrl;
      this.renderEpisodeList(this.activeFeedEpisodes, true);
      return;
    }

    if (this.subTab === 'feeds') {
      this.filterWrapEl.style.display = 'none';
      if (!this.overview.feeds.length) {
        const s = document.createElement('div');
        s.className = 'rp-status';
        s.textContent = '暂无订阅：在上方粘贴 RSS / YouTube RSS / 小宇宙链接，或点 OPML 批量导入';
        this.listEl.appendChild(s);
        return;
      }
      const frag = document.createDocumentFragment();
      for (const f of this.overview.feeds) {
        const row = document.createElement('div');
        row.className = 'rp-item';
        row.title = `${f.title || f.feedUrl}\n${f.feedUrl}`;
        const main = document.createElement('div');
        main.className = 'rp-itemmain';
        const t = document.createElement('div');
        t.className = 'rp-itemtitle';
        t.textContent = f.title || f.feedUrl;
        const sub = document.createElement('div');
        sub.className = 'rp-itemsub';
        sub.textContent = [KIND_LABELS[f.kind] || 'RSS', `${f.itemCount} 条`]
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
          this.activeFeed = f;
          this.filterQuery = '';
          this.filterInputEl.value = '';
          this.activeFeedEpisodes = await ipc.getPodcastFeedEpisodes(f.id);
          this.render();
          this.listEl.scrollTop = 0;
          this.handlers.onLayoutChanged();
        });
        frag.appendChild(row);
      }
      this.listEl.appendChild(frag);
      return;
    }

    this.renderEpisodeList(this.overview.recentItems, false);
  }

  private renderEpisodeList(eps: PodcastEpisodeItem[], injectFeedList: boolean): void {
    this.filterWrapEl.style.display = eps.length > 0 ? 'flex' : 'none';
    const q = this.filterQuery.trim();
    this.filterClearBtn.classList.toggle('rp-show', !!q);
    this.filterStatEl.classList.toggle('rp-show', !!q);

    if (!eps.length) {
      const s = document.createElement('div');
      s.className = 'rp-status';
      s.textContent = this.overview.feeds.length
        ? '暂无单集缓存，点击右上角刷新拉取'
        : '粘贴播客 RSS / YouTube 频道 RSS / 小宇宙链接，或导入 OPML 开始伴听';
      this.listEl.appendChild(s);
      return;
    }

    const tracks = eps.map(episodeToTrack);
    const results = searchTracks(tracks, q);
    this.filterStatEl.textContent = q ? `${results.length}/${tracks.length}` : '';

    if (!results.length) {
      const s = document.createElement('div');
      s.className = 'rp-status';
      s.textContent = '没有匹配的单集';
      this.listEl.appendChild(s);
      return;
    }

    const frag = document.createDocumentFragment();
    for (const r of results) {
      const ep = eps[r.origIdx];
      const tr = tracks[r.origIdx];
      const st = this.handlers.getRowState(tr.videoId);
      const row = document.createElement('div');
      row.className = 'rp-item' + (st === 'playing' || st === 'loading' ? ' rp-rowplaying' : '');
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
      if (ep.pubText) parts.push(ep.pubText);
      if (ep.duration) parts.push(ep.duration);
      sub.textContent = parts.filter(Boolean).join(' · ');

      main.appendChild(title);
      main.appendChild(sub);

      const addBtn = document.createElement('button');
      addBtn.className = 'rp-itembtn rp-addbtn' + (st === 'queued' ? ' rp-added' : '');
      addBtn.innerHTML = st === 'playing' ? ICON_WAVE : st === 'loading' ? ICON_SPIN : ICON_PLUS;
      addBtn.title = st === 'queued' ? '已在队列' : '加入队列';
      addBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.handlers.onAddToQueue(tr);
      });

      row.appendChild(main);
      row.appendChild(addBtn);
      row.addEventListener('click', () => {
        const listForPopup = injectFeedList && tr.source === 'podcast' ? tracks : [];
        this.handlers.onPlayEpisode(tr, listForPopup, ep.chapters || []);
      });
      frag.appendChild(row);
    }
    this.listEl.appendChild(frag);
  }
}
