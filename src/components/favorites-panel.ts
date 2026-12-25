import type { Playlist, PlaylistColor, RowState, Track } from '../types/models';
import { resolveTrackSource, sourceDisplayName, trackIdentityKey } from '../utils/format';
import {
  ICON_ARROW_LEFT,
  ICON_BOOKMARK,
  ICON_EDIT,
  ICON_HEART,
  ICON_HISTORY,
  ICON_LIST_PLUS,
  ICON_MORE,
  ICON_PLAY,
  ICON_PLAYLISTS,
  ICON_PLUS,
  ICON_TRASH,
  ICON_X,
} from '../utils/icons';
import { PLAYLIST_COLORS, playlistColorCss } from '../utils/playlist-podcast';
import { appendTrackHighlightedText, searchTracks } from '../utils/track-search';

type FavTab = 'fav' | 'recent' | 'playlists';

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
  private tabsWrapEl: HTMLElement;
  private favTabBtn: HTMLButtonElement;
  private recentTabBtn: HTMLButtonElement;
  private plTabBtn: HTMLButtonElement;
  private backBtn: HTMLButtonElement;
  private plTitleEl: HTMLElement;
  private newPlBtn: HTMLButtonElement;
  private playAllBtn: HTMLButtonElement;
  private moreBtn: HTMLButtonElement;
  private clearBtn: HTMLButtonElement;
  private menuEl: HTMLElement;
  private editorEl: HTMLElement;
  private editorInput: HTMLInputElement;
  private editorColorsEl: HTMLElement;
  private searchWrapEl: HTMLElement;
  private searchInputEl: HTMLInputElement;
  private searchClearBtn: HTMLButtonElement;
  private matchStatEl: HTMLElement;
  private listEl: HTMLElement;
  private handlers: FavoritesPanelHandlers;

  private activeTab: FavTab = 'fav';
  private activePlaylistId: string | null = null;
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
        <div class="rp-fav-tabs" role="tablist" aria-label="收藏、最近与歌单">
          <button class="rp-fav-tab rp-active" data-tab="fav" type="button" role="tab" aria-label="收藏" title="收藏">${ICON_BOOKMARK}</button>
          <button class="rp-fav-tab" data-tab="recent" type="button" role="tab" aria-label="最近播放" title="最近播放">${ICON_HISTORY}</button>
          <button class="rp-fav-tab" data-tab="playlists" type="button" role="tab" aria-label="歌单" title="歌单">${ICON_PLAYLISTS}</button>
        </div>
        <button class="rp-btn rp-pl-back" type="button" title="返回歌单列表" style="display:none">${ICON_ARROW_LEFT}</button>
        <span class="rp-ptitle rp-pl-title" style="display:none"></span>
        <span class="rp-spacer"></span>
        <button class="rp-btn rp-pl-newbtn" type="button" title="新建歌单" style="display:none">${ICON_PLUS}</button>
        <button class="rp-btn rp-fav-playall" type="button" title="播放全部">${ICON_PLAY}</button>
        <button class="rp-btn rp-pl-more" type="button" title="更多操作" aria-haspopup="menu" aria-expanded="false" style="display:none">${ICON_MORE}</button>
        <button class="rp-btn rp-hclear" type="button" title="清空收藏">${ICON_TRASH}</button>
        <button class="rp-btn rp-fclose" type="button" title="关闭">${ICON_X}</button>
      </div>
      <div class="rp-pl-menu" role="menu"></div>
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

    this.tabsWrapEl = this.el.querySelector('.rp-fav-tabs')!;
    this.favTabBtn = this.el.querySelector('[data-tab="fav"]')!;
    this.recentTabBtn = this.el.querySelector('[data-tab="recent"]')!;
    this.plTabBtn = this.el.querySelector('[data-tab="playlists"]')!;
    this.backBtn = this.el.querySelector('.rp-pl-back')!;
    this.plTitleEl = this.el.querySelector('.rp-pl-title')!;
    this.newPlBtn = this.el.querySelector('.rp-pl-newbtn')!;
    this.playAllBtn = this.el.querySelector('.rp-fav-playall')!;
    this.moreBtn = this.el.querySelector('.rp-pl-more')!;
    this.clearBtn = this.el.querySelector('.rp-hclear')!;
    this.menuEl = this.el.querySelector('.rp-pl-menu')!;
    this.editorEl = this.el.querySelector('.rp-pl-editor')!;
    this.editorInput = this.el.querySelector('.rp-pl-ed-input')!;
    this.editorColorsEl = this.el.querySelector('.rp-pl-colors')!;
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
    this.plTabBtn.addEventListener('click', () => this.switchTab('playlists'));

    this.backBtn.addEventListener('click', () => {
      this.activePlaylistId = null;
      this.closeMenu();
      this.editorMode = null;
      this.resetSearchOnly();
      this.renderCurrentList();
      this.listEl.scrollTop = 0;
      this.handlers.onLayoutChanged?.();
    });

    this.newPlBtn.addEventListener('click', () => {
      this.closeMenu();
      this.openCreateEditor();
    });

    this.playAllBtn.addEventListener('click', () => {
      this.closeMenu();
      if (this.activeTab === 'playlists') {
        const pl = this.getActivePlaylist();
        if (pl && pl.items.length) this.handlers.onPlayPlaylist(pl.items, pl.name);
        return;
      }
      if (this.lastFavorites.length) {
        this.handlers.onPlayFavorites(this.lastFavorites);
      }
    });

    this.moreBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (this.menuOpen) this.closeMenu();
      else this.openMenu();
    });

    this.clearBtn.addEventListener('click', () => {
      this.closeMenu();
      if (this.activeTab === 'recent') this.handlers.onClearHistory();
      else this.handlers.onClearFavorites();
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
    this.editorInput.addEventListener('keydown', (e) => {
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
      const curList = this.getActiveTrackList();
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
          this.resetSearchOnly();
          this.renderCurrentList();
          this.listEl.scrollTop = 0;
          this.handlers.onLayoutChanged?.();
        } else {
          this.searchInputEl.blur();
        }
      }
    });

    this.searchClearBtn.addEventListener('click', () => {
      this.resetSearchOnly();
      this.renderCurrentList();
      this.listEl.scrollTop = 0;
      this.handlers.onLayoutChanged?.();
      this.searchInputEl.focus();
    });
  }

  private getActivePlaylist(): Playlist | null {
    if (this.activeTab !== 'playlists' || !this.activePlaylistId) return null;
    return this.lastPlaylists.find((p) => p.id === this.activePlaylistId) || null;
  }

  private getActiveTrackList(): Track[] {
    if (this.activeTab === 'recent') return this.lastHistory;
    if (this.activeTab === 'playlists') return this.getActivePlaylist()?.items || [];
    return this.lastFavorites;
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
    const pl = this.getActivePlaylist();
    if (!pl) {
      this.appendMenuItem('导入歌单…', () => this.handlers.onImportPlaylist());
      return;
    }

    this.appendMenuItem(
      '追加到队列',
      () => this.handlers.onAppendPlaylist(pl.items, pl.name),
      { disabled: pl.items.length === 0 }
    );
    if (this.lastCurrentTrack?.videoId) {
      const curKey = trackIdentityKey(this.lastCurrentTrack);
      const hasCur = pl.items.some((x) => trackIdentityKey(x) === curKey);
      this.appendMenuItem(hasCur ? '移出当前曲目' : '收录当前曲目', () => {
        if (this.lastCurrentTrack) {
          this.handlers.onToggleTrackInPlaylist(pl.id, this.lastCurrentTrack);
        }
      });
    }
    this.appendMenuSep();
    this.appendMenuItem('编辑名称 / 配色', () => this.openEditEditor(pl));
    this.appendMenuItem('导出歌单…', () => this.handlers.onExportPlaylist(pl));
    this.appendMenuSep();
    this.appendMenuItem('清空歌单', () => this.handlers.onClearPlaylist(pl), {
      disabled: pl.items.length === 0,
    });
    this.appendMenuItem('删除歌单', () => this.handlers.onDeletePlaylist(pl), {
      danger: true,
    });
  }

  private openCreateEditor(): void {
    this.editorMode = 'create';
    this.editorColor = 'emerald';
    this.editorInput.value = '';
    this.renderEditorColors();
    this.editorEl.style.display = 'flex';
    this.editorInput.focus();
    this.handlers.onLayoutChanged?.();
  }

  private openEditEditor(pl: Playlist): void {
    this.editorMode = pl.id;
    this.editorColor = PLAYLIST_COLORS.find((c) => c.id === pl.color)?.id || 'accent';
    this.editorInput.value = pl.name;
    this.renderEditorColors();
    this.editorEl.style.display = 'flex';
    this.editorInput.focus();
    this.handlers.onLayoutChanged?.();
  }

  private submitEditor(): void {
    const name = this.editorInput.value.trim();
    if (!name) {
      this.editorInput.focus();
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
    this.editorColorsEl.textContent = '';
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
      this.editorColorsEl.appendChild(btn);
    }
  }

  private switchTab(next: FavTab): void {
    if (next === this.activeTab && !(next === 'playlists' && this.activePlaylistId)) return;
    this.activeTab = next;
    this.activePlaylistId = null;
    this.resetFilter();
    this.renderCurrentList();
    this.listEl.scrollTop = 0;
    this.handlers.onLayoutChanged?.();
  }

  private unlockListMinHeight(): void {
    this.lockedMinHeight = 0;
    this.listEl.style.minHeight = '';
  }

  private resetSearchOnly(): void {
    this.searchQuery = '';
    this.searchInputEl.value = '';
    this.unlockListMinHeight();
    this.searchClearBtn.classList.remove('rp-show');
    this.matchStatEl.classList.remove('rp-show');
    this.matchStatEl.textContent = '';
  }

  resetFilter(): void {
    this.closeMenu();
    this.editorMode = null;
    this.resetSearchOnly();
  }

  selectPlaylist(playlistId: string): void {
    this.activeTab = 'playlists';
    this.activePlaylistId = playlistId;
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
    if (this.activePlaylistId && !this.lastPlaylists.some((p) => p.id === this.activePlaylistId)) {
      this.activePlaylistId = null;
    }
    this.renderCurrentList();
  }

  private renderCurrentList(): void {
    this.favTabBtn.title = `收藏 (${this.lastFavorites.length})`;
    this.recentTabBtn.title = `最近播放 (${this.lastHistory.length})`;
    this.plTabBtn.title = `歌单 (${this.lastPlaylists.length})`;

    this.favTabBtn.classList.toggle('rp-active', this.activeTab === 'fav');
    this.recentTabBtn.classList.toggle('rp-active', this.activeTab === 'recent');
    this.plTabBtn.classList.toggle('rp-active', this.activeTab === 'playlists');
    this.favTabBtn.setAttribute('aria-selected', String(this.activeTab === 'fav'));
    this.recentTabBtn.setAttribute('aria-selected', String(this.activeTab === 'recent'));
    this.plTabBtn.setAttribute('aria-selected', String(this.activeTab === 'playlists'));

    const isPlTab = this.activeTab === 'playlists';
    const curPl = this.getActivePlaylist();
    const inPlDetail = isPlTab && !!curPl;

    this.tabsWrapEl.style.display = inPlDetail ? 'none' : 'inline-flex';
    this.backBtn.style.display = inPlDetail ? '' : 'none';
    this.plTitleEl.style.display = inPlDetail ? '' : 'none';

    this.newPlBtn.style.display = isPlTab && !inPlDetail ? '' : 'none';
    this.moreBtn.style.display = isPlTab ? '' : 'none';
    this.clearBtn.style.display = isPlTab ? 'none' : '';

    this.editorEl.style.display = isPlTab && this.editorMode ? 'flex' : 'none';
    if (isPlTab && this.editorMode) this.renderEditorColors();

    this.listEl.textContent = '';

    // 歌单 Level 1：歌单总览
    if (isPlTab && !curPl) {
      this.playAllBtn.style.display = 'none';
      this.searchWrapEl.style.display = 'none';
      this.lastFiltered = [];

      if (!this.lastPlaylists.length) {
        const s = document.createElement('div');
        s.className = 'rp-status';
        s.textContent = '还没有歌单 · 点右上角 + 新建';
        this.listEl.appendChild(s);
        return;
      }

      const frag = document.createDocumentFragment();
      for (const item of this.lastPlaylists) {
        const row = document.createElement('div');
        row.className = 'rp-item rp-pl-row';
        row.title = item.name;

        const dot = document.createElement('span');
        dot.className = 'rp-pl-dot';
        dot.style.background = playlistColorCss(item.color);

        const main = document.createElement('div');
        main.className = 'rp-itemmain';
        const t = document.createElement('div');
        t.className = 'rp-itemtitle';
        t.textContent = item.name;
        const sub = document.createElement('div');
        sub.className = 'rp-itemsub';
        sub.textContent = `${item.items.length} 首`;
        main.append(t, sub);

        const acts = document.createElement('div');
        acts.className = 'rp-item-acts';

        if (item.items.length > 0) {
          const playBtn = document.createElement('button');
          playBtn.type = 'button';
          playBtn.className = 'rp-itembtn';
          playBtn.innerHTML = ICON_PLAY;
          playBtn.title = '整单播放';
          playBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            this.handlers.onPlayPlaylist(item.items, item.name);
          });
          acts.appendChild(playBtn);
        }

        const editBtn = document.createElement('button');
        editBtn.type = 'button';
        editBtn.className = 'rp-itembtn';
        editBtn.innerHTML = ICON_EDIT;
        editBtn.title = '编辑名称与配色';
        editBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          this.openEditEditor(item);
        });

        const delBtn = document.createElement('button');
        delBtn.type = 'button';
        delBtn.className = 'rp-itembtn';
        delBtn.innerHTML = ICON_X;
        delBtn.title = '删除歌单';
        delBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          this.handlers.onDeletePlaylist(item);
        });

        acts.append(editBtn, delBtn);
        row.append(dot, main, acts);
        row.addEventListener('click', () => this.selectPlaylist(item.id));
        frag.appendChild(row);
      }
      this.listEl.appendChild(frag);
      return;
    }

    // 歌单 Level 2 标题填充
    if (inPlDetail && curPl) {
      this.plTitleEl.textContent = '';
      const dot = document.createElement('span');
      dot.className = 'rp-pl-dot';
      dot.style.background = playlistColorCss(curPl.color);
      const nameEl = document.createElement('span');
      nameEl.className = 'rp-pl-name';
      nameEl.textContent = curPl.name;
      this.plTitleEl.append(dot, nameEl);
    }

    const baseList = this.getActiveTrackList();
    const hasItems = baseList.length > 0;
    const isFavTab = this.activeTab === 'fav';
    const isRecentTab = this.activeTab === 'recent';

    this.playAllBtn.style.display = (isFavTab || inPlDetail) && hasItems ? '' : 'none';
    this.playAllBtn.title = inPlDetail && curPl ? `播放「${curPl.name}」` : '播放全部收藏';
    this.clearBtn.title = isRecentTab ? '清空最近播放历史' : '清空全部收藏';
    this.clearBtn.disabled = !hasItems;

    const q = this.searchQuery.trim();
    this.searchWrapEl.style.display = baseList.length >= 6 || q.length > 0 ? 'flex' : 'none';
    this.searchClearBtn.classList.toggle('rp-show', !!q);
    this.matchStatEl.classList.toggle('rp-show', !!q);

    if (!hasItems) {
      this.lastFiltered = [];
      const s = document.createElement('div');
      s.className = 'rp-status';
      s.textContent = isRecentTab
        ? '还没有播放记录'
        : inPlDetail
          ? '歌单为空 · 点播放坞「加入歌单」或右上角 ⋯ 收录当前'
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
      if (src !== 'bilibili') parts.push(sourceDisplayName(src));
      if (it.singleEpisode || (isRecentTab && it.page && it.page > 1)) {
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

      if (isRecentTab) {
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
      } else if (inPlDetail && curPl) {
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
