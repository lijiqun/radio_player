import type { Playlist, PlaylistColor, RowState, Track } from '../types/models';
import { resolveTrackSource, sourceDisplayName, trackIdentityKey } from '../utils/format';
import {
  ICON_ARROW_LEFT,
  ICON_EDIT,
  ICON_MORE,
  ICON_PLAY,
  ICON_PLAYLISTS,
  ICON_PLUS,
  ICON_X,
} from '../utils/icons';
import { PLAYLIST_COLORS, playlistColorCss } from '../utils/playlist-podcast';
import { appendTrackHighlightedText, searchTracks } from '../utils/track-search';

export interface PlaylistsPanelHandlers {
  onClose: () => void;
  onPlay: (item: Track) => void;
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
  getRowState: (item: Track) => RowState;
  onLayoutChanged?: () => void;
}

export class PlaylistsPanel {
  el: HTMLElement;
  private backBtn: HTMLButtonElement;
  private titleEl: HTMLElement;
  private newBtn: HTMLButtonElement;
  private playAllBtn: HTMLButtonElement;
  private moreBtn: HTMLButtonElement;
  private menuEl: HTMLElement;
  private editorEl: HTMLElement;
  private editorInput: HTMLInputElement;
  private editorColorsEl: HTMLElement;
  private searchWrapEl: HTMLElement;
  private searchInputEl: HTMLInputElement;
  private searchClearBtn: HTMLButtonElement;
  private matchStatEl: HTMLElement;
  private listEl: HTMLElement;
  private handlers: PlaylistsPanelHandlers;

  private activePlaylistId: string | null = null;
  private editorMode: null | 'create' | string = null;
  private editorColor: PlaylistColor = 'emerald';
  private menuOpen = false;
  private searchQuery = '';
  private lastPlaylists: Playlist[] = [];
  private lastCurrentTrack: Track | null = null;
  private lastFiltered: Track[] = [];
  private lockedMinHeight = 0;

