import type { PlaybackStatus, PlayMode, Track } from '../types/models';
import { resolveTrackSource, sourceDisplayName, trackIdentityKey } from '../utils/format';
import {
  ICON_ARROW_DOWN,
  ICON_ARROW_UP,
  ICON_HEART,
  ICON_LIST,
  ICON_REPEAT_ALL,
  ICON_REPEAT_ONE,
  ICON_SEQ,
  ICON_TRASH,
  ICON_X,
} from '../utils/icons';
import { appendTrackHighlightedText, searchTracks } from '../utils/track-search';

const MODE_META: Record<PlayMode, { icon: string; label: string }> = {
  seq: { icon: ICON_SEQ, label: '顺序播放' },
  all: { icon: ICON_REPEAT_ALL, label: '列表循环' },
  one: { icon: ICON_REPEAT_ONE, label: '单曲循环' },
};

export interface QueuePanelHandlers {
  onClose: () => void;
  onPlayIndex: (index: number) => void;
  onRemoveIndex: (index: number) => void;
  onMoveIndex: (fromIdx: number, toIdx: number) => void;
  onToggleFav: (item: Track) => void;
  onClearAll: () => void;
  onCycleMode: () => void;
  onLayoutChanged?: () => void;
}

export class QueuePanel {
  el: HTMLElement;
  private titleEl: HTMLElement;
  private modeBtn: HTMLButtonElement;
  private clearBtn: HTMLButtonElement;
  private searchWrapEl: HTMLElement;
  private searchInputEl: HTMLInputElement;
  private searchClearBtn: HTMLButtonElement;
  private matchStatEl: HTMLElement;
  private listEl: HTMLElement;
  private handlers: QueuePanelHandlers;

  private searchQuery = '';
  private lastQueue: Track[] = [];
  private lastQIndex = -1;
  private lastFavorites: Track[] = [];
  private lastPlayMode: PlayMode = 'seq';
  private lastStatus: PlaybackStatus = 'idle';
  private lastFilteredOrigIndices: number[] = [];
  private dragFromIdx: number | null = null;
  private lockedMinHeight = 0;

  constructor(handlers: QueuePanelHandlers) {
    this.handlers = handlers;
    this.el = document.createElement('div');
    this.el.className = 'rp-card';
    this.el.innerHTML = `
      <div class="rp-phead">
        <span class="rp-ptitle rp-qtitle">${ICON_LIST}队列 (0)</span>
        <button class="rp-btn rp-qmode" type="button" title="播放模式"></button>
        <button class="rp-btn rp-qclear" type="button" title="清空队列">${ICON_TRASH}</button>
        <button class="rp-btn rp-qclose" type="button" title="关闭">${ICON_X}</button>
      </div>
      <div class="rp-list-searchwrap" style="display:none">
        <input class="rp-list-q" type="text" placeholder="筛选队列：歌名 / 作者 / 拼音 / 首字母" autocomplete="off" spellcheck="false" />
        <span class="rp-list-match-stat"></span>
        <button class="rp-btn rp-list-qclear" type="button" title="清空筛选">${ICON_X}</button>
      </div>
      <div class="rp-list rp-list-tall rp-qlist"></div>
    `;
    this.titleEl = this.el.querySelector('.rp-qtitle')!;
    this.modeBtn = this.el.querySelector('.rp-qmode')!;
    this.clearBtn = this.el.querySelector('.rp-qclear')!;
    this.searchWrapEl = this.el.querySelector('.rp-list-searchwrap')!;
    this.searchInputEl = this.el.querySelector('.rp-list-q')!;
    this.searchClearBtn = this.el.querySelector('.rp-list-qclear')!;
    this.matchStatEl = this.el.querySelector('.rp-list-match-stat')!;
    this.listEl = this.el.querySelector('.rp-qlist')!;

    this.bindEvents();
  }

