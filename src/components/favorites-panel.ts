import type { RowState, Track } from '../types/models';
import { resolveTrackSource, sourceDisplayName } from '../utils/format';
import {
  ICON_BOOKMARK,
  ICON_HEART,
  ICON_HISTORY,
  ICON_LIST_PLUS,
  ICON_PLAY,
  ICON_PLUS,
  ICON_TRASH,
  ICON_X,
} from '../utils/icons';
import { appendTrackHighlightedText, searchTracks } from '../utils/track-search';

type FavTab = 'fav' | 'recent';

export interface FavoritesPanelHandlers {
  onClose: () => void;
  onPlay: (item: Track) => void;
  onRemoveFavorite: (item: Track) => void;
  onToggleFavorite: (item: Track) => void;
  onAddToQueue: (item: Track) => void;
  onRemoveHistory: (item: Track) => void;
  onClearFavorites: () => void;
  onClearHistory: () => void;
  onPlayFavorites: (items: Track[]) => void;
  onOpenPlaylistPicker: (item: Track, anchorEl: HTMLElement) => void;
  getRowState: (item: Track) => RowState;
  isFav: (item: Track) => boolean;
  onLayoutChanged?: () => void;
}

export class FavoritesPanel {
  el: HTMLElement;
  private favTabBtn: HTMLButtonElement;
  private recentTabBtn: HTMLButtonElement;
  private playAllBtn: HTMLButtonElement;
  private clearBtn: HTMLButtonElement;
  private searchWrapEl: HTMLElement;
  private searchInputEl: HTMLInputElement;
  private searchClearBtn: HTMLButtonElement;
  private matchStatEl: HTMLElement;
  private listEl: HTMLElement;
  private handlers: FavoritesPanelHandlers;

  private activeTab: FavTab = 'fav';
  private searchQuery = '';
  private lastFavorites: Track[] = [];
  private lastHistory: Track[] = [];
  private lastFiltered: Track[] = [];
  private lockedMinHeight = 0;

  constructor(handlers: FavoritesPanelHandlers) {
    this.handlers = handlers;
    this.el = document.createElement('div');
    this.el.className = 'rp-card rp-fav-card';
    this.el.innerHTML = `
      <div class="rp-phead">
        <div class="rp-fav-tabs" role="tablist" aria-label="收藏与最近播放">
          <button class="rp-fav-tab rp-active" data-tab="fav" type="button">${ICON_BOOKMARK}<span>收藏 (0)</span></button>
          <button class="rp-fav-tab" data-tab="recent" type="button">${ICON_HISTORY}<span>最近 (0)</span></button>
        </div>
        <span class="rp-spacer"></span>
        <button class="rp-btn rp-fav-playall" type="button" title="播放全部收藏">${ICON_PLAY}</button>
        <button class="rp-btn rp-hclear" type="button" title="清空收藏">${ICON_TRASH}</button>
        <button class="rp-btn rp-fclose" type="button" title="关闭">${ICON_X}</button>
      </div>
      <div class="rp-list-searchwrap" style="display:none">
        <input class="rp-list-q" type="text" placeholder="筛选曲目（支持拼音）" autocomplete="off" spellcheck="false" />
        <span class="rp-list-match-stat"></span>
        <button class="rp-btn rp-list-qclear" type="button" title="清空筛选">${ICON_X}</button>
      </div>
      <div class="rp-list rp-list-tall rp-flist"></div>
    `;

    this.favTabBtn = this.el.querySelector('[data-tab="fav"]')!;
    this.recentTabBtn = this.el.querySelector('[data-tab="recent"]')!;
    this.playAllBtn = this.el.querySelector('.rp-fav-playall')!;
    this.clearBtn = this.el.querySelector('.rp-hclear')!;
    this.searchWrapEl = this.el.querySelector('.rp-list-searchwrap')!;
    this.searchInputEl = this.el.querySelector('.rp-list-q')!;
    this.searchClearBtn = this.el.querySelector('.rp-list-qclear')!;
    this.matchStatEl = this.el.querySelector('.rp-list-match-stat')!;
    this.listEl = this.el.querySelector('.rp-flist')!;

    this.bindEvents();
  }

