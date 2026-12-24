import { emit } from '@tauri-apps/api/event';
import type { Episode, EpisodePlayMode, PlaybackSnapshot, Track } from '../types/models';
import { searchEpisodes, type EpisodeSearchResult } from '../utils/episode-search';
import { fmtTime, resolveTrackSource } from '../utils/format';
import {
  ICON_HEART,
  ICON_LOCATE,
  ICON_NEXT,
  ICON_REPEAT_ONE,
  ICON_SEARCH,
  ICON_SEQ,
  ICON_SHUFFLE,
  ICON_X,
} from '../utils/icons';

const MODE_META: Record<EpisodePlayMode, { icon: string; title: string; active: boolean }> = {
  seq: {
    icon: ICON_SEQ,
    title: '选集播放模式：顺序播放（点击切换随机）',
    active: false,
  },
  shuffle: {
    icon: ICON_SHUFFLE,
    title: '选集播放模式：随机播放（点击切换单曲循环）',
    active: true,
  },
  one: {
    icon: ICON_REPEAT_ONE,
    title: '选集播放模式：单曲循环（点击切换顺序）',
    active: true,
  },
};

export interface EpisodesPanelHandlers {
  onClose: () => void;
  onCycleMode: () => void;
  onNextEpisode: () => void;
  onToggleFavoriteEpisode: (item: Track) => void;
  isEpisodeFav: (videoId: string, page: number) => boolean;
}

function appendHighlightedText(el: HTMLElement, text: string, hitIndices: number[]): void {
  if (!hitIndices.length || !text) {
    el.textContent = text;
    return;
  }
  const hitSet = new Set(hitIndices);
  let buf = '';
  let inMark = hitSet.has(0);

  const flush = () => {
    if (!buf) return;
    if (inMark) {
      const m = document.createElement('mark');
      m.className = 'rp-ep-hl';
      m.textContent = buf;
      el.appendChild(m);
    } else {
      el.appendChild(document.createTextNode(buf));
    }
    buf = '';
  };

  for (let i = 0; i < text.length; i++) {
    const isHit = hitSet.has(i);
    if (isHit !== inMark) {
      flush();
      inMark = isHit;
    }
    buf += text[i];
  }
  flush();
}

export class EpisodesPanel {
  el: HTMLElement;
  private titleEl: HTMLElement;
  private locateBtn: HTMLButtonElement;
  private modeBtn: HTMLButtonElement;
  private nextBtn: HTMLButtonElement;
  private searchInputEl: HTMLInputElement;
  private searchClearBtn: HTMLButtonElement;
  private matchStatEl: HTMLElement;
  private listEl: HTMLElement;
  private lastSnap: PlaybackSnapshot | null = null;
  private lastMode: EpisodePlayMode = 'seq';
  private lastVideoId = '';
  private lastListRenderSig = '';
  private searchQuery = '';
  private filteredResults: EpisodeSearchResult[] = [];
  private lockedMinHeight = 0;
  private pulseTimer: number | null = null;
  private handlers: EpisodesPanelHandlers;

  constructor(handlers: EpisodesPanelHandlers) {
    this.handlers = handlers;
    this.el = document.createElement('div');
    this.el.className = 'rp-card';
    this.el.innerHTML = `
      <div class="rp-phead">
        <span class="rp-ptitle rp-etitle">分P选集 (0/0)</span>
        <button class="rp-btn rp-elocate" type="button" title="定位到当前播放集">${ICON_LOCATE}</button>
        <button class="rp-btn rp-emode" type="button" title="选集播放模式"></button>
        <button class="rp-btn rp-enext" type="button" title="选集下一集 (Ctrl+Alt+N)">${ICON_NEXT}</button>
        <button class="rp-btn rp-eclose" type="button" title="关闭">${ICON_X}</button>
      </div>
      <div class="rp-ep-searchwrap">
        <span class="rp-ep-search-ico">${ICON_SEARCH}</span>
        <input class="rp-ep-q" type="text" placeholder="搜分集：关键词 / 拼音 / 首字母 / P号" autocomplete="off" spellcheck="false" />
        <span class="rp-ep-match-stat"></span>
        <button class="rp-btn rp-ep-qclear" type="button" title="清空筛选">${ICON_X}</button>
      </div>
      <div class="rp-list rp-list-tall rp-ep-list"></div>
    `;

    this.titleEl = this.el.querySelector('.rp-etitle')!;
    this.locateBtn = this.el.querySelector('.rp-elocate')!;
    this.modeBtn = this.el.querySelector('.rp-emode')!;
    this.nextBtn = this.el.querySelector('.rp-enext')!;
    this.searchInputEl = this.el.querySelector('.rp-ep-q')!;
    this.searchClearBtn = this.el.querySelector('.rp-ep-qclear')!;
    this.matchStatEl = this.el.querySelector('.rp-ep-match-stat')!;
    this.listEl = this.el.querySelector('.rp-ep-list')!;

    this.bindEvents();
  }

