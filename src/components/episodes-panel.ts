import { emit } from '@tauri-apps/api/event';
import type { EpisodePlayMode, PlaybackSnapshot } from '../types/models';
import { fmtTime } from '../utils/format';
import { ICON_NEXT, ICON_REPEAT_ONE, ICON_SEQ, ICON_SHUFFLE, ICON_X } from '../utils/icons';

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
}

export class EpisodesPanel {
  el: HTMLElement;
  private titleEl: HTMLElement;
  private modeBtn: HTMLButtonElement;
  private nextBtn: HTMLButtonElement;
  private listEl: HTMLElement;
  private lastEpisodesSig = '';
  private handlers: EpisodesPanelHandlers;

  constructor(handlers: EpisodesPanelHandlers) {
    this.handlers = handlers;
    this.el = document.createElement('div');
    this.el.className = 'rp-card';
    this.el.innerHTML = `
      <div class="rp-phead">
        <span class="rp-ptitle rp-etitle">分P选集 (0/0)</span>
        <button class="rp-btn rp-emode" type="button" title="选集播放模式"></button>
        <button class="rp-btn rp-enext" type="button" title="选集下一集 (Ctrl+Alt+N)">${ICON_NEXT}</button>
        <button class="rp-btn rp-eclose" type="button" title="关闭">${ICON_X}</button>
      </div>
      <div class="rp-list rp-list-tall rp-ep-list"></div>
    `;

    this.titleEl = this.el.querySelector('.rp-etitle')!;
    this.modeBtn = this.el.querySelector('.rp-emode')!;
    this.nextBtn = this.el.querySelector('.rp-enext')!;
    this.listEl = this.el.querySelector('.rp-ep-list')!;

    this.modeBtn.addEventListener('click', () => this.handlers.onCycleMode());
    this.nextBtn.addEventListener('click', () => this.handlers.onNextEpisode());
    this.el.querySelector('.rp-eclose')!.addEventListener('click', () => this.handlers.onClose());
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

  render(snap: PlaybackSnapshot, mode: EpisodePlayMode, scrollToCurrent = false): void {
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
    if (mode === 'shuffle') {
      this.nextBtn.title = '随机下一集 (Ctrl+Alt+N)';
    } else if (isLast) {
      this.nextBtn.title = '已是最后一集，点击回到 P1 (Ctrl+Alt+N)';
    } else {
      this.nextBtn.title = '选集下一集 (Ctrl+Alt+N)';
    }

    const sig = `${snap.item?.videoId || ''}|${eps.length}|${eps[0]?.videoId || ''}|${eps[0]?.page || 1}|${eps[eps.length - 1]?.videoId || ''}`;
    if (sig !== this.lastEpisodesSig) {
      this.lastEpisodesSig = sig;
      this.listEl.textContent = '';
      eps.forEach((ep) => {
        const row = document.createElement('div');
        row.className = 'rp-eprow';
        row.dataset.vid = ep.videoId;
        row.dataset.page = String(ep.page);
        const idxEl = document.createElement('span');
        idxEl.className = 'rp-epidx';
        idxEl.textContent = `P${ep.index}`;
        const tx = document.createElement('span');
        tx.className = 'rp-eptitle';
        tx.textContent = ep.title;
        tx.title = `P${ep.index} · ${ep.title}`;
        const durEl = document.createElement('span');
        durEl.className = 'rp-epdur';
        durEl.textContent = ep.duration > 0 ? fmtTime(ep.duration) : '';
        row.appendChild(idxEl);
        row.appendChild(tx);
        row.appendChild(durEl);
        row.addEventListener('click', () => {
          void emit('player:select-episode', { videoId: ep.videoId, page: ep.page });
        });
        this.listEl.appendChild(row);
      });
    }

    const rows = this.listEl.querySelectorAll('.rp-eprow');
    let activeRow: Element | null = null;
    rows.forEach((r, i) => {
      const isCur = i === activeIdx;
      r.classList.toggle('rp-ep-cur', isCur);
      if (isCur) activeRow = r;
    });

    if (scrollToCurrent && activeRow) {
      window.requestAnimationFrame(() => {
        const rowEl = activeRow as HTMLElement;
        const listRect = this.listEl.getBoundingClientRect();
        const rowRect = rowEl.getBoundingClientRect();
        const delta = rowRect.top - listRect.top - (listRect.height - rowRect.height) / 2;
        this.listEl.scrollTop = Math.max(0, this.listEl.scrollTop + delta);
      });
    }
  }
}