  private bindEvents(): void {
    this.modeBtn.addEventListener('click', () => this.handlers.onCycleMode());
    this.clearBtn.addEventListener('click', () => this.handlers.onClearAll());
    this.el.querySelector('.rp-qclose')!.addEventListener('click', () => this.handlers.onClose());

    this.searchInputEl.addEventListener('input', () => {
      const nextQ = this.searchInputEl.value;
      const wasFiltering = !!this.searchQuery.trim();
      const nowFiltering = !!nextQ.trim();
      if (!wasFiltering && nowFiltering && this.lastQueue.length >= 6) {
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
        if (this.lastFilteredOrigIndices.length > 0) {
          this.handlers.onPlayIndex(this.lastFilteredOrigIndices[0]);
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

  render(
    queue: Track[],
    qIndex: number,
    favorites: Track[],
    playMode: PlayMode,
    status: PlaybackStatus = 'idle'
  ): void {
    this.lastQueue = queue;
    this.lastQIndex = qIndex;
    this.lastFavorites = favorites;
    this.lastPlayMode = playMode;
    this.lastStatus = status;
    this.renderCurrentList();
  }

  private renderCurrentList(): void {
    const queue = this.lastQueue;
    const qIndex = this.lastQIndex;
    const meta = MODE_META[this.lastPlayMode] || MODE_META.seq;
    this.modeBtn.innerHTML = meta.icon;
    this.modeBtn.title = `播放模式：${meta.label}（点击切换）`;
    this.titleEl.innerHTML = `${ICON_LIST}队列 (${queue.length})`;
    this.clearBtn.disabled = queue.length === 0;
    this.searchWrapEl.style.display = queue.length > 0 ? 'flex' : 'none';

    const q = this.searchQuery.trim();
    const isFiltered = !!q;
    this.searchClearBtn.classList.toggle('rp-show', isFiltered);
    this.matchStatEl.classList.toggle('rp-show', isFiltered);

    this.listEl.textContent = '';
    if (!queue.length) {
      this.lastFilteredOrigIndices = [];
      const s = document.createElement('div');
      s.className = 'rp-status';
      s.textContent = '队列是空的：点搜索结果的 ＋ 加入';
      this.listEl.appendChild(s);
      return;
    }

    const results = searchTracks(queue, q);
    this.lastFilteredOrigIndices = results.map((r) => r.origIdx);
    this.matchStatEl.textContent = isFiltered ? `${results.length}/${queue.length}` : '';

    if (!results.length) {
      const s = document.createElement('div');
      s.className = 'rp-status';
      s.textContent = '队列中没有匹配曲目，可尝试拼音或首字母';
      this.listEl.appendChild(s);
      return;
    }

    const favKeys = new Set(this.lastFavorites.map((f) => trackIdentityKey(f)));
    const frag = document.createDocumentFragment();
    for (const r of results) {
      const it = r.track;
      const origIdx = r.origIdx;
      const row = document.createElement('div');
      row.className = 'rp-item' + (origIdx === qIndex ? ' rp-current' : '');
      row.dataset.origIdx = String(origIdx);
      row.title = isFiltered
        ? it.title || it.videoId
        : `${it.title || it.videoId}（可拖动或点箭头调整顺序）`;

      if (!isFiltered && queue.length >= 2) {
        row.draggable = true;
        row.addEventListener('dragstart', (e) => {
          this.dragFromIdx = origIdx;
          row.classList.add('rp-dragging');
          if (e.dataTransfer) {
            e.dataTransfer.effectAllowed = 'move';
            e.dataTransfer.setData('text/plain', String(origIdx));
          }
        });
        row.addEventListener('dragend', () => {
          this.dragFromIdx = null;
          row.classList.remove('rp-dragging');
          this.listEl.querySelectorAll('.rp-drag-over').forEach((n) => n.classList.remove('rp-drag-over'));
        });
        row.addEventListener('dragover', (e) => {
          if (this.dragFromIdx === null || this.dragFromIdx === origIdx) return;
          e.preventDefault();
          if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
          row.classList.add('rp-drag-over');
        });
        row.addEventListener('dragleave', () => {
          row.classList.remove('rp-drag-over');
        });
        row.addEventListener('drop', (e) => {
          e.preventDefault();
          row.classList.remove('rp-drag-over');
          const from = this.dragFromIdx;
          this.dragFromIdx = null;
          if (from !== null && from !== origIdx) {
            this.handlers.onMoveIndex(from, origIdx);
          }
        });
      }

      const main = document.createElement('div');
      main.className = 'rp-itemmain';
      const t = document.createElement('div');
      t.className = 'rp-itemtitle';
      t.appendChild(document.createTextNode(`${origIdx + 1}. `));
      appendTrackHighlightedText(t, it.title || it.videoId, r.titleHitIndices);

      const sub = document.createElement('div');
      sub.className = 'rp-itemsub';
      const parts: string[] = [];
      const src = resolveTrackSource(it);
      if (src !== 'bilibili') {
        parts.push(sourceDisplayName(src));
      }
      if (it.singleEpisode) {
        parts.push(`P${Math.max(1, it.page || 1)}`);
      }
      if (origIdx === qIndex) {
        parts.push(
          this.lastStatus === 'loading'
            ? '加载中…'
            : this.lastStatus === 'paused'
              ? '已暂停'
              : '正在播放'
        );
      } else if (it.channel) {
        parts.push(it.channel);
      }
      if (it.duration) parts.push(it.duration);
      sub.textContent = parts.join(' · ');
      main.appendChild(t);
      if (sub.textContent) main.appendChild(sub);
      row.appendChild(main);

      if (!isFiltered && queue.length >= 2) {
        const upBtn = document.createElement('button');
        upBtn.className = 'rp-itembtn rp-move-btn';
        upBtn.innerHTML = ICON_ARROW_UP;
        upBtn.title = '上移';
        upBtn.disabled = origIdx === 0;
        upBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          if (origIdx > 0) this.handlers.onMoveIndex(origIdx, origIdx - 1);
        });

        const downBtn = document.createElement('button');
        downBtn.className = 'rp-itembtn rp-move-btn';
        downBtn.innerHTML = ICON_ARROW_DOWN;
        downBtn.title = '下移';
        downBtn.disabled = origIdx === queue.length - 1;
        downBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          if (origIdx < queue.length - 1) this.handlers.onMoveIndex(origIdx, origIdx + 1);
        });
        row.appendChild(upBtn);
        row.appendChild(downBtn);
      }

      const faved = favKeys.has(trackIdentityKey(it));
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
        this.handlers.onRemoveIndex(origIdx);
      });

      row.appendChild(favBtn);
      row.appendChild(delBtn);
      row.addEventListener('click', () => this.handlers.onPlayIndex(origIdx));
      frag.appendChild(row);
    }
    this.listEl.appendChild(frag);
  }
}
