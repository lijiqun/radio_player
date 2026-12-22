import { openUrl } from '@tauri-apps/plugin-opener';
import { emit } from '@tauri-apps/api/event';
import type { PlaybackSnapshot, Track } from '../types/models';
import { fmtTime, getThemeMeta, resolveTrackSource, trackExternalUrl } from '../utils/format';
import {
  ICON_BOOKMARK,
  ICON_FLAG,
  ICON_FWD,
  ICON_HEART,
  ICON_LIST,
  ICON_MIN,
  ICON_MUTE,
  ICON_PALETTE,
  ICON_PAUSE,
  ICON_PLAY,
  ICON_REW,
  ICON_SEARCH,
  ICON_SPIN,
  ICON_VOL,
  ICON_X,
} from '../utils/icons';

const EMPTY_SHIBA_VINYL = `
<svg class="rp-empty-art" viewBox="0 0 64 64" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
  <ellipse cx="32" cy="44" rx="26" ry="12" fill="#181b22" stroke="#353b48" stroke-width="1.5"/>
  <ellipse cx="32" cy="44" rx="18" ry="8" fill="none" stroke="#2c3240" stroke-width="1"/>
  <ellipse cx="32" cy="44" rx="7" ry="3.2" fill="var(--pet-accent)"/>
  <g transform="translate(8,8)">
    <ellipse cx="22" cy="30" rx="14" ry="8" fill="#E39B4D" stroke="#402619" stroke-width="1.8"/>
    <ellipse cx="28" cy="21" rx="11" ry="9" fill="#E39B4D" stroke="#402619" stroke-width="1.8"/>
    <path d="M19 15 L16 6 L24 12 Z" fill="#E39B4D" stroke="#402619" stroke-width="1.6" stroke-linejoin="round"/>
    <path d="M33 13 L39 6 L37 16 Z" fill="#E39B4D" stroke="#402619" stroke-width="1.6" stroke-linejoin="round"/>
    <path d="M18 23 Q23 20 28 22 Q33 20 38 23 Q37 29 28 29.5 Q19 29 18 23 Z" fill="#FFF3DF"/>
    <path d="M22 22 Q24 24 26 22" fill="none" stroke="#402619" stroke-width="1.5" stroke-linecap="round"/>
    <path d="M30 22 Q32 24 34 22" fill="none" stroke="#402619" stroke-width="1.5" stroke-linecap="round"/>
    <path d="M19 26 Q28 31 36 27" fill="none" stroke="var(--pet-accent)" stroke-width="2.2" stroke-linecap="round"/>
  </g>
</svg>`;

export interface DockHandlers {
  onToggleSearch: () => void;
  onToggleFavorites: () => void;
  onToggleQueue: () => void;
  onToggleSkin: () => void;
  onMinimize: () => void;
  onClose: () => void;
  onShowArtist: (item: Track) => void;
  onToggleFavCurrent: () => void;
  onLayoutChanged: () => void;
}

export class PlayerDock {
  el: HTMLElement;
  private dotEl: HTMLElement;
  private titleEl: HTMLElement;
  private authorEl: HTMLElement;
  private emptyHeroEl: HTMLElement;
  private seekEl: HTMLInputElement;
  private curEl: HTMLElement;
  private durEl: HTMLElement;
  private chaptersEl: HTMLElement;
  private chBtn: HTMLButtonElement;
  private playBtn: HTMLButtonElement;
  private favBtn: HTMLButtonElement;
  private muteBtn: HTMLButtonElement;
  private volEl: HTMLInputElement;
  private volValEl: HTMLElement;
  private themeBtn: HTMLButtonElement;
  private enginePillEl: HTMLElement;
  private engineTextEl: HTMLElement;

  private searchBtn: HTMLButtonElement;
  private favOpenBtn: HTMLButtonElement;
  private queueOpenBtn: HTMLButtonElement;

  private currentSnap: PlaybackSnapshot | null = null;
  private dragging = false;
  private volValTimer: number | null = null;
  private handlers: DockHandlers;

