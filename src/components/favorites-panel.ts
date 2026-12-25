import type { Playlist, PlaylistColor, RowState, Track } from '../types/models';
import { resolveTrackSource, sourceDisplayName, trackIdentityKey } from '../utils/format';
import {
  ICON_BOOKMARK,
  ICON_HEART,
  ICON_HISTORY,
  ICON_LIST_PLUS,
  ICON_MORE,
  ICON_PLAY,
  ICON_PLUS,
  ICON_TRASH,
  ICON_X,
} from '../utils/icons';
import { PLAYLIST_COLORS, playlistColorCss } from '../utils/playlist-podcast';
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
  onCreatePlaylist: (name: string, color: PlaylistColor) => Playlist | null;
  onUpdatePlaylist: (id: string, name: string, color: PlaylistColor) => void;
  onDeletePlaylist: (playlist: Playlist) => void;
  onClearPlaylist: (playlist: Playlist) => void;
  onRemoveFromPlaylist: (playlistId: string, item: Track) => void;
  onToggleTrackInPlaylist: (playlistId: string, item: Track) => void;
  onPlayPlaylist: (items: Track[], label: string) => void;
  onAppendPlaylist: (items: Track[], label: string) => void;
  onImportPlaylist: () => void;
  onExportPlaylist: (playlist: Playlist) => void;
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
  private moreBtn: HTMLButtonElement;
  private clearBtn: HTMLButtonElement;
  private menuEl: HTMLElement;
  private plStripEl: HTMLElement;
  private plEditorEl: HTMLElement;
  private plEditorInput: HTMLInputElement;
  private plEditorColorsEl: HTMLElement;
  private searchWrapEl: HTMLElement;
  private searchInputEl: HTMLInputElement;
  private searchClearBtn: HTMLButtonElement;
  private matchStatEl: HTMLElement;
  private listEl: HTMLElement;
  private handlers: FavoritesPanelHandlers;

  private activeTab: FavTab = 'fav';
  private activePlaylistId = '__default__';
  private editorMode: null | 'create' | string = null;
  private editorColor: PlaylistColor = 'emerald';
  private menuOpen = false;
  private searchQuery = '';
  private lastFavorites: Track[] = [];
  private lastHistory: Track[] = [];
  private lastPlaylists: Playlist[] = [];
  private lastCurrentTrack: Track | null = null;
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
        <button class="rp-btn rp-pl-playall" type="button" title="整单播放">${ICON_PLAY}</button>
        <button class="rp-btn rp-pl-more" type="button" title="更多操作" aria-haspopup="menu" aria-expanded="false">${ICON_MORE}</button>
        <button class="rp-btn rp-hclear" type="button" title="清空最近播放历史">${ICON_TRASH}</button>
        <button class="rp-btn rp-fclose" type="button" title="关闭">${ICON_X}</button>
      </div>
      <div class="rp-pl-menu" role="menu"></div>
      <div class="rp-pl-strip" style="display:none"></div>
      <div class="rp-pl-editor" style="display:none">
        <input class="rp-pl-ed-input" type="text" maxlength="20" placeholder="歌单名称（最多 20 字）" autocomplete="off" spellcheck="false" />
        <div class="rp-pl-ed-row">
          <div class="rp-pl-colors"></div>
          <div class="rp-pl-ed-btns">
            <button class="rp-mini-btn rp-pl-ed-cancel" type="button">取消</button>
            <button class="rp-mini-btn rp-active rp-pl-ed-save" type="button">保存</button>
          </div>
        </div>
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
    this.playAllBtn = this.el.querySelector('.rp-pl-playall')!;
    this.moreBtn = this.el.querySelector('.rp-pl-more')!;
    this.clearBtn = this.el.querySelector('.rp-hclear')!;
    this.menuEl = this.el.querySelector('.rp-pl-menu')!;
    this.plStripEl = this.el.querySelector('.rp-pl-strip')!;
    this.plEditorEl = this.el.querySelector('.rp-pl-editor')!;
    this.plEditorInput = this.el.querySelector('.rp-pl-ed-input')!;
    this.plEditorColorsEl = this.el.querySelector('.rp-pl-colors')!;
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
      const curPl = this.getActiveCustomPlaylist();
      const curItems = curPl ? curPl.items : this.lastFavorites;
      if (!curItems.length) return;
      this.closeMenu();
      this.handlers.onPlayPlaylist(curItems, curPl ? curPl.name : '默认收藏');
    });
    this.moreBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (this.menuOpen) this.closeMenu();
      else this.openMenu();
    });
    this.clearBtn.addEventListener('click', () => {
      this.closeMenu();
      this.handlers.onClearHistory();
    });
    this.el.querySelector('.rp-fclose')!.addEventListener('click', () => {
      this.closeMenu();
      this.handlers.onClose();
    });

    document.addEventListener('click', (e) => {
      if (!this.menuOpen) return;
      const target = e.target as HTMLElement | null;
      if (!target) return;
      if (this.menuEl.contains(target) || this.moreBtn.contains(target)) return;
      this.closeMenu();
    });

    document.addEventListener('keydown', (e) => {
      if (this.menuOpen && e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        this.closeMenu();
      }
    });

    this.el.querySelector('.rp-pl-ed-cancel')!.addEventListener('click', () => {
      this.editorMode = null;
      this.renderCurrentList();
      this.handlers.onLayoutChanged?.();
    });
    this.el.querySelector('.rp-pl-ed-save')!.addEventListener('click', () => this.submitEditor());
    this.plEditorInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        this.submitEditor();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        this.editorMode = null;
        this.renderCurrentList();
        this.handlers.onLayoutChanged?.();
      }
    });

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

  private openMenu(): void {
    this.renderMenu();
    this.menuOpen = true;
    this.menuEl.classList.add('rp-show');
    this.moreBtn.setAttribute('aria-expanded', 'true');
  }

  private closeMenu(): void {
    if (!this.menuOpen) return;
    this.menuOpen = false;
    this.menuEl.classList.remove('rp-show');
    this.moreBtn.setAttribute('aria-expanded', 'false');
  }

  private appendMenuItem(
    label: string,
    onClick: () => void,
    opts?: { disabled?: boolean; danger?: boolean }
  ): void {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'rp-pl-menu-item' + (opts?.danger ? ' danger' : '');
    btn.setAttribute('role', 'menuitem');
    btn.textContent = label;
    btn.disabled = !!opts?.disabled;
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.closeMenu();
      onClick();
    });
    this.menuEl.appendChild(btn);
  }

  private appendMenuSep(): void {
    const sep = document.createElement('div');
    sep.className = 'rp-pl-menu-sep';
    sep.setAttribute('role', 'separator');
    this.menuEl.appendChild(sep);
  }

  private renderMenu(): void {
    this.menuEl.textContent = '';
    const curPl = this.getActiveCustomPlaylist();
    const curItems = curPl ? curPl.items : this.lastFavorites;
    const label = curPl ? curPl.name : '默认收藏';

    if (!curPl) {
      this.appendMenuItem(
        '追加到队列',
        () => this.handlers.onAppendPlaylist(curItems, label),
        { disabled: curItems.length === 0 }
      );
      this.appendMenuItem('新建歌单…', () => this.openCreateEditor());
      this.appendMenuItem('导入歌单…', () => this.handlers.onImportPlaylist());
      this.appendMenuSep();
      this.appendMenuItem('清空默认收藏', () => this.handlers.onClearFavorites(), {
        disabled: curItems.length === 0,
        danger: true,
      });
      return;
    }

    this.appendMenuItem(
      '追加到队列',
      () => this.handlers.onAppendPlaylist(curItems, label),
      { disabled: curItems.length === 0 }
    );
    if (this.lastCurrentTrack?.videoId) {
      const curKey = trackIdentityKey(this.lastCurrentTrack);
      const hasCur = curPl.items.some((x) => trackIdentityKey(x) === curKey);
      this.appendMenuItem(hasCur ? '移出当前曲目' : '收录当前曲目', () => {
        if (this.lastCurrentTrack) {
          this.handlers.onToggleTrackInPlaylist(curPl.id, this.lastCurrentTrack);
        }
      });
    }
    this.appendMenuSep();
    this.appendMenuItem('编辑名称 / 配色', () => this.openEditEditor(curPl));
    this.appendMenuItem('导出歌单…', () => this.handlers.onExportPlaylist(curPl));
    this.appendMenuItem('导入歌单…', () => this.handlers.onImportPlaylist());
    this.appendMenuSep();
    this.appendMenuItem('清空歌单', () => this.handlers.onClearPlaylist(curPl), {
      disabled: curItems.length === 0,
    });
    this.appendMenuItem('删除歌单', () => this.handlers.onDeletePlaylist(curPl), {
      danger: true,
    });
  }

  private openCreateEditor(): void {
    this.editorMode = 'create';
    this.editorColor = 'emerald';
    this.plEditorInput.value = '';
    this.renderEditorColors();
    this.plEditorEl.style.display = 'flex';
    this.plEditorInput.focus();
    this.handlers.onLayoutChanged?.();
  }

  private openEditEditor(pl: Playlist): void {
    this.editorMode = pl.id;
    this.editorColor = PLAYLIST_COLORS.find((c) => c.id === pl.color)?.id || 'accent';
    this.plEditorInput.value = pl.name;
    this.renderEditorColors();
    this.plEditorEl.style.display = 'flex';
    this.plEditorInput.focus();
    this.handlers.onLayoutChanged?.();
  }

  private getActiveCustomPlaylist(): Playlist | null {
    if (this.activeTab !== 'fav' || this.activePlaylistId === '__default__') return null;
    return this.lastPlaylists.find((p) => p.id === this.activePlaylistId) || null;
  }

  private getActiveBaseList(): Track[] {
    if (this.activeTab === 'recent') return this.lastHistory;
    const pl = this.getActiveCustomPlaylist();
    return pl ? pl.items : this.lastFavorites;
  }

  private submitEditor(): void {
    const name = this.plEditorInput.value.trim();
    if (!name) {
      this.plEditorInput.focus();
      return;
    }
    if (this.editorMode === 'create') {
      const created = this.handlers.onCreatePlaylist(name, this.editorColor);
      if (created) this.activePlaylistId = created.id;
    } else if (this.editorMode) {
      this.handlers.onUpdatePlaylist(this.editorMode, name, this.editorColor);
    }
    this.editorMode = null;
    this.renderCurrentList();
    this.handlers.onLayoutChanged?.();
  }

  private renderEditorColors(): void {
    this.plEditorColorsEl.textContent = '';
    for (const c of PLAYLIST_COLORS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'rp-pl-cbtn' + (this.editorColor === c.id ? ' active' : '');
      btn.title = c.name;
      btn.style.background = c.css;
      btn.addEventListener('click', () => {
        this.editorColor = c.id;
        this.renderEditorColors();
      });
      this.plEditorColorsEl.appendChild(btn);
    }
  }

  private switchTab(next: FavTab): void {
    if (next === this.activeTab) return;
    this.activeTab = next;
    this.closeMenu();
    this.editorMode = null;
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
    this.editorMode = null;
    this.closeMenu();
    this.unlockListMinHeight();
    this.searchClearBtn.classList.remove('rp-show');
    this.matchStatEl.classList.remove('rp-show');
    this.matchStatEl.textContent = '';
  }

  selectPlaylist(playlistId: string): void {
    this.activeTab = 'fav';
    this.activePlaylistId = playlistId;
    this.closeMenu();
    this.editorMode = null;
    this.resetFilter();
    this.renderCurrentList();
    this.listEl.scrollTop = 0;
    this.handlers.onLayoutChanged?.();
  }

  render(
    favorites: Track[],
    recentHistory: Track[] = [],
    playlists: Playlist[] = [],
    currentTrack: Track | null = null
  ): void {
    this.lastFavorites = favorites;
    this.lastHistory = recentHistory;
    this.lastPlaylists = playlists;
    this.lastCurrentTrack = currentTrack;
    if (
      this.activePlaylistId !== '__default__' &&
      !this.lastPlaylists.some((p) => p.id === this.activePlaylistId)
    ) {
      this.activePlaylistId = '__default__';
    }
    this.renderCurrentList();
  }

  private renderPlaylistStrip(): void {
    const showStrip = this.activeTab === 'fav' && this.lastPlaylists.length > 0;
    if (!showStrip) {
      this.plStripEl.style.display = 'none';
      this.plEditorEl.style.display = this.activeTab === 'fav' && this.editorMode ? 'flex' : 'none';
      if (this.activeTab === 'fav' && this.editorMode) this.renderEditorColors();
      return;
    }

    this.plStripEl.style.display = 'flex';
    this.plStripEl.textContent = '';

    const defPill = document.createElement('button');
    defPill.type = 'button';
    defPill.className = 'rp-pl-pill' + (this.activePlaylistId === '__default__' ? ' rp-active' : '');
    defPill.textContent = '默认';
    defPill.title = `默认收藏（${this.lastFavorites.length}）`;
    defPill.addEventListener('click', () => {
      if (this.activePlaylistId === '__default__' && !this.editorMode) return;
      this.activePlaylistId = '__default__';
      this.closeMenu();
      this.editorMode = null;
      this.resetFilter();
      this.renderCurrentList();
      this.listEl.scrollTop = 0;
      this.handlers.onLayoutChanged?.();
    });
    this.plStripEl.appendChild(defPill);

    for (const pl of this.lastPlaylists) {
      const pill = document.createElement('button');
      pill.type = 'button';
      pill.className = 'rp-pl-pill' + (this.activePlaylistId === pl.id ? ' rp-active' : '');
      pill.title = `${pl.name}（${pl.items.length}）`;
      const dot = document.createElement('span');
      dot.className = 'rp-pl-dot';
      dot.style.background = playlistColorCss(pl.color);
      const tx = document.createElement('span');
      tx.textContent = pl.name;
      pill.append(dot, tx);
      pill.addEventListener('click', () => {
        if (this.activePlaylistId === pl.id && !this.editorMode) return;
        this.activePlaylistId = pl.id;
        this.closeMenu();
        this.editorMode = null;
        this.resetFilter();
        this.renderCurrentList();
        this.listEl.scrollTop = 0;
        this.handlers.onLayoutChanged?.();
      });
      this.plStripEl.appendChild(pill);
    }

    const newPill = document.createElement('button');
    newPill.type = 'button';
    newPill.className = 'rp-pl-pill rp-pl-pill-new';
    newPill.textContent = '+';
    newPill.title = '新建歌单';
    newPill.addEventListener('click', () => {
      this.closeMenu();
      this.openCreateEditor();
    });
    this.plStripEl.appendChild(newPill);

    this.plEditorEl.style.display = this.editorMode ? 'flex' : 'none';
    if (this.editorMode) this.renderEditorColors();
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

    this.renderPlaylistStrip();

    const curPl = this.getActiveCustomPlaylist();
    const baseList = this.getActiveBaseList();
    const hasItems = baseList.length > 0;

    this.playAllBtn.style.display = isFavTab && hasItems ? '' : 'none';
    this.playAllBtn.title = `播放「${curPl ? curPl.name : '默认收藏'}」`;
    this.moreBtn.style.display = isFavTab ? '' : 'none';
    this.clearBtn.style.display = isFavTab ? 'none' : '';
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
      s.textContent = !isFavTab
        ? '还没有播放记录'
        : curPl
          ? '歌单为空 · 可在默认收藏添加或点右上角 ⋯ 收录当前'
          : '还没有收藏 · 点播放坞或队列行的爱心即可收藏';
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
      } else if (curPl) {
        const del = document.createElement('button');
        del.className = 'rp-itembtn';
        del.innerHTML = ICON_X;
        del.title = `从「${curPl.name}」移除`;
        del.addEventListener('click', (e) => {
          e.stopPropagation();
          this.handlers.onRemoveFromPlaylist(curPl.id, it);
        });
        acts.appendChild(del);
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