  private bindEvents(): void {
    this.favTabBtn.addEventListener('click', () => this.switchTab('fav'));
    this.recentTabBtn.addEventListener('click', () => this.switchTab('recent'));
    this.playAllBtn.addEventListener('click', () => {
      if (!this.lastFavorites.length) return;
      this.handlers.onPlayFavorites(this.lastFavorites);
    });
    this.clearBtn.addEventListener('click', () => {
      if (this.activeTab === 'recent') this.handlers.onClearHistory();
      else this.handlers.onClearFavorites();
    });
    this.el.querySelector('.rp-fclose')!.addEventListener('click', () => this.handlers.onClose());

    this.searchInputEl.addEventListener('input', () => {
      const nextQ = this.searchInputEl.value;
      const wasFiltering = !!this.searchQuery.trim();
      const nowFiltering = !!nextQ.trim();
      const curList = this.getActiveBaseList();
      if (!wasFiltering && nowFiltering && curList.length >= 6) {
        const curH = Math.round(this.listEl.getBoundingClientRect().height);
        if (curH > 0) {
          this.lockedMinHeight = Math.min(curH, 330);
          this.listEl.style.minHeight = `${this.lockedMinHeight}px`;
        }
      } else if (!nowFiltering) {
        this.unlockListMinHeight();
      }
      this.searchQuery = nextQ;
      this.renderCurrentList();
      this.listEl.scrollTop = 0;
      this.handlers.onLayoutChanged?.();
    });

    this.searchInputEl.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        if (this.lastFiltered.length > 0) {
          this.handlers.onPlay(this.lastFiltered[0]);
        }
      } else if (e.key === 'Escape') {
        if (this.searchInputEl.value) {
          e.preventDefault();
          e.stopPropagation();
          this.resetFilter();
          this.renderCurrentList();
          this.listEl.scrollTop = 0;
          this.handlers.onLayoutChanged?.();
        } else {
          this.searchInputEl.blur();
        }
      }
    });

    this.searchClearBtn.addEventListener('click', () => {
      this.resetFilter();
      this.renderCurrentList();
      this.listEl.scrollTop = 0;
      this.handlers.onLayoutChanged?.();
      this.searchInputEl.focus();
    });
  }

  private getActiveBaseList(): Track[] {
    return this.activeTab === 'recent' ? this.lastHistory : this.lastFavorites;
  }

  private switchTab(next: FavTab): void {
    if (next === this.activeTab) return;
    this.activeTab = next;
    this.resetFilter();
    this.renderCurrentList();
    this.listEl.scrollTop = 0;
    this.handlers.onLayoutChanged?.();
  }

  private unlockListMinHeight(): void {
    this.lockedMinHeight = 0;
    this.listEl.style.minHeight = '';
  }

  resetFilter(): void {
    this.searchQuery = '';
    this.searchInputEl.value = '';
    this.unlockListMinHeight();
    this.searchClearBtn.classList.remove('rp-show');
    this.matchStatEl.classList.remove('rp-show');
    this.matchStatEl.textContent = '';
  }

  render(favorites: Track[], recentHistory: Track[] = []): void {
    this.lastFavorites = favorites;
    this.lastHistory = recentHistory;
    this.renderCurrentList();
  }

  private renderCurrentList(): void {
    const favCount = this.lastFavorites.length;
    const histCount = this.lastHistory.length;
    const favLabel = this.favTabBtn.querySelector('span');
    const recLabel = this.recentTabBtn.querySelector('span');
    if (favLabel) favLabel.textContent = `收藏 (${favCount})`;
    if (recLabel) recLabel.textContent = `最近 (${histCount})`;

    const isFavTab = this.activeTab === 'fav';
    this.favTabBtn.classList.toggle('rp-active', isFavTab);
    this.recentTabBtn.classList.toggle('rp-active', !isFavTab);

    const baseList = this.getActiveBaseList();
    const hasItems = baseList.length > 0;

    this.playAllBtn.style.display = isFavTab && hasItems ? '' : 'none';
    this.clearBtn.title = isFavTab ? '清空全部收藏' : '清空最近播放历史';
    this.clearBtn.disabled = !hasItems;

    const q = this.searchQuery.trim();
    this.searchWrapEl.style.display = baseList.length >= 6 || q.length > 0 ? 'flex' : 'none';
    this.searchClearBtn.classList.toggle('rp-show', !!q);
    this.matchStatEl.classList.toggle('rp-show', !!q);

    this.listEl.textContent = '';
    if (!hasItems) {
      this.lastFiltered = [];
      const s = document.createElement('div');
      s.className = 'rp-status';
      s.textContent = isFavTab
        ? '还没有收藏 · 点播放坞或队列行的爱心即可收藏'
        : '还没有播放记录';
      this.listEl.appendChild(s);
      return;
    }

    const results = searchTracks(baseList, q);
    this.lastFiltered = results.map((r) => r.track);
    this.matchStatEl.textContent = q ? `${results.length}/${baseList.length}` : '';

    if (!results.length) {
      const s = document.createElement('div');
      s.className = 'rp-status';
      s.textContent = '没有匹配的曲目';
      this.listEl.appendChild(s);
      return;
    }

    const frag = document.createDocumentFragment();
    for (const r of results) {
      const it = r.track;
      const st = this.handlers.getRowState(it);
      const row = document.createElement('div');
      row.className = 'rp-item' + (st === 'playing' || st === 'loading' ? ' rp-rowplaying' : '');
      row.dataset.videoId = it.videoId;
      row.title = it.title || it.videoId;

      const main = document.createElement('div');
      main.className = 'rp-itemmain';
      const t = document.createElement('div');
      t.className = 'rp-itemtitle';
      t.appendChild(document.createTextNode(`${r.origIdx + 1}. `));
      appendTrackHighlightedText(t, it.title || it.videoId, r.titleHitIndices);

      const sub = document.createElement('div');
      sub.className = 'rp-itemsub';
      const parts: string[] = [];
      const src = resolveTrackSource(it);
      if (src !== 'bilibili') {
        parts.push(sourceDisplayName(src));
      }
      if (it.singleEpisode || (!isFavTab && it.page && it.page > 1)) {
        parts.push(`P${Math.max(1, it.page || 1)}`);
      }
      const label =
        st === 'loading'
          ? '加载中…'
          : st === 'playing'
            ? '正在播放'
            : st === 'queued'
              ? '已在队列'
              : it.channel || '';
      if (label) parts.push(label);
      if (st && it.channel) parts.push(it.channel);
      if (it.duration) parts.push(it.duration);
      sub.textContent = parts.filter(Boolean).join(' · ');

      main.appendChild(t);
      if (sub.textContent) main.appendChild(sub);
      row.appendChild(main);

      const acts = document.createElement('div');
      acts.className = 'rp-item-acts';

      if (!isFavTab) {
        const queued = st === 'queued' || st === 'playing' || st === 'loading';
        const addBtn = document.createElement('button');
        addBtn.className = 'rp-itembtn rp-addbtn' + (queued ? ' rp-added' : '');
        addBtn.innerHTML = ICON_PLUS;
        addBtn.title = queued ? '已在队列中' : '加入播放队列';
        addBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          this.handlers.onAddToQueue(it);
        });

        const faved = this.handlers.isFav(it);
        const favBtn = document.createElement('button');
        favBtn.className = 'rp-itembtn' + (faved ? ' rp-faved' : '');
        favBtn.innerHTML = ICON_HEART;
        favBtn.title = faved ? '取消收藏' : '收藏';
        favBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          this.handlers.onToggleFavorite(it);
        });

        const delBtn = document.createElement('button');
        delBtn.className = 'rp-itembtn';
        delBtn.innerHTML = ICON_X;
        delBtn.title = '移除该条记录';
        delBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          this.handlers.onRemoveHistory(it);
        });

        acts.append(addBtn, favBtn, delBtn);
      } else {
        const addPlBtn = document.createElement('button');
        addPlBtn.className = 'rp-itembtn rp-pl-trigger';
        addPlBtn.innerHTML = ICON_LIST_PLUS;
        addPlBtn.title = '加入歌单…';
        addPlBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          this.handlers.onOpenPlaylistPicker(it, addPlBtn);
        });

        const del = document.createElement('button');
        del.className = 'rp-itembtn';
        del.innerHTML = ICON_X;
        del.title = '取消收藏';
        del.addEventListener('click', (e) => {
          e.stopPropagation();
          this.handlers.onRemoveFavorite(it);
        });
        acts.append(addPlBtn, del);
      }

      row.appendChild(acts);
      row.addEventListener('click', () => this.handlers.onPlay(it));
      frag.appendChild(row);
    }
    this.listEl.appendChild(frag);
  }
}