  constructor(handlers: DockHandlers) {
    this.handlers = handlers;
    this.el = document.createElement('div');
    this.el.className = 'rp-card rp-dock';
    this.el.innerHTML = `
      <div class="rp-dock-head">
        <span class="rp-dot"></span>
        <div class="rp-titlebox">
          <div class="rp-title rp-empty">未选择曲目</div>
          <div class="rp-author rp-empty">从搜索选一首开始播放</div>
        </div>
        <div class="rp-dock-actions">
          <button class="rp-btn rp-act-search" title="搜索 (Alt+M)">${ICON_SEARCH}</button>
          <button class="rp-btn rp-act-fav" title="收藏列表">${ICON_BOOKMARK}</button>
          <button class="rp-btn rp-act-queue" title="播放队列">${ICON_LIST}</button>
          <button class="rp-btn rp-act-min" title="最小化回桌宠">${ICON_MIN}</button>
          <button class="rp-btn rp-act-close" title="停止并关闭">${ICON_X}</button>
        </div>
      </div>
      <div class="rp-empty-hero">
        ${EMPTY_SHIBA_VINYL}
        <div class="rp-empty-copy">
          <div class="rp-empty-title">柴音音待命中</div>
          <div class="rp-empty-sub">搜关键词，或粘贴 YouTube / B站链接开听</div>
        </div>
      </div>
      <div class="rp-dock-body">
        <div class="rp-seekrow">
          <span class="rp-time rp-cur">0:00</span>
          <input class="rp-seek" type="range" min="0" max="100" value="0" step="1" />
          <span class="rp-time rp-time-r rp-dur">0:00</span>
        </div>
        <div class="rp-chapters"></div>
        <div class="rp-ctrlrow">
          <button class="rp-btn rp-rew" title="快退 5 秒">${ICON_REW}</button>
          <button class="rp-btn rp-play" title="播放/暂停">${ICON_PLAY}</button>
          <button class="rp-btn rp-fwd" title="快进 5 秒">${ICON_FWD}</button>
          <button class="rp-btn rp-favbtn" title="收藏当前曲目">${ICON_HEART}</button>
          <button class="rp-btn rp-chbtn" title="章节列表">${ICON_FLAG}</button>
          <button class="rp-btn rp-mute" title="音量 / 静音">${ICON_VOL}</button>
          <input class="rp-vol" type="range" min="0" max="100" value="100" step="1" title="音量" />
          <span class="rp-volval"></span>
          <span class="rp-spacer"></span>
          <button class="rp-btn rp-themebtn" title="外观皮肤">${ICON_PALETTE}</button>
        </div>
      </div>
      <div class="rp-dock-foot">
        <span class="rp-engine-pill"><i></i><span class="rp-engine-tx">待命</span></span>
      </div>
    `;

    this.dotEl = this.el.querySelector('.rp-dot')!;
    this.titleEl = this.el.querySelector('.rp-title')!;
    this.authorEl = this.el.querySelector('.rp-author')!;
    this.emptyHeroEl = this.el.querySelector('.rp-empty-hero')!;
    this.seekEl = this.el.querySelector('.rp-seek')!;
    this.curEl = this.el.querySelector('.rp-cur')!;
    this.durEl = this.el.querySelector('.rp-dur')!;
    this.chaptersEl = this.el.querySelector('.rp-chapters')!;
    this.chBtn = this.el.querySelector('.rp-chbtn')!;
    this.playBtn = this.el.querySelector('.rp-play')!;
    this.favBtn = this.el.querySelector('.rp-favbtn')!;
    this.muteBtn = this.el.querySelector('.rp-mute')!;
    this.volEl = this.el.querySelector('.rp-vol')!;
    this.volValEl = this.el.querySelector('.rp-volval')!;
    this.themeBtn = this.el.querySelector('.rp-themebtn')!;
    this.enginePillEl = this.el.querySelector('.rp-engine-pill')!;
    this.engineTextEl = this.el.querySelector('.rp-engine-tx')!;

    this.searchBtn = this.el.querySelector('.rp-act-search')!;
    this.favOpenBtn = this.el.querySelector('.rp-act-fav')!;
    this.queueOpenBtn = this.el.querySelector('.rp-act-queue')!;

    this.bindEvents();
  }