  constructor(handlers: PlaylistsPanelHandlers) {
    this.handlers = handlers;
    this.el = document.createElement('div');
    this.el.className = 'rp-card rp-fav-card rp-pl-card';
    this.el.innerHTML = `
      <div class="rp-phead">
        <button class="rp-btn rp-pl-back" type="button" title="返回歌单列表" style="display:none">${ICON_ARROW_LEFT}</button>
        <span class="rp-ptitle rp-pl-title"></span>
        <button class="rp-btn rp-pl-newbtn" type="button" title="新建歌单">${ICON_PLUS}</button>
        <button class="rp-btn rp-pl-playall" type="button" title="整单播放" style="display:none">${ICON_PLAY}</button>
        <button class="rp-btn rp-pl-more" type="button" title="更多操作" aria-haspopup="menu" aria-expanded="false">${ICON_MORE}</button>
        <button class="rp-btn rp-pl-close" type="button" title="关闭">${ICON_X}</button>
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

    this.backBtn = this.el.querySelector('.rp-pl-back')!;
    this.titleEl = this.el.querySelector('.rp-pl-title')!;
    this.newBtn = this.el.querySelector('.rp-pl-newbtn')!;
    this.playAllBtn = this.el.querySelector('.rp-pl-playall')!;
    this.moreBtn = this.el.querySelector('.rp-pl-more')!;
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
    this.backBtn.addEventListener('click', () => {
      this.activePlaylistId = null;
      this.closeMenu();
      this.editorMode = null;
      this.resetFilter();
      this.renderCurrent();
      this.listEl.scrollTop = 0;
      this.handlers.onLayoutChanged?.();
    });

    this.newBtn.addEventListener('click', () => {
      this.closeMenu();
      this.openCreateEditor();
    });

    this.playAllBtn.addEventListener('click', () => {
      const pl = this.getActivePlaylist();
      if (!pl || !pl.items.length) return;
      this.closeMenu();
      this.handlers.onPlayPlaylist(pl.items, pl.name);
    });

    this.moreBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (this.menuOpen) this.closeMenu();
      else this.openMenu();
    });

    this.el.querySelector('.rp-pl-close')!.addEventListener('click', () => {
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
      this.renderCurrent();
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
        this.renderCurrent();
        this.handlers.onLayoutChanged?.();
      }
    });

    this.searchInputEl.addEventListener('input', () => {
      const pl = this.getActivePlaylist();
      const nextQ = this.searchInputEl.value;
      const wasFiltering = !!this.searchQuery.trim();
      const nowFiltering = !!nextQ.trim();
      if (pl && !wasFiltering && nowFiltering && pl.items.length >= 6) {
        const curH = Math.round(this.listEl.getBoundingClientRect().height);
        if (curH > 0) {
          this.lockedMinHeight = Math.min(curH, 330);
          this.listEl.style.minHeight = `${this.lockedMinHeight}px`;
        }
      } else if (!nowFiltering) {
        this.unlockListMinHeight();
      }
      this.searchQuery = nextQ;
      this.renderCurrent();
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
          this.renderCurrent();
          this.listEl.scrollTop = 0;
          this.handlers.onLayoutChanged?.();
        } else {
          this.searchInputEl.blur();
        }
      }
    });

    this.searchClearBtn.addEventListener('click', () => {
      this.resetFilter();
      this.renderCurrent();
      this.listEl.scrollTop = 0;
      this.handlers.onLayoutChanged?.();
      this.searchInputEl.focus();
    });
  }

  private getActivePlaylist(): Playlist | null {
    if (!this.activePlaylistId) return null;
    return this.lastPlaylists.find((p) => p.id === this.activePlaylistId) || null;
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
    this.renderCurrent();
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

  private unlockListMinHeight(): void {
    this.lockedMinHeight = 0;
    this.listEl.style.minHeight = '';
  }

  private resetFilter(): void {
    this.searchQuery = '';
    this.searchInputEl.value = '';
    this.unlockListMinHeight();
    this.searchClearBtn.classList.remove('rp-show');
    this.matchStatEl.classList.remove('rp-show');
    this.matchStatEl.textContent = '';
  }

  resetTransient(): void {
    this.closeMenu();
    this.editorMode = null;
    this.resetFilter();
  }

  selectPlaylist(playlistId: string): void {
    this.activePlaylistId = playlistId;
    this.resetTransient();
    this.renderCurrent();
    this.listEl.scrollTop = 0;
    this.handlers.onLayoutChanged?.();
  }

  render(playlists: Playlist[], currentTrack: Track | null = null): void {
    this.lastPlaylists = playlists;
    this.lastCurrentTrack = currentTrack;
    if (this.activePlaylistId && !this.lastPlaylists.some((p) => p.id === this.activePlaylistId)) {
      this.activePlaylistId = null;
    }
    this.renderCurrent();
  }

  private renderCurrent(): void {
    const pl = this.getActivePlaylist();
    this.editorEl.style.display = this.editorMode ? 'flex' : 'none';
    if (this.editorMode) this.renderEditorColors();

    this.listEl.textContent = '';

    if (!pl) {
      // Level 1: 歌单列表
      this.backBtn.style.display = 'none';
      this.newBtn.style.display = '';
      this.playAllBtn.style.display = 'none';
      this.searchWrapEl.style.display = 'none';
      this.titleEl.innerHTML = `${ICON_PLAYLISTS}<span>歌单</span><span class="rp-pl-cnt">(${this.lastPlaylists.length})</span>`;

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

    // Level 2: 歌单详情
    this.backBtn.style.display = '';
    this.newBtn.style.display = 'none';
    this.playAllBtn.style.display = pl.items.length > 0 ? '' : 'none';
    this.playAllBtn.title = `播放「${pl.name}」`;

    this.titleEl.textContent = '';
    const dot = document.createElement('span');
    dot.className = 'rp-pl-dot';
    dot.style.background = playlistColorCss(pl.color);
    const nameEl = document.createElement('span');
    nameEl.className = 'rp-pl-name';
    nameEl.textContent = pl.name;
    this.titleEl.append(dot, nameEl);

    const q = this.searchQuery.trim();
    this.searchWrapEl.style.display = pl.items.length >= 6 || q.length > 0 ? 'flex' : 'none';
    this.searchClearBtn.classList.toggle('rp-show', !!q);
    this.matchStatEl.classList.toggle('rp-show', !!q);

    if (!pl.items.length) {
      this.lastFiltered = [];
      const s = document.createElement('div');
      s.className = 'rp-status';
      s.textContent = '歌单为空 · 点播放坞「加入歌单」或右上角 ⋯ 收录当前';
      this.listEl.appendChild(s);
      return;
    }

    const results = searchTracks(pl.items, q);
    this.lastFiltered = results.map((r) => r.track);
    this.matchStatEl.textContent = q ? `${results.length}/${pl.items.length}` : '';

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
      if (it.singleEpisode) parts.push(`P${Math.max(1, it.page || 1)}`);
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
      const del = document.createElement('button');
      del.type = 'button';
      del.className = 'rp-itembtn';
      del.innerHTML = ICON_X;
      del.title = `从「${pl.name}」移除`;
      del.addEventListener('click', (e) => {
        e.stopPropagation();
        this.handlers.onRemoveFromPlaylist(pl.id, it);
      });
      acts.appendChild(del);

      row.appendChild(acts);
      row.addEventListener('click', () => this.handlers.onPlay(it));
      frag.appendChild(row);
    }
    this.listEl.appendChild(frag);
  }
}