  private bindEvents(): void {
    this.locateBtn.addEventListener('click', () => this.locateCurrent());
    this.modeBtn.addEventListener('click', () => this.handlers.onCycleMode());
    this.nextBtn.addEventListener('click', () => this.handlers.onNextEpisode());
    this.el.querySelector('.rp-eclose')!.addEventListener('click', () => this.handlers.onClose());

    this.searchInputEl.addEventListener('input', () => {
      const nextQ = this.searchInputEl.value;
      const wasFiltering = !!this.searchQuery.trim();
      const nowFiltering = !!nextQ.trim();
      const eps = this.lastSnap?.episodes || [];
      if (!wasFiltering && nowFiltering && eps.length >= 6) {
        const curH = Math.round(this.listEl.getBoundingClientRect().height);
        if (curH > 0) {
          this.lockedMinHeight = Math.min(curH, 330);
          this.listEl.style.minHeight = `${this.lockedMinHeight}px`;
        }
      } else if (!nowFiltering) {
        this.unlockListMinHeight();
      }
      this.searchQuery = nextQ;
      this.syncSearchControls();
      if (this.lastSnap) {
        this.rebuildList(this.lastSnap, false);
      }
    });

    this.searchInputEl.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        if (this.filteredResults.length > 0) {
          const ep = this.filteredResults[0].ep;
          void emit('player:select-episode', { videoId: ep.videoId, page: ep.page });
        }
      } else if (e.key === 'Escape') {
        if (this.searchInputEl.value) {
          e.preventDefault();
          e.stopPropagation();
          this.clearSearchAndRestore();
        } else {
          this.searchInputEl.blur();
        }
      }
    });

    this.searchClearBtn.addEventListener('click', () => {
      this.clearSearchAndRestore();
      this.searchInputEl.focus();
    });
  }

  private unlockListMinHeight(): void {
    this.lockedMinHeight = 0;
    this.listEl.style.minHeight = '';
  }

  private syncSearchControls(): void {
    const hasQuery = !!this.searchQuery.trim();
    this.searchClearBtn.classList.toggle('rp-show', hasQuery);
    this.matchStatEl.classList.toggle('rp-show', hasQuery);
  }

  private clearSearchAndRestore(): void {
    this.searchQuery = '';
    this.searchInputEl.value = '';
    this.unlockListMinHeight();
    this.syncSearchControls();
    if (this.lastSnap) {
      this.rebuildList(this.lastSnap, false);
    }
  }

  resetSearch(): void {
    this.searchQuery = '';
    this.searchInputEl.value = '';
    this.unlockListMinHeight();
    this.syncSearchControls();
    this.lastListRenderSig = '';
    this.filteredResults = [];
    if (this.pulseTimer !== null) {
      window.clearTimeout(this.pulseTimer);
      this.pulseTimer = null;
    }
  }

  locateCurrent(): void {
    if (!this.lastSnap || (this.lastSnap.episodes?.length || 0) < 1) return;
    if (this.searchQuery.trim()) {
      this.clearSearchAndRestore();
    }
    this.scrollToActiveRow(true);
  }

  private findActiveEpisodeIdx(snap: PlaybackSnapshot): number {
    const eps = snap.episodes || [];
    if (!eps.length) return -1;
    const vid = snap.activeEpisodeVideoId || snap.item?.videoId || '';
    const pg = Math.max(1, snap.activeEpisodePage || 1);
    let idx = eps.findIndex((e) => e.videoId === vid && e.page === pg);
    if (idx >= 0) return idx;
    if (snap.collectionKind === 'part') {
      idx = eps.findIndex((e) => e.page === pg);
      if (idx >= 0) return idx;
    }
    return eps.findIndex((e) => e.videoId === vid);
  }

  private scrollToActiveRow(withPulse: boolean): void {
    window.requestAnimationFrame(() => {
      const rowEl = this.listEl.querySelector('.rp-eprow.rp-ep-cur') as HTMLElement | null;
      if (!rowEl) return;
      const listRect = this.listEl.getBoundingClientRect();
      const rowRect = rowEl.getBoundingClientRect();
      const delta = rowRect.top - listRect.top - (listRect.height - rowRect.height) / 2;
      this.listEl.scrollTop = Math.max(0, this.listEl.scrollTop + delta);

      if (withPulse) {
        this.listEl.querySelectorAll('.rp-ep-pulse').forEach((n) => n.classList.remove('rp-ep-pulse'));
        // 强制重排以重启脉冲动画
        void rowEl.offsetWidth;
        rowEl.classList.add('rp-ep-pulse');
        if (this.pulseTimer !== null) window.clearTimeout(this.pulseTimer);
        this.pulseTimer = window.setTimeout(() => {
          rowEl.classList.remove('rp-ep-pulse');
          this.pulseTimer = null;
        }, 720);
      }
    });
  }

  private buildRow(
    ep: Episode,
    origIdx: number,
    hitIndices: number[],
    snap: PlaybackSnapshot
  ): HTMLElement {
    const row = document.createElement('div');
    row.className = 'rp-eprow';
    row.dataset.origIdx = String(origIdx);
    row.dataset.vid = ep.videoId;
    row.dataset.page = String(ep.page);

    const idxEl = document.createElement('span');
    idxEl.className = 'rp-epidx';
    idxEl.textContent = `P${ep.index}`;

    const tx = document.createElement('span');
    tx.className = 'rp-eptitle';
    tx.title = `P${ep.index} · ${ep.title}`;
    appendHighlightedText(tx, ep.title, hitIndices);

    const durEl = document.createElement('span');
    durEl.className = 'rp-epdur';
    durEl.textContent = ep.duration > 0 ? fmtTime(ep.duration) : '';

    row.appendChild(idxEl);
    row.appendChild(tx);
    row.appendChild(durEl);

    if (snap.item && resolveTrackSource(snap.item) === 'bilibili') {
      const epPage = Math.max(1, Math.floor(ep.page || 1));
      const faved = this.handlers.isEpisodeFav(ep.videoId, epPage);
      const favBtn = document.createElement('button');
      favBtn.className = 'rp-itembtn rp-epfav' + (faved ? ' rp-faved' : '');
      favBtn.type = 'button';
      favBtn.innerHTML = ICON_HEART;
      favBtn.title = faved ? '取消收藏该分集' : '收藏该分集';
      favBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.handlers.onToggleFavoriteEpisode({
          videoId: ep.videoId,
          title: ep.title || `P${ep.index}`,
          channel: snap.item?.channel || '',
          duration: ep.duration > 0 ? fmtTime(ep.duration) : '',
          vc: 0,
          source: 'bilibili',
          thumb: snap.item?.thumb || '',
          page: epPage,
          singleEpisode: true,
        });
      });
      row.appendChild(favBtn);
    }

    row.addEventListener('click', () => {
      void emit('player:select-episode', { videoId: ep.videoId, page: ep.page });
    });
    return row;
  }

  private rebuildList(snap: PlaybackSnapshot, scrollToCurrent: boolean): void {
    const eps = snap.episodes || [];
    const activeIdx = this.findActiveEpisodeIdx(snap);
    const results = searchEpisodes(eps, this.searchQuery);
    this.filteredResults = results;

    if (this.searchQuery.trim()) {
      this.matchStatEl.textContent = `${results.length}/${eps.length}`;
    } else {
      this.matchStatEl.textContent = '';
    }

    this.listEl.textContent = '';
    if (!results.length) {
      const empty = document.createElement('div');
      empty.className = 'rp-status';
      empty.textContent = '未找到匹配的分集，可尝试拼音、首字母或集号';
      this.listEl.appendChild(empty);
      return;
    }

    const frag = document.createDocumentFragment();
    for (const r of results) {
      const row = this.buildRow(r.ep, r.origIdx, r.hitIndices, snap);
      if (r.origIdx === activeIdx) {
        row.classList.add('rp-ep-cur');
      }
      frag.appendChild(row);
    }
    this.listEl.appendChild(frag);

    if (this.searchQuery.trim()) {
      this.listEl.scrollTop = 0;
    } else if (scrollToCurrent) {
      this.scrollToActiveRow(false);
    }
  }

  render(snap: PlaybackSnapshot, mode: EpisodePlayMode, scrollToCurrent = false): void {
    const vid = snap.item?.videoId || '';
    if (this.lastVideoId && vid !== this.lastVideoId) {
      this.resetSearch();
    }
    this.lastVideoId = vid;
    this.lastSnap = snap;
    this.lastMode = mode;

    const eps = snap.episodes || [];
    const activeIdx = Math.max(0, this.findActiveEpisodeIdx(snap));
    const baseTitle =
      snap.collectionTitle || (snap.collectionKind === 'season' ? '视频合集' : '分P选集');
    const titleText = eps.length ? `${baseTitle} (${activeIdx + 1}/${eps.length})` : baseTitle;
    this.titleEl.textContent = titleText;
    this.titleEl.title = titleText;

    const meta = MODE_META[mode] || MODE_META.seq;
    this.modeBtn.innerHTML = meta.icon;
    this.modeBtn.title = meta.title;
    this.modeBtn.classList.toggle('rp-active', meta.active);

    const isLast = eps.length >= 2 && activeIdx >= eps.length - 1;
    if (this.lastMode === 'shuffle') {
      this.nextBtn.title = '随机下一集 (Ctrl+Alt+N)';
    } else if (isLast) {
      this.nextBtn.title = '已是最后一集，点击回到 P1 (Ctrl+Alt+N)';
    } else {
      this.nextBtn.title = '选集下一集 (Ctrl+Alt+N)';
    }
    this.locateBtn.disabled = eps.length < 1;

    const renderSig = `${vid}|${eps.length}|${eps[0]?.videoId || ''}|${eps[0]?.page || 1}|${eps[eps.length - 1]?.videoId || ''}|${this.searchQuery.trim()}`;
    if (renderSig !== this.lastListRenderSig) {
      this.lastListRenderSig = renderSig;
      this.rebuildList(snap, scrollToCurrent && !this.searchQuery.trim());
    } else {
      const rows = this.listEl.querySelectorAll('.rp-eprow');
      rows.forEach((r) => {
        const rowEl = r as HTMLElement;
        const orig = Number(rowEl.dataset.origIdx);
        rowEl.classList.toggle('rp-ep-cur', orig === activeIdx);
        const favBtn = rowEl.querySelector<HTMLButtonElement>('.rp-epfav');
        if (favBtn && rowEl.dataset.vid) {
          const epPage = Math.max(1, Number(rowEl.dataset.page) || 1);
          const faved = this.handlers.isEpisodeFav(rowEl.dataset.vid, epPage);
          favBtn.classList.toggle('rp-faved', faved);
          favBtn.title = faved ? '取消收藏该分集' : '收藏该分集';
        }
      });
      if (scrollToCurrent && !this.searchQuery.trim()) {
        this.scrollToActiveRow(false);
      }
    }
  }
}
