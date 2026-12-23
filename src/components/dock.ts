import { openUrl } from '@tauri-apps/plugin-opener';
import { emit } from '@tauri-apps/api/event';
import type { PlaybackSnapshot, Track } from '../types/models';
import { fmtTime, getThemeMeta, resolveTrackSource, trackExternalUrl } from '../utils/format';
import {
  ICON_BOOKMARK,
  ICON_CHEVRON,
  ICON_FLAG,
  ICON_FWD,
  ICON_HEART,
  ICON_LIST,
  ICON_MIN,
  ICON_MUTE,
  ICON_NEXT,
  ICON_PALETTE,
  ICON_PAUSE,
  ICON_PLAY,
  ICON_REW,
  ICON_SEARCH,
  ICON_SHUFFLE,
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
  onToggleEpisodeShuffle: () => void;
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
  private epNowEl: HTMLElement;
  private epNowBadgeEl: HTMLElement;
  private epNowTitleEl: HTMLElement;
  private chaptersEl: HTMLElement;
  private episodesEl: HTMLElement;
  private epHeadTitleEl: HTMLElement;
  private epHeadCountEl: HTMLElement;
  private epListEl: HTMLElement;
  private epShuffleBtn: HTMLButtonElement;
  private epNextBtn: HTMLButtonElement;
  private epToggleBtn: HTMLButtonElement;
  private epToggleTxEl: HTMLElement;
  private episodeShuffle = false;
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
  private lastChaptersSig = '';
  private lastEpisodesSig = '';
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
          <button class="rp-btn rp-act-search" title="搜索">${ICON_SEARCH}</button>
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
          <div class="rp-empty-sub">搜关键词，或粘贴 B站 / YouTube 链接开听</div>
        </div>
      </div>
      <div class="rp-dock-body">
        <div class="rp-ep-now" title="点击展开/收起选集列表">
          <span class="rp-ep-now-badge">P1</span>
          <span class="rp-ep-now-title"></span>
        </div>
        <div class="rp-seekrow">
          <span class="rp-time rp-cur">0:00</span>
          <input class="rp-seek" type="range" min="0" max="100" value="0" step="1" />
          <span class="rp-time rp-time-r rp-dur">0:00</span>
        </div>
        <div class="rp-chapters"></div>
        <div class="rp-episodes">
          <div class="rp-ep-head">
            <span class="rp-ep-head-title">分P选集</span>
            <span class="rp-ep-head-count"></span>
          </div>
          <div class="rp-ep-list"></div>
        </div>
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
        <div class="rp-ep-actions">
          <button class="rp-ep-shuffle" type="button" title="选集随机播放：关（点击开启）" aria-pressed="false">${ICON_SHUFFLE}</button>
          <button class="rp-ep-next" type="button" title="选集下一集 (Ctrl+Alt+N)">
            <span>下一集</span>
            ${ICON_NEXT}
          </button>
          <button class="rp-ep-toggle" type="button" title="展开/收起选集列表">
            <span class="rp-ep-toggle-tx">选集</span>
            <span class="rp-ep-chev">${ICON_CHEVRON}</span>
          </button>
        </div>
      </div>
    `;

    this.dotEl = this.el.querySelector('.rp-dot')!;
    this.titleEl = this.el.querySelector('.rp-title')!;
    this.authorEl = this.el.querySelector('.rp-author')!;
    this.emptyHeroEl = this.el.querySelector('.rp-empty-hero')!;
    this.epNowEl = this.el.querySelector('.rp-ep-now')!;
    this.epNowBadgeEl = this.el.querySelector('.rp-ep-now-badge')!;
    this.epNowTitleEl = this.el.querySelector('.rp-ep-now-title')!;
    this.seekEl = this.el.querySelector('.rp-seek')!;
    this.curEl = this.el.querySelector('.rp-cur')!;
    this.durEl = this.el.querySelector('.rp-dur')!;
    this.chaptersEl = this.el.querySelector('.rp-chapters')!;
    this.episodesEl = this.el.querySelector('.rp-episodes')!;
    this.epHeadTitleEl = this.el.querySelector('.rp-ep-head-title')!;
    this.epHeadCountEl = this.el.querySelector('.rp-ep-head-count')!;
    this.epListEl = this.el.querySelector('.rp-ep-list')!;
    this.epShuffleBtn = this.el.querySelector('.rp-ep-shuffle')!;
    this.epNextBtn = this.el.querySelector('.rp-ep-next')!;
    this.epToggleBtn = this.el.querySelector('.rp-ep-toggle')!;
    this.epToggleTxEl = this.el.querySelector('.rp-ep-toggle-tx')!;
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
      if (item?.videoId) {
        void openUrl(
          trackExternalUrl(
            item,
            this.currentSnap?.activeEpisodeVideoId,
            this.currentSnap?.activeEpisodePage
          )
        );
      }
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
      if (open) {
        this.episodesEl.classList.remove('rp-show');
        this.epToggleBtn.classList.remove('rp-active');
      }
      this.chaptersEl.classList.toggle('rp-show', open);
      this.chBtn.classList.toggle('rp-active', open);
      if (open) this.renderChapters(true);
      this.handlers.onLayoutChanged();
    });

    const toggleEpisodes = () => {
      if ((this.currentSnap?.episodes?.length || 0) < 2) return;
      const open = !this.episodesEl.classList.contains('rp-show');
      if (open) {
        this.chaptersEl.classList.remove('rp-show');
        this.chBtn.classList.remove('rp-active');
      }
      this.episodesEl.classList.toggle('rp-show', open);
      this.epToggleBtn.classList.toggle('rp-active', open);
      if (open) {
        this.renderEpisodes(true);
      }
      this.handlers.onLayoutChanged();
    };
    this.epShuffleBtn.addEventListener('click', () => this.handlers.onToggleEpisodeShuffle());
    this.epNextBtn.addEventListener('click', () => {
      if ((this.currentSnap?.episodes?.length || 0) < 2) return;
      void emit('player:media-command', 'next_episode');
    });
    this.epToggleBtn.addEventListener('click', toggleEpisodes);
    this.epNowEl.addEventListener('click', toggleEpisodes);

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

  private renderChapters(forceRebuild = false): void {
    const chapters = this.currentSnap?.chapters || [];
    const cur = this.currentSnap?.currentTime || 0;
    const sig = chapters.map((c) => `${c.t}:${c.title}`).join('|');
    if (forceRebuild || sig !== this.lastChaptersSig) {
      this.lastChaptersSig = sig;
      this.chaptersEl.textContent = '';
      chapters.forEach((c) => {
        const row = document.createElement('div');
        row.className = 'rp-chrow';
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
    let activeIdx = -1;
    chapters.forEach((c, i) => {
      if (cur >= c.t) activeIdx = i;
    });
    const rows = this.chaptersEl.querySelectorAll('.rp-chrow');
    rows.forEach((r, i) => r.classList.toggle('rp-ch-cur', i === activeIdx));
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

  private renderEpisodes(scrollToCurrent = false): void {
    const snap = this.currentSnap;
    const eps = snap?.episodes || [];
    if (!snap || eps.length < 2) return;

    this.epHeadTitleEl.textContent = snap.collectionTitle || (snap.collectionKind === 'season' ? '视频合集' : '分P选集');
    this.epHeadTitleEl.title = this.epHeadTitleEl.textContent;
    this.epHeadCountEl.textContent = this.episodeShuffle ? `随机 · 共 ${eps.length} 集` : `共 ${eps.length} 集`;

    const sig = `${snap.item?.videoId || ''}|${eps.length}|${eps[0]?.videoId || ''}|${eps[0]?.page || 1}|${eps[eps.length - 1]?.videoId || ''}`;
    if (sig !== this.lastEpisodesSig) {
      this.lastEpisodesSig = sig;
      this.epListEl.textContent = '';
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
        this.epListEl.appendChild(row);
      });
    }

    const activeIdx = this.findActiveEpisodeIdx(snap);
    const rows = this.epListEl.querySelectorAll('.rp-eprow');
    let activeRow: Element | null = null;
    rows.forEach((r, i) => {
      const isCur = i === activeIdx;
      r.classList.toggle('rp-ep-cur', isCur);
      if (isCur) activeRow = r;
    });
    if (scrollToCurrent && activeRow) {
      window.requestAnimationFrame(() => {
        const rowEl = activeRow as HTMLElement;
        const listRect = this.epListEl.getBoundingClientRect();
        const rowRect = rowEl.getBoundingClientRect();
        const delta = rowRect.top - listRect.top - (listRect.height - rowRect.height) / 2;
        this.epListEl.scrollTop = Math.max(0, this.epListEl.scrollTop + delta);
      });
    }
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

  private syncEpActionTooltips(): void {
    this.epShuffleBtn.classList.toggle('rp-active', this.episodeShuffle);
    this.epShuffleBtn.setAttribute('aria-pressed', this.episodeShuffle ? 'true' : 'false');
    this.epShuffleBtn.title = this.episodeShuffle
      ? '选集随机播放：开（点击关闭）'
      : '选集随机播放：关（点击开启）';

    const snap = this.currentSnap;
    const eps = snap?.episodes || [];
    if (snap && eps.length >= 2) {
      const epIdx = Math.max(0, this.findActiveEpisodeIdx(snap));
      const isLast = epIdx >= eps.length - 1;
      if (this.episodeShuffle) {
        this.epNextBtn.title = '随机切换下一集 (Ctrl+Alt+N)';
      } else if (isLast) {
        this.epNextBtn.title = '已是最后一集，点击回到 P1 (Ctrl+Alt+N)';
      } else {
        this.epNextBtn.title = '选集下一集 (Ctrl+Alt+N)';
      }
      this.epHeadCountEl.textContent = this.episodeShuffle ? `随机 · 共 ${eps.length} 集` : `共 ${eps.length} 集`;
    } else {
      this.epNextBtn.title = '选集下一集 (Ctrl+Alt+N)';
    }
  }

  syncEpisodeShuffle(enabled: boolean): void {
    this.episodeShuffle = !!enabled;
    this.syncEpActionTooltips();
  }

  collapseChapters(): void {
    this.chaptersEl.classList.remove('rp-show');
    this.chBtn.classList.remove('rp-active');
    this.episodesEl.classList.remove('rp-show');
    this.epToggleBtn.classList.remove('rp-active');
  }

  render(snap: PlaybackSnapshot): void {
    const prevId = this.currentSnap?.item?.videoId;
    const prevHadChapters = (this.currentSnap?.chapters.length || 0) >= 2;
    const prevHadEpisodes = (this.currentSnap?.episodes?.length || 0) >= 2;
    const prevEpKey = `${this.currentSnap?.activeEpisodeVideoId || ''}#${this.currentSnap?.activeEpisodePage || 1}`;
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
      this.episodesEl.classList.remove('rp-show');
      this.epToggleBtn.classList.remove('rp-active');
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
      this.renderChapters(false);
    }

    // B站分P / 视频合集选集指示与折叠抽屉
    const eps = snap.episodes || [];
    const hasEpisodes = hasTrack && eps.length >= 2;
    this.epNowEl.classList.toggle('rp-show', hasEpisodes);
    this.epShuffleBtn.classList.toggle('rp-show', hasEpisodes);
    this.epNextBtn.classList.toggle('rp-show', hasEpisodes);
    this.epToggleBtn.classList.toggle('rp-show', hasEpisodes);
    const curEpKey = `${snap.activeEpisodeVideoId || ''}#${snap.activeEpisodePage || 1}`;
    if (hasEpisodes) {
      const epIdx = Math.max(0, this.findActiveEpisodeIdx(snap));
      const curEp = eps[epIdx];
      this.epNowBadgeEl.textContent = `P${curEp.index}`;
      this.epNowTitleEl.textContent = curEp.title;
      this.epNowEl.title = `当前播放：P${curEp.index} · ${curEp.title}（点击展开/收起选集）`;
      this.epToggleTxEl.textContent = `选集 ${epIdx + 1}/${eps.length}`;
      this.syncEpActionTooltips();
      if (this.episodesEl.classList.contains('rp-show')) {
        this.renderEpisodes(prevEpKey !== curEpKey);
      }
    } else {
      this.episodesEl.classList.remove('rp-show');
      this.epToggleBtn.classList.remove('rp-active');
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

    if (
      prevId !== snap.item?.videoId ||
      prevHadChapters !== hasChapters ||
      prevHadEpisodes !== hasEpisodes
    ) {
      this.handlers.onLayoutChanged();
    }
  }
}
