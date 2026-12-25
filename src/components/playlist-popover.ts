import type { Playlist, Track } from '../types/models';
import { trackIdentityKey } from '../utils/format';
import { ICON_X } from '../utils/icons';
import { playlistColorCss } from '../utils/playlist-podcast';

export interface PlaylistPopoverHandlers {
  getPlaylists: () => Playlist[];
  onToggleTrack: (playlistId: string, track: Track) => void;
  onCreateAndAdd: (name: string, track: Track) => void;
}

export class PlaylistPopover {
  private el: HTMLElement;
  private listEl: HTMLElement;
  private newInputEl: HTMLInputElement;
  private addBtn: HTMLButtonElement;
  private handlers: PlaylistPopoverHandlers;
  private activeTrack: Track | null = null;
  private isOpen = false;

  constructor(handlers: PlaylistPopoverHandlers) {
    this.handlers = handlers;
    this.el = document.createElement('div');
    this.el.className = 'rp-pl-popover';
    this.el.innerHTML = `
      <div class="rp-pl-pop-head">
        <span>加入歌单</span>
        <button class="rp-btn rp-pl-pop-close" type="button" title="关闭">${ICON_X}</button>
      </div>
      <div class="rp-pl-pop-list"></div>
      <div class="rp-pl-pop-new">
        <input class="rp-pl-pop-in" type="text" maxlength="20" placeholder="新建歌单并加入…" autocomplete="off" spellcheck="false" />
        <button class="rp-mini-btn rp-active rp-pl-pop-add" type="button">加入</button>
      </div>
    `;
    this.listEl = this.el.querySelector('.rp-pl-pop-list')!;
    this.newInputEl = this.el.querySelector('.rp-pl-pop-in')!;
    this.addBtn = this.el.querySelector('.rp-pl-pop-add')!;
    document.body.appendChild(this.el);

    this.el.querySelector('.rp-pl-pop-close')!.addEventListener('click', () => this.close());
    this.addBtn.addEventListener('click', () => this.submitCreateAndAdd());
    this.newInputEl.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        this.submitCreateAndAdd();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        this.close();
      }
    });

    document.addEventListener('click', (e) => {
      if (!this.isOpen) return;
      const target = e.target as HTMLElement | null;
      if (!target) return;
      if (this.el.contains(target)) return;
      if (target.closest('.rp-pl-trigger')) return;
      this.close();
    });

    document.addEventListener('keydown', (e) => {
      if (this.isOpen && e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        this.close();
      }
    });
  }

  private submitCreateAndAdd(): void {
    if (!this.activeTrack) return;
    const name = this.newInputEl.value.trim();
    if (!name) {
      this.newInputEl.focus();
      return;
    }
    this.newInputEl.value = '';
    this.handlers.onCreateAndAdd(name, this.activeTrack);
    this.renderList();
  }

  open(track: Track, anchorEl: HTMLElement): void {
    this.activeTrack = track;
    this.isOpen = true;
    this.renderList();
    this.el.classList.add('rp-show');

    const rect = anchorEl.getBoundingClientRect();
    const pw = 212;
    const ph = Math.min(230, this.el.offsetHeight || 180);
    const left = Math.min(window.innerWidth - pw - 8, Math.max(8, rect.right - pw));
    const top =
      rect.bottom + 6 + ph > window.innerHeight
        ? Math.max(8, rect.top - ph - 6)
        : rect.bottom + 6;
    this.el.style.left = `${Math.round(left)}px`;
    this.el.style.top = `${Math.round(top)}px`;
  }

  refresh(): void {
    if (this.isOpen && this.activeTrack) {
      this.renderList();
    }
  }

  close(): void {
    if (!this.isOpen) return;
    this.isOpen = false;
    this.activeTrack = null;
    this.newInputEl.value = '';
    this.el.classList.remove('rp-show');
  }

  private renderList(): void {
    this.listEl.textContent = '';
    const track = this.activeTrack;
    if (!track) return;
    const key = trackIdentityKey(track);
    const playlists = this.handlers.getPlaylists();

    if (!playlists.length) {
      const tip = document.createElement('div');
      tip.className = 'rp-pl-pop-empty';
      tip.textContent = '还没有自定义歌单，在下方输入名称直接新建';
      this.listEl.appendChild(tip);
      return;
    }

    const frag = document.createDocumentFragment();
    for (const pl of playlists) {
      const row = document.createElement('label');
      row.className = 'rp-pl-pop-item';

      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = pl.items.some((x) => trackIdentityKey(x) === key);
      cb.addEventListener('change', () => {
        this.handlers.onToggleTrack(pl.id, track);
        this.renderList();
      });

      const dot = document.createElement('span');
      dot.className = 'rp-pl-dot';
      dot.style.background = playlistColorCss(pl.color);

      const nm = document.createElement('span');
      nm.className = 'rp-pl-pop-name';
      nm.textContent = `${pl.name} (${pl.items.length})`;
      nm.title = pl.name;

      row.append(cb, dot, nm);
      frag.appendChild(row);
    }
    this.listEl.appendChild(frag);
  }
}
