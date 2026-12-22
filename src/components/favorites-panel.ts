import type { RowState, Track } from '../types/models';
import { resolveTrackSource } from '../utils/format';
import { ICON_BOOKMARK, ICON_X } from '../utils/icons';

export interface FavoritesPanelHandlers {
  onClose: () => void;
  onPlay: (item: Track) => void;
  onRemove: (item: Track) => void;
  getRowState: (videoId: string) => RowState;
}

export class FavoritesPanel {
  el: HTMLElement;
  private titleEl: HTMLElement;
  private listEl: HTMLElement;
  private handlers: FavoritesPanelHandlers;

  constructor(handlers: FavoritesPanelHandlers) {
    this.handlers = handlers;
    this.el = document.createElement('div');
    this.el.className = 'rp-card';
    this.el.innerHTML = `
      <div class="rp-phead">
        <span class="rp-ptitle rp-ftitle">${ICON_BOOKMARK}收藏 (0)</span>
        <button class="rp-btn rp-fclose" title="关闭">${ICON_X}</button>
      </div>
      <div class="rp-list rp-list-tall rp-flist"></div>
    `;
    this.titleEl = this.el.querySelector('.rp-ftitle')!;
    this.listEl = this.el.querySelector('.rp-flist')!;
    this.el.querySelector('.rp-fclose')!.addEventListener('click', () => this.handlers.onClose());
  }

  render(favorites: Track[]): void {
    this.titleEl.innerHTML = `${ICON_BOOKMARK}收藏 (${favorites.length})`;
    this.listEl.textContent = '';

    if (!favorites.length) {
      const s = document.createElement('div');
      s.className = 'rp-status';
      s.textContent = '还没有收藏：点播放坞或队列行的爱心收藏';
      this.listEl.appendChild(s);
      return;
    }

    favorites.forEach((it, idx) => {
      const st = this.handlers.getRowState(it.videoId);
      const row = document.createElement('div');
      row.className = 'rp-item' + (st === 'playing' || st === 'loading' ? ' rp-rowplaying' : '');
      row.dataset.videoId = it.videoId;
      row.title = it.title || it.videoId;

      const main = document.createElement('div');
      main.className = 'rp-itemmain';
      const t = document.createElement('div');
      t.className = 'rp-itemtitle';
      t.textContent = `${idx + 1}. ${it.title || it.videoId}`;
      const sub = document.createElement('div');
      sub.className = 'rp-itemsub';
      const label =
        st === 'loading'
          ? '加载中…'
          : st === 'playing'
            ? '正在播放'
            : st === 'queued'
              ? '已在队列'
              : it.channel || '';
      const parts = [];
      if (resolveTrackSource(it) === 'youtube') {
        parts.push('YouTube');
      }
      if (label) parts.push(label);
      if (st && it.channel) parts.push(it.channel);
      if (it.duration) parts.push(it.duration);
      sub.textContent = parts.filter(Boolean).join(' · ');

      main.appendChild(t);
      if (sub.textContent) main.appendChild(sub);

      const del = document.createElement('button');
      del.className = 'rp-itembtn';
      del.innerHTML = ICON_X;
      del.title = '取消收藏';
      del.addEventListener('click', (e) => {
        e.stopPropagation();
        this.handlers.onRemove(it);
      });

      row.appendChild(main);
      row.appendChild(del);
      row.addEventListener('click', () => this.handlers.onPlay(it));
      this.listEl.appendChild(row);
    });
  }
}
