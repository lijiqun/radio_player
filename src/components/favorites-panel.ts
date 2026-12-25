import type { Playlist, PlaylistColor, RowState, Track } from '../types/models';
import { resolveTrackSource, sourceDisplayName, trackIdentityKey } from '../utils/format';
import {
  ICON_BOOKMARK,
  ICON_DOWNLOAD,
  ICON_EDIT,
  ICON_HEART,
  ICON_HISTORY,
  ICON_LIST_PLUS,
  ICON_PLAY,
  ICON_PLUS,
  ICON_TRASH,
  ICON_UPLOAD,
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
  private importBtn: HTMLButtonElement;
  private clearBtn: HTMLButtonElement;
  private plStripEl: HTMLElement;
  private plEditorEl: HTMLElement;
  private plEditorInput: HTMLInputElement;
  private plEditorColorsEl: HTMLElement;
  private plActionsEl: HTMLElement;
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
    this.el.className = 'rp-card';
    this.el.innerHTML = `
      <div class="rp-phead">
        <div class="rp-fav-tabs" role="tablist" aria-label="收藏与最近播放">
          <button class="rp-fav-tab rp-active" data-tab="fav" type="button">${ICON_BOOKMARK}<span>收藏 (0)</span></button>
          <button class="rp-fav-tab" data-tab="recent" type="button">${ICON_HISTORY}<span>最近 (0)</span></button>
        </div>
        <span class="rp-spacer"></span>
        <button class="rp-btn rp-pl-import" type="button" title="导入单歌单 JSON">${ICON_UPLOAD}</button>
        <button class="rp-btn rp-hclear" type="button" title="清空全部收藏">${ICON_TRASH}</button>
        <button class="rp-btn rp-fclose" type="button" title="关闭">${ICON_X}</button>
      </div>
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
      <div class="rp-pl-actions" style="display:none"></div>
      <div class="rp-list-searchwrap" style="display:none">
        <input class="rp-list-q" type="text" placeholder="筛选：歌名 / 作者 / 拼音 / 首字母" autocomplete="off" spellcheck="false" />
        <span class="rp-list-match-stat"></span>
        <button class="rp-btn rp-list-qclear" type="button" title="清空筛选">${ICON_X}</button>
      </div>
      <div class="rp-list rp-list-tall rp-flist"></div>
    `;

    this.favTabBtn = this.el.querySelector('[data-tab="fav"]')!;
    this.recentTabBtn = this.el.querySelector('[data-tab="recent"]')!;
    this.importBtn = this.el.querySelector('.rp-pl-import')!;
    this.clearBtn = this.el.querySelector('.rp-hclear')!;
    this.plStripEl = this.el.querySelector('.rp-pl-strip')!;
    this.plEditorEl = this.el.querySelector('.rp-pl-editor')!;
    this.plEditorInput = this.el.querySelector('.rp-pl-ed-input')!;
    this.plEditorColorsEl = this.el.querySelector('.rp-pl-colors')!;
    this.plActionsEl = this.el.querySelector('.rp-pl-actions')!;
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
    this.importBtn.addEventListener('click', () => this.handlers.onImportPlaylist());
    this.clearBtn.addEventListener('click', () => {
      if (this.activeTab === 'recent') {
        this.handlers.onClearHistory();
        return;
      }
      const pl = this.getActiveCustomPlaylist();
      if (pl) this.handlers.onClearPlaylist(pl);
      else this.handlers.onClearFavorites();
    });
    this.el.querySelector('.rp-fclose')!.addEventListener('click', () => this.handlers.onClose());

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
    this.unlockListMinHeight();
    this.searchClearBtn.classList.remove('rp-show');
    this.matchStatEl.classList.remove('rp-show');
    this.matchStatEl.textContent = '';
  }

  selectPlaylist(playlistId: string): void {
    this.activeTab = 'fav';
    this.activePlaylistId = playlistId;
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
    if (this.activeTab !== 'fav') {
      this.plStripEl.style.display = 'none';
      this.plEditorEl.style.display = 'none';
      this.plActionsEl.style.display = 'none';
      return;
    }

    this.plStripEl.style.display = 'flex';
    this.plStripEl.textContent = '';

    const defPill = document.createElement('button');
    defPill.type = 'button';
    defPill.className = 'rp-pl-pill' + (this.activePlaylistId === '__default__' ? ' rp-active' : '');
    defPill.textContent = `默认收藏 (${this.lastFavorites.length})`;
    defPill.addEventListener('click', () => {
      if (this.activePlaylistId === '__default__' && !this.editorMode) return;
      this.activePlaylistId = '__default__';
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
      pill.title = pl.name;
      const dot = document.createElement('span');
      dot.className = 'rp-pl-dot';
      dot.style.background = playlistColorCss(pl.color);
      const tx = document.createElement('span');
      tx.textContent = `${pl.name} (${pl.items.length})`;
      pill.append(dot, tx);
      pill.addEventListener('click', () => {
        if (this.activePlaylistId === pl.id && !this.editorMode) return;
        this.activePlaylistId = pl.id;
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
    newPill.textContent = '+ 新建';
    newPill.addEventListener('click', () => {
      this.editorMode = 'create';
      this.editorColor = 'emerald';
      this.plEditorInput.value = '';
      this.renderEditorColors();
      this.plEditorEl.style.display = 'flex';
      this.plEditorInput.focus();
      this.handlers.onLayoutChanged?.();
    });
    this.plStripEl.appendChild(newPill);

    this.plEditorEl.style.display = this.editorMode ? 'flex' : 'none';
    if (this.editorMode) this.renderEditorColors();

    const curPl = this.getActiveCustomPlaylist();
    const curItems = curPl ? curPl.items : this.lastFavorites;
    const label = curPl ? curPl.name : '默认收藏';
    this.plActionsEl.style.display = 'flex';
    this.plActionsEl.textContent = '';

    const playAllBtn = document.createElement('button');
    playAllBtn.type = 'button';
    playAllBtn.className = 'rp-pl-act-btn primary';
    playAllBtn.innerHTML = `${ICON_PLAY}<span>整单播放</span>`;
    playAllBtn.disabled = curItems.length === 0;
    playAllBtn.title = `用「${label}」替换当前播放队列并从头播放`;
    playAllBtn.addEventListener('click', () => this.handlers.onPlayPlaylist(curItems, label));

    const appendBtn = document.createElement('button');
    appendBtn.type = 'button';
    appendBtn.className = 'rp-pl-act-btn';
    appendBtn.textContent = '+ 追加队列';
    appendBtn.disabled = curItems.length === 0;
    appendBtn.title = `将「${label}」中未在队列的曲目追加到队尾`;
    appendBtn.addEventListener('click', () => this.handlers.onAppendPlaylist(curItems, label));

    this.plActionsEl.append(playAllBtn, appendBtn);

    if (curPl) {
      if (this.lastCurrentTrack?.videoId) {
        const curKey = trackIdentityKey(this.lastCurrentTrack);
        const hasCur = curPl.items.some((x) => trackIdentityKey(x) === curKey);
        const curBtn = document.createElement('button');
        curBtn.type = 'button';
        curBtn.className = 'rp-pl-act-btn' + (hasCur ? ' done' : '');
        curBtn.textContent = hasCur ? '✓ 已收录' : '+ 当前';
        curBtn.title = hasCur ? '从当前歌单移除正在播放的曲目' : '将正在播放的曲目加入当前歌单';
        curBtn.addEventListener('click', () => {
          if (this.lastCurrentTrack) {
            this.handlers.onToggleTrackInPlaylist(curPl.id, this.lastCurrentTrack);
          }
        });
        this.plActionsEl.appendChild(curBtn);
      }

      const sp = document.createElement('span');
      sp.className = 'rp-spacer';
      this.plActionsEl.appendChild(sp);

      const editBtn = document.createElement('button');
      editBtn.type = 'button';
      editBtn.className = 'rp-btn rp-pl-icon-act';
      editBtn.innerHTML = ICON_EDIT;
      editBtn.title = '编辑歌单名称与配色';
      editBtn.addEventListener('click', () => {
        this.editorMode = curPl.id;
        this.editorColor =
          PLAYLIST_COLORS.find((c) => c.id === curPl.color)?.id || 'accent';
        this.plEditorInput.value = curPl.name;
        this.renderEditorColors();
        this.plEditorEl.style.display = 'flex';
        this.plEditorInput.focus();
        this.handlers.onLayoutChanged?.();
      });

      const expBtn = document.createElement('button');
      expBtn.type = 'button';
      expBtn.className = 'rp-btn rp-pl-icon-act';
      expBtn.innerHTML = ICON_DOWNLOAD;
      expBtn.title = '导出单歌单 JSON';
      expBtn.addEventListener('click', () => this.handlers.onExportPlaylist(curPl));

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'rp-btn rp-pl-icon-act';
      delBtn.innerHTML = ICON_TRASH;
      delBtn.title = '删除该歌单';
      delBtn.addEventListener('click', () => this.handlers.onDeletePlaylist(curPl));

      this.plActionsEl.append(editBtn, expBtn, delBtn);
    }
  }

  private renderCurrentList(): void {
    const favCount = this.lastFavorites.length;
    const histCount = this.lastHistory.length;
    const favLabel = this.favTabBtn.querySelector('span');
    const recLabel = this.recentTabBtn.querySelector('span');
    if (favLabel) favLabel.textContent = `收藏 (${favCount})`;
    if (recLabel) recLabel.textContent = `最近 (${histCount})`;

    this.favTabBtn.classList.toggle('rp-active', this.activeTab === 'fav');
    this.recentTabBtn.classList.toggle('rp-active', this.activeTab === 'recent');
    this.importBtn.style.display = this.activeTab === 'fav' ? '' : 'none';

    this.renderPlaylistStrip();

    const curPl = this.getActiveCustomPlaylist();
    const baseList = this.getActiveBaseList();
    const hasItems = baseList.length > 0;
    this.clearBtn.style.display = '';
    this.clearBtn.title =
      this.activeTab === 'recent'
        ? '清空最近播放历史'
        : curPl
          ? `清空歌单「${curPl.name}」`
          : '清空全部收藏';
    this.clearBtn.disabled = !hasItems;
    this.searchWrapEl.style.display = hasItems ? 'flex' : 'none';

    const q = this.searchQuery.trim();
    this.searchClearBtn.classList.toggle('rp-show', !!q);
    this.matchStatEl.classList.toggle('rp-show', !!q);

    this.listEl.textContent = '';
    if (!hasItems) {
      this.lastFiltered = [];
      const s = document.createElement('div');
      s.className = 'rp-status';
      s.textContent =
        this.activeTab === 'recent'
          ? '还没有播放记录：播放任意曲目后会出现在这里'
          : curPl
            ? '歌单为空：在默认收藏 / 最近点「加入歌单」，或右键播放坞爱心添加'
            : '还没有收藏：点播放坞或队列行的爱心收藏';
      this.listEl.appendChild(s);
      return;
    }

    const results = searchTracks(baseList, q);
    this.lastFiltered = results.map((r) => r.track);
    this.matchStatEl.textContent = q ? `${results.length}/${baseList.length}` : '';

    if (!results.length) {
      const s = document.createElement('div');
      s.className = 'rp-status';
      s.textContent = '没有匹配的曲目，可尝试拼音或首字母筛选';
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
      if (it.singleEpisode || (this.activeTab === 'recent' && it.page && it.page > 1)) {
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

      if (this.activeTab === 'recent') {
        const queued = st === 'queued' || st === 'playing' || st === 'loading';
        const addBtn = document.createElement('button');
        addBtn.className = 'rp-itembtn rp-addbtn' + (queued ? ' rp-added' : '');
        addBtn.innerHTML = ICON_PLUS;
        addBtn.title = queued ? '已在队列中' : '加入播放队列';
        addBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          this.handlers.onAddToQueue(it);
        });

        const addPlBtn = document.createElement('button');
        addPlBtn.className = 'rp-itembtn rp-pl-trigger';
        addPlBtn.innerHTML = ICON_LIST_PLUS;
        addPlBtn.title = '加入歌单…';
        addPlBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          this.handlers.onOpenPlaylistPicker(it, addPlBtn);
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

        row.append(addBtn, addPlBtn, favBtn, delBtn);
      } else if (curPl) {
        const del = document.createElement('button');
        del.className = 'rp-itembtn';
        del.innerHTML = ICON_X;
        del.title = `从「${curPl.name}」移除（不影响默认收藏）`;
        del.addEventListener('click', (e) => {
          e.stopPropagation();
          this.handlers.onRemoveFromPlaylist(curPl.id, it);
        });
        row.appendChild(del);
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
        row.append(addPlBtn, del);
      }

      row.addEventListener('click', () => this.handlers.onPlay(it));
      frag.appendChild(row);
    }
    this.listEl.appendChild(frag);
  }
}
