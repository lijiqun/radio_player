import type { PlaybackStatus, PlayMode, Track } from '../types/models';
import { resolveTrackSource } from '../utils/format';
import { ICON_LIST, ICON_HEART, ICON_REPEAT_ALL, ICON_REPEAT_ONE, ICON_SEQ, ICON_TRASH, ICON_X } from '../utils/icons';

const MODE_META: Record<PlayMode, { icon: string; label: string }> = {
  seq: { icon: ICON_SEQ, label: '顺序播放' },
  all: { icon: ICON_REPEAT_ALL, label: '列表循环' },
  one: { icon: ICON_REPEAT_ONE, label: '单曲循环' },
};

export interface QueuePanelHandlers {
  onClose: () => void;
  onPlayIndex: (index: number) => void;
  onRemoveIndex: (index: number) => void;
  onToggleFav: (item: Track) => void;
  onClearAll: () => void;
  onCycleMode: () => void;
}

export class QueuePanel {
  el: HTMLElement;
  private titleEl: HTMLElement;
  private modeBtn: HTMLButtonElement;
  private listEl: HTMLElement;
  private handlers: QueuePanelHandlers;

  constructor(handlers: QueuePanelHandlers) {
    this.handlers = handlers;
    this.el = document.createElement('div');
    this.el.className = 'rp-card';
    this.el.innerHTML = `
      <div class="rp-phead">
        <span class="rp-ptitle rp-qtitle">${ICON_LIST}队列 (0)</span>
        <button class="rp-btn rp-qmode" title="播放模式"></button>
        <button class="rp-btn rp-qclear" title="清空队列">${ICON_TRASH}</button>
        <button class="rp-btn rp-qclose" title="关闭">${ICON_X}</button>
      </div>
      <div class="rp-list rp-list-tall rp-qlist"></div>
    `;
    this.titleEl = this.el.querySelector('.rp-qtitle')!;
    this.modeBtn = this.el.querySelector('.rp-qmode')!;
    this.listEl = this.el.querySelector('.rp-qlist')!;

    this.modeBtn.addEventListener('click', () => this.handlers.onCycleMode());
    this.el.querySelector('.rp-qclear')!.addEventListener('click', () => this.handlers.onClearAll());
    this.el.querySelector('.rp-qclose')!.addEventListener('click', () => this.handlers.onClose());
  }

  render(
    queue: Track[],
    qIndex: number,
    favorites: Track[],
    playMode: PlayMode,
    status: PlaybackStatus = 'idle'
  ): void {
    const meta = MODE_META[playMode] || MODE_META.seq;
    this.modeBtn.innerHTML = meta.icon;
    this.modeBtn.title = `播放模式：${meta.label}（点击切换）`;
    this.titleEl.innerHTML = `${ICON_LIST}队列 (${queue.length})`;
    this.listEl.textContent = '';

    if (!queue.length) {
      const s = document.createElement('div');
      s.className = 'rp-status';
      s.textContent = '队列是空的：点搜索结果的 ＋ 加入';
      this.listEl.appendChild(s);
      return;
    }

    const favIds = new Set(favorites.map((f) => f.videoId));
    queue.forEach((it, i) => {
      const row = document.createElement('div');
      row.className = 'rp-item' + (i === qIndex ? ' rp-current' : '');
      row.title = it.title || it.videoId;

      const main = document.createElement('div');
      main.className = 'rp-itemmain';
      const t = document.createElement('div');
      t.className = 'rp-itemtitle';
      t.textContent = `${i + 1}. ${it.title || it.videoId}`;
      const sub = document.createElement('div');
      sub.className = 'rp-itemsub';
      const parts = [];
      if (resolveTrackSource(it) === 'youtube') {
        parts.push('YouTube');
      }
      if (i === qIndex) {
        parts.push(status === 'loading' ? '加载中…' : status === 'paused' ? '已暂停' : '正在播放');
      } else if (it.channel) {
        parts.push(it.channel);
      }
      if (it.duration) parts.push(it.duration);
      sub.textContent = parts.join(' · ');
      main.appendChild(t);
      if (sub.textContent) main.appendChild(sub);

      const faved = favIds.has(it.videoId);
      const favBtn = document.createElement('button');
      favBtn.className = 'rp-itembtn' + (faved ? ' rp-faved' : '');
      favBtn.innerHTML = ICON_HEART;
      favBtn.title = faved ? '取消收藏' : '收藏';
      favBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.handlers.onToggleFav(it);
      });

      const delBtn = document.createElement('button');
      delBtn.className = 'rp-itembtn';
      delBtn.innerHTML = ICON_X;
      delBtn.title = '从队列移除';
      delBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.handlers.onRemoveIndex(i);
      });

      row.appendChild(main);
      row.appendChild(favBtn);
      row.appendChild(delBtn);
      row.addEventListener('click', () => this.handlers.onPlayIndex(i));
      this.listEl.appendChild(row);
    });
  }
}