  private bindEvents(): void {
    this.searchBtn.addEventListener('click', () => this.handlers.onToggleSearch());
    this.favOpenBtn.addEventListener('click', () => this.handlers.onToggleFavorites());
    this.queueOpenBtn.addEventListener('click', () => this.handlers.onToggleQueue());
    this.el.querySelector('.rp-act-min')!.addEventListener('click', () => this.handlers.onMinimize());
    this.el.querySelector('.rp-act-close')!.addEventListener('click', () => this.handlers.onClose());
    this.themeBtn.addEventListener('click', () => this.handlers.onToggleSkin());

    this.titleEl.addEventListener('click', () => {
      const item = this.currentSnap?.item;
      if (item?.videoId) void openUrl(trackExternalUrl(item));
    });
    this.authorEl.addEventListener('click', () => {
      const item = this.currentSnap?.item;
      if (item && item.channel) this.handlers.onShowArtist(item);
    });

    this.playBtn.addEventListener('click', () => {
      void emit('player:media-command', 'toggle');
    });
    this.el.querySelector('.rp-rew')!.addEventListener('click', () => {
      void emit('player:seek-by', { delta: -5 });
    });
    this.el.querySelector('.rp-fwd')!.addEventListener('click', () => {
      void emit('player:seek-by', { delta: 5 });
    });
    this.favBtn.addEventListener('click', () => this.handlers.onToggleFavCurrent());

    this.chBtn.addEventListener('click', () => {
      const open = !this.chaptersEl.classList.contains('rp-show');
      this.chaptersEl.classList.toggle('rp-show', open);
      this.chBtn.classList.toggle('rp-active', open);
      if (open) this.renderChapters();
      this.handlers.onLayoutChanged();
    });

    this.seekEl.addEventListener('input', () => {
      this.dragging = true;
      const val = Number(this.seekEl.value) || 0;
      this.curEl.textContent = fmtTime(val);
      this.syncSeekFill();
    });
    this.seekEl.addEventListener('change', () => {
      this.dragging = false;
      void emit('player:seek-to', { seconds: Number(this.seekEl.value) || 0 });
    });

    this.muteBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (!this.volEl.classList.contains('rp-show')) {
        this.volEl.classList.add('rp-show');
        this.showVolHint(`${this.volEl.value}%`);
        return;
      }
      const nextMuted = !(this.currentSnap?.muted ?? false);
      void emit('player:set-muted', { muted: nextMuted });
      this.showVolHint(nextMuted ? '静音' : `${this.volEl.value}%`);
    });

    this.volEl.addEventListener('input', () => {
      const v = Number(this.volEl.value) || 0;
      void emit('player:set-volume', { volume: v });
      this.showVolHint(`${v}%`);
    });

    document.addEventListener('click', (e) => {
      if (!this.volEl.classList.contains('rp-show')) return;
      const target = e.target as Node;
      if (this.volEl.contains(target) || this.muteBtn.contains(target)) return;
      this.volEl.classList.remove('rp-show');
      this.volValEl.classList.remove('rp-show');
    });
  }

  private showVolHint(text: string): void {
    this.volValEl.textContent = text;
    this.volValEl.classList.add('rp-show');
    if (this.volValTimer !== null) window.clearTimeout(this.volValTimer);
    this.volValTimer = window.setTimeout(() => {
      this.volValEl.classList.remove('rp-show');
    }, 2000);
  }

  private syncSeekFill(): void {
    const max = Number(this.seekEl.max) || 0;
    const val = Number(this.seekEl.value) || 0;
    const pct = max > 0 ? Math.min(100, Math.max(0, (val / max) * 100)) : 0;
    this.seekEl.style.setProperty('--ytj-pct', `${pct.toFixed(1)}%`);
  }

  private renderChapters(): void {
    const chapters = this.currentSnap?.chapters || [];
    const cur = this.currentSnap?.currentTime || 0;
    this.chaptersEl.textContent = '';
    let activeIdx = -1;
    chapters.forEach((c, i) => {
      if (cur >= c.t) activeIdx = i;
    });
    chapters.forEach((c, i) => {
      const row = document.createElement('div');
      row.className = 'rp-chrow' + (i === activeIdx ? ' rp-ch-cur' : '');
      const ts = document.createElement('span');
      ts.className = 'rp-chtime';
      ts.textContent = fmtTime(c.t);
      const tx = document.createElement('span');
      tx.className = 'rp-chtitle';
      tx.textContent = c.title;
      tx.title = c.title;
      row.appendChild(ts);
      row.appendChild(tx);
      row.addEventListener('click', () => {
        void emit('player:seek-to', { seconds: c.t });
      });
      this.chaptersEl.appendChild(row);
    });
  }

  syncActivePopup(active: 'none' | 'search' | 'favorites' | 'queue' | 'skin'): void {
    this.searchBtn.classList.toggle('rp-active', active === 'search');
    this.favOpenBtn.classList.toggle('rp-active', active === 'favorites');
    this.queueOpenBtn.classList.toggle('rp-active', active === 'queue');
    this.themeBtn.classList.toggle('rp-active', active === 'skin');
  }

  syncThemeTitle(themeId: string): void {
    const meta = getThemeMeta(themeId);
    this.themeBtn.title = `外观皮肤（当前：${meta.name}）`;
  }

  syncFavState(isFav: boolean): void {
    this.favBtn.classList.toggle('rp-faved', isFav);
    this.favBtn.title = isFav ? '取消收藏' : '收藏当前曲目';
  }

  collapseChapters(): void {
    this.chaptersEl.classList.remove('rp-show');
    this.chBtn.classList.remove('rp-active');
  }

  render(snap: PlaybackSnapshot): void {
    const prevId = this.currentSnap?.item?.videoId;
    const prevHadChapters = (this.currentSnap?.chapters.length || 0) >= 2;
    this.currentSnap = snap;

    const hasTrack = !!snap.item;
    this.emptyHeroEl.style.display = hasTrack ? 'none' : 'flex';
    this.titleEl.classList.toggle('rp-empty', !hasTrack);
    this.authorEl.classList.toggle('rp-empty', !hasTrack);

    if (hasTrack && snap.item) {
      this.titleEl.textContent = snap.item.title || snap.item.videoId;
      this.titleEl.title = `${snap.item.title || snap.item.videoId}（点击打开原视频）`;
      this.authorEl.textContent = snap.item.channel || '';
      this.authorEl.title = snap.item.channel ? `查看「${snap.item.channel}」更多作品` : '';
    } else {
      this.titleEl.textContent = '未选择曲目';
      this.titleEl.title = '';
      this.authorEl.textContent = '从搜索选一首开始播放';
      this.authorEl.title = '';
      this.chaptersEl.classList.remove('rp-show');
    }

    this.dotEl.classList.toggle('rp-on', snap.status === 'playing');
    this.dotEl.classList.toggle('rp-loading', hasTrack && snap.status === 'loading');
    if (snap.status === 'loading') {
      this.playBtn.innerHTML = ICON_SPIN;
    } else if (snap.status === 'playing') {
      this.playBtn.innerHTML = ICON_PAUSE;
    } else {
      this.playBtn.innerHTML = ICON_PLAY;
    }

    const dur = Math.max(0, Math.floor(snap.duration || 0));
    const cur = Math.max(0, Math.floor(snap.currentTime || 0));
    this.seekEl.max = String(dur > 0 ? dur : 100);
    if (!this.dragging) {
      this.seekEl.value = String(dur > 0 ? Math.min(cur, dur) : 0);
      this.curEl.textContent = fmtTime(cur);
      this.syncSeekFill();
    }
    this.durEl.textContent = fmtTime(dur);

    this.volEl.value = String(snap.volume);
    this.muteBtn.innerHTML = snap.muted || snap.volume === 0 ? ICON_MUTE : ICON_VOL;

    // 章节小旗按钮：有 >=2 个章节才显示
    const hasChapters = snap.chapters.length >= 2;
    this.chBtn.classList.toggle('rp-show', hasChapters);
    if (!hasChapters) {
      this.chaptersEl.classList.remove('rp-show');
      this.chBtn.classList.remove('rp-active');
    } else if (this.chaptersEl.classList.contains('rp-show')) {
      this.renderChapters();
    }

    // 真实状态微标（含音源来源，无虚标）
    const srcLabel = snap.item ? (resolveTrackSource(snap.item) === 'bilibili' ? 'B站' : 'YouTube') : '';
    this.enginePillEl.classList.toggle('rp-iframe', hasTrack && snap.status === 'loading');
    this.enginePillEl.classList.toggle('rp-playing', hasTrack && snap.status === 'playing');
    if (!hasTrack) {
      this.engineTextEl.textContent = '待命';
    } else if (snap.status === 'loading') {
      this.engineTextEl.textContent = `${srcLabel} · 加载中…`;
    } else if (snap.status === 'playing') {
      this.engineTextEl.textContent = `${srcLabel} · 播放中`;
    } else {
      this.engineTextEl.textContent = `${srcLabel} · 已暂停`;
    }

    if (prevId !== snap.item?.videoId || prevHadChapters !== hasChapters) {
      this.handlers.onLayoutChanged();
    }
  }
}
