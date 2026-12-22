import stateEdgeImg from '../assets/pet/state-edge.webp';
import trayIcon01Img from '../assets/tray-icons/icon-01.png';
import trayIcon04Img from '../assets/tray-icons/icon-04.png';
import trayIcon10Img from '../assets/tray-icons/icon-10.png';

import idleMainImg from '../assets/pet-rig/idle-main.webp';
import idleTailImg from '../assets/pet-rig/idle-tail.webp';
import idleZzzImg from '../assets/pet-rig/idle-zzz.webp';

import pausedMainImg from '../assets/pet-rig/paused-main.webp';
import pausedTailImg from '../assets/pet-rig/paused-tail.webp';
import pausedBubbleImg from '../assets/pet-rig/paused-bubble.webp';

import loadingMainImg from '../assets/pet-rig/loading-main.webp';
import loadingTailImg from '../assets/pet-rig/loading-tail.webp';
import loadingSpinnerImg from '../assets/pet-rig/loading-spinner.webp';

import skinDarkHead from '../assets/pet-rig/skin-dark-head.webp';
import skinDarkBody from '../assets/pet-rig/skin-dark-body.webp';
import skinDarkTail from '../assets/pet-rig/skin-dark-tail.webp';
import skinDarkNotes from '../assets/pet-rig/skin-dark-notes.webp';

import skinObsidianHead from '../assets/pet-rig/skin-obsidian-glass-head.webp';
import skinObsidianBody from '../assets/pet-rig/skin-obsidian-glass-body.webp';
import skinObsidianTail from '../assets/pet-rig/skin-obsidian-glass-tail.webp';
import skinObsidianNotes from '../assets/pet-rig/skin-obsidian-glass-notes.webp';

import skinTeenageHead from '../assets/pet-rig/skin-teenage-deck-head.webp';
import skinTeenageBody from '../assets/pet-rig/skin-teenage-deck-body.webp';
import skinTeenageTail from '../assets/pet-rig/skin-teenage-deck-tail.webp';
import skinTeenageNotes from '../assets/pet-rig/skin-teenage-deck-notes.webp';

import skinVinylHead from '../assets/pet-rig/skin-vinyl-hi-fi-head.webp';
import skinVinylBody from '../assets/pet-rig/skin-vinyl-hi-fi-body.webp';
import skinVinylTail from '../assets/pet-rig/skin-vinyl-hi-fi-tail.webp';
import skinVinylNotes from '../assets/pet-rig/skin-vinyl-hi-fi-notes.webp';

import skinMatchaHead from '../assets/pet-rig/skin-matcha-paper-head.webp';
import skinMatchaBody from '../assets/pet-rig/skin-matcha-paper-body.webp';
import skinMatchaTail from '../assets/pet-rig/skin-matcha-paper-tail.webp';
import skinMatchaNotes from '../assets/pet-rig/skin-matcha-paper-notes.webp';

import skinCyberHead from '../assets/pet-rig/skin-cyber-cassette-head.webp';
import skinCyberBody from '../assets/pet-rig/skin-cyber-cassette-body.webp';
import skinCyberTail from '../assets/pet-rig/skin-cyber-cassette-tail.webp';
import skinCyberNotes from '../assets/pet-rig/skin-cyber-cassette-notes.webp';

import skinCrimsonHead from '../assets/pet-rig/skin-crimson-nocturne-head.webp';
import skinCrimsonBody from '../assets/pet-rig/skin-crimson-nocturne-body.webp';
import skinCrimsonTail from '../assets/pet-rig/skin-crimson-nocturne-tail.webp';
import skinCrimsonNotes from '../assets/pet-rig/skin-crimson-nocturne-notes.webp';

import skinPorcelainHead from '../assets/pet-rig/skin-porcelain-mist-head.webp';
import skinPorcelainBody from '../assets/pet-rig/skin-porcelain-mist-body.webp';
import skinPorcelainTail from '../assets/pet-rig/skin-porcelain-mist-tail.webp';
import skinPorcelainNotes from '../assets/pet-rig/skin-porcelain-mist-notes.webp';

import skinInkHead from '../assets/pet-rig/skin-ink-stone-head.webp';
import skinInkBody from '../assets/pet-rig/skin-ink-stone-body.webp';
import skinInkTail from '../assets/pet-rig/skin-ink-stone-tail.webp';
import skinInkNotes from '../assets/pet-rig/skin-ink-stone-notes.webp';

import skinEbonyHead from '../assets/pet-rig/skin-ebony-gold-head.webp';
import skinEbonyBody from '../assets/pet-rig/skin-ebony-gold-body.webp';
import skinEbonyTail from '../assets/pet-rig/skin-ebony-gold-tail.webp';
import skinEbonyNotes from '../assets/pet-rig/skin-ebony-gold-notes.webp';

export type PetVisualState = 'idle' | 'playing' | 'paused' | 'loading' | 'edge-peek';
export type PetStyleMode = 'mini' | 'full';
export type PetTrayIconId = '10' | '01' | '04';

const TRAY_ICON_MAP: Record<PetTrayIconId, string> = {
  '10': trayIcon10Img,
  '01': trayIcon01Img,
  '04': trayIcon04Img,
};

const MINI_JB_RADIUS = 16.5;
const MINI_JB_CIRCUMFERENCE = +(2 * Math.PI * MINI_JB_RADIUS).toFixed(2);

interface SkinRig {
  head: string;
  body: string;
  tail: string;
  notes: string;
}

const SKIN_RIG_MAP: Record<string, SkinRig> = {
  dark: { head: skinDarkHead, body: skinDarkBody, tail: skinDarkTail, notes: skinDarkNotes },
  'obsidian-glass': { head: skinObsidianHead, body: skinObsidianBody, tail: skinObsidianTail, notes: skinObsidianNotes },
  'teenage-deck': { head: skinTeenageHead, body: skinTeenageBody, tail: skinTeenageTail, notes: skinTeenageNotes },
  'vinyl-hi-fi': { head: skinVinylHead, body: skinVinylBody, tail: skinVinylTail, notes: skinVinylNotes },
  'matcha-paper': { head: skinMatchaHead, body: skinMatchaBody, tail: skinMatchaTail, notes: skinMatchaNotes },
  'cyber-cassette': { head: skinCyberHead, body: skinCyberBody, tail: skinCyberTail, notes: skinCyberNotes },
  'crimson-nocturne': { head: skinCrimsonHead, body: skinCrimsonBody, tail: skinCrimsonTail, notes: skinCrimsonNotes },
  'porcelain-mist': { head: skinPorcelainHead, body: skinPorcelainBody, tail: skinPorcelainTail, notes: skinPorcelainNotes },
  'ink-stone': { head: skinInkHead, body: skinInkBody, tail: skinInkTail, notes: skinInkNotes },
  'ebony-gold': { head: skinEbonyHead, body: skinEbonyBody, tail: skinEbonyTail, notes: skinEbonyNotes },
};

const RING_CX = 60;
const RING_CY = 60;
const RING_RADIUS = 54;
const RING_CIRCUMFERENCE = +(2 * Math.PI * RING_RADIUS).toFixed(2);

function resolveSkinRig(themeId: string): SkinRig {
  return SKIN_RIG_MAP[themeId] || SKIN_RIG_MAP.dark;
}

/**
 * 官方切图“部位级独立分层骨骼动画”桌宠组件：
 * - 听歌态：头/身/尾/原画音符 4 层独立运动（稳坐躯干 + 绕尾根摇尾 + 随鼓点点头 + 浮升音符）
 * - 待机态：趴睡轻呼吸 + 尾尖慵懒轻晃 + 原画云朵 Zzz 呼吸浮动
 * - 暂停态：稳坐 + 悠闲摇尾 + 精准原画色自然眨眼 + 原画白气泡 ▶ 轻浮
 * - 加载态：双爪扶耳稳坐 + 轻摇尾 + 自然眨眼 + 原画加载圈围绕精确圆心 360° 丝滑旋转
 * - 贴边态：稳稳扒住右缘 + 自然眨眼 + 悬停轻探 4px + 右缘实时发光竖向进度条
 */
export function buildChibaPetMarkup(): string {
  return `
    <div class="chiba-stage" data-state="idle" data-pet-style="mini" data-dragging="0">
      <div class="chiba-rig-wrap">
        <!-- 默认精简形态：初始化/待机显示小宠物图标，播放/暂停/加载切换为音频点唱机悬浮球 -->
        <div class="rig-mini" aria-hidden="true">
          <div class="mini-idle-view">
            <div class="mini-backdrop"></div>
            <img class="mini-icon-img" src="${trayIcon10Img}" alt="柴音音" draggable="false" />
          </div>
          <div class="mini-jukebox-ball">
            <svg class="mini-jb-svg" viewBox="0 0 36 36" width="34" height="34" xmlns="http://www.w3.org/2000/svg">
              <circle class="mini-jb-ringbg" cx="18" cy="18" r="${MINI_JB_RADIUS}" fill="none" stroke-width="2.5" />
              <circle
                id="mini-ring-fg"
                class="mini-jb-prog"
                cx="18" cy="18" r="${MINI_JB_RADIUS}"
                fill="none" stroke-width="2.5" stroke-linecap="round"
                stroke-dasharray="${MINI_JB_CIRCUMFERENCE}"
                stroke-dashoffset="${MINI_JB_CIRCUMFERENCE}"
                transform="rotate(-90 18 18)"
              />
              <g class="mini-jb-eq" fill="currentColor">
                <rect x="12.5" y="13" width="3" height="10" rx="1.5" />
                <rect x="16.5" y="13" width="3" height="10" rx="1.5" />
                <rect x="20.5" y="13" width="3" height="10" rx="1.5" />
              </g>
              <path class="mini-jb-pause" d="M14 12.5l10 5.5-10 5.5z" fill="currentColor" />
              <g class="mini-jb-spin">
                <circle cx="18" cy="18" r="5.5" fill="none" stroke="currentColor" stroke-width="2.2" opacity="0.25" />
                <path d="M23.5 18a5.5 5.5 0 0 0-5.5-5.5" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" />
              </g>
            </svg>
          </div>
        </div>

        <!-- 精简形态贴边态：待机显示小宠物图标，播放态显示点唱机竖向进度条 -->
        <div class="rig-mini-edge" aria-hidden="true">
          <div class="mini-edge-idle">
            <div class="mini-edge-backdrop"></div>
            <img class="mini-edge-img" src="${trayIcon10Img}" alt="柴音音" draggable="false" />
          </div>
          <div class="mini-edge-jukebox">
            <div id="mini-edge-prog-bar" class="mini-edge-prog-fill"></div>
          </div>
        </div>

        <!-- 大柴犬分层骨骼宿主：仅在 full 形态按需挂载，mini 形态零 DOM/位图解码开销 -->
        <div class="full-rig-host"></div>
      </div>
      <div id="pet-poke-fx" class="pet-poke-fx" aria-hidden="true"></div>
    </div>
  `;
}

function buildFullRigMarkup(): string {
  return `
        <div class="chiba-backdrop" aria-hidden="true"></div>
        <!-- 1. 待机打盹态（3 层） -->
        <div class="rig-state rig-idle">
          <img class="rig-layer idle-main" src="${idleMainImg}" alt="柴音音打盹" draggable="false" />
          <img class="rig-layer idle-tail" src="${idleTailImg}" alt="" draggable="false" />
          <img class="rig-layer idle-zzz" src="${idleZzzImg}" alt="" draggable="false" />
        </div>

        <!-- 2. 沉浸听歌态（外圈进度弧 + 4 层独立骨骼） -->
        <div class="rig-state rig-playing">
          <svg class="chiba-ring-svg" viewBox="0 0 120 120" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
            <circle class="pet-ring-bg" cx="${RING_CX}" cy="${RING_CY}" r="${RING_RADIUS}" fill="none" stroke-width="3.0" />
            <circle
              id="pet-ring-fg"
              class="pet-ring-fg"
              cx="${RING_CX}" cy="${RING_CY}" r="${RING_RADIUS}"
              fill="none" stroke-width="3.8" stroke-linecap="round"
              stroke-dasharray="${RING_CIRCUMFERENCE}"
              stroke-dashoffset="${RING_CIRCUMFERENCE}"
              transform="rotate(-90 ${RING_CX} ${RING_CY})"
            />
            <circle id="pet-ring-dot" class="pet-ring-dot" cx="${RING_CX}" cy="${RING_CY - RING_RADIUS}" r="4.2" fill="var(--pet-accent)" stroke="#FFFFFF" stroke-width="1.6" />
          </svg>
          <div class="play-rig">
            <img class="rig-layer play-tail" src="${skinDarkTail}" alt="" draggable="false" />
            <img class="rig-layer play-body" src="${skinDarkBody}" alt="" draggable="false" />
            <img class="rig-layer play-head" src="${skinDarkHead}" alt="柴音音听歌" draggable="false" />
            <img class="rig-layer play-notes" src="${skinDarkNotes}" alt="" draggable="false" />
          </div>
        </div>

        <!-- 3. 暂停休息态（3 层 + 精准原画色自然眨眼） -->
        <div class="rig-state rig-paused">
          <img class="rig-layer paused-tail" src="${pausedTailImg}" alt="" draggable="false" />
          <img class="rig-layer paused-main" src="${pausedMainImg}" alt="柴音音暂停" draggable="false" />
          <svg class="rig-layer chiba-blink blink-paused" viewBox="0 0 256 256" aria-hidden="true">
            <defs>
              <linearGradient id="fur-pl" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stop-color="#EAAA65"/>
                <stop offset="100%" stop-color="#EDB274"/>
              </linearGradient>
              <linearGradient id="fur-pr" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stop-color="#E9AA60"/>
                <stop offset="100%" stop-color="#E3B271"/>
              </linearGradient>
            </defs>
            <g transform="rotate(-14 62.5 97.9)">
              <ellipse cx="62.5" cy="97.9" rx="10.2" ry="9.4" fill="url(#fur-pl)"/>
              <path d="M54.5 98.4 Q62.5 102.6 70.5 98.4" fill="none" stroke="#4D2B19" stroke-width="2.8" stroke-linecap="round"/>
            </g>
            <g transform="rotate(-14 113.1 85.2)">
              <ellipse cx="113.1" cy="85.2" rx="10.2" ry="9.4" fill="url(#fur-pr)"/>
              <path d="M105.1 85.7 Q113.1 89.9 121.1 85.7" fill="none" stroke="#4D2B19" stroke-width="2.8" stroke-linecap="round"/>
            </g>
          </svg>
          <img class="rig-layer paused-bubble" src="${pausedBubbleImg}" alt="" draggable="false" />
        </div>

        <!-- 4. 加载缓冲态（3 层 + 自然眨眼 + 原画加载圈 360° 旋转） -->
        <div class="rig-state rig-loading">
          <img class="rig-layer loading-tail" src="${loadingTailImg}" alt="" draggable="false" />
          <img class="rig-layer loading-main" src="${loadingMainImg}" alt="柴音音加载中" draggable="false" />
          <svg class="rig-layer chiba-blink blink-loading" viewBox="0 0 256 256" aria-hidden="true">
            <defs>
              <linearGradient id="fur-ll" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stop-color="#EEAC69"/>
                <stop offset="100%" stop-color="#FFE3C3"/>
              </linearGradient>
              <linearGradient id="fur-lr" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stop-color="#ECAF68"/>
                <stop offset="100%" stop-color="#FFDFB9"/>
              </linearGradient>
            </defs>
            <ellipse cx="100.4" cy="117.3" rx="10" ry="9.5" fill="url(#fur-ll)"/>
            <path d="M92.6 117.8 Q100.4 121.8 108.2 117.8" fill="none" stroke="#4D2B19" stroke-width="2.8" stroke-linecap="round"/>
            <ellipse cx="142.2" cy="117.9" rx="10" ry="9.5" fill="url(#fur-lr)"/>
            <path d="M134.4 118.4 Q142.2 122.4 150 118.4" fill="none" stroke="#4D2B19" stroke-width="2.8" stroke-linecap="round"/>
          </svg>
          <img class="rig-layer loading-spinner" src="${loadingSpinnerImg}" alt="" draggable="false" />
        </div>

        <!-- 5. 右缘贴边探头态（稳稳扒边 + 自然眨眼 + 竖向进度条） -->
        <div class="rig-state rig-edge">
          <div class="edge-backdrop" aria-hidden="true"></div>
          <div class="edge-inner">
            <img class="rig-layer edge-img" src="${stateEdgeImg}" alt="柴音音贴边" draggable="false" />
            <svg class="rig-layer chiba-blink blink-edge" viewBox="0 0 160 256" aria-hidden="true">
              <defs>
                <linearGradient id="fur-el" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stop-color="#EBAB68"/>
                  <stop offset="100%" stop-color="#EEC28D"/>
                </linearGradient>
                <linearGradient id="fur-er" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stop-color="#EDA75B"/>
                  <stop offset="100%" stop-color="#D7A163"/>
                </linearGradient>
              </defs>
              <g transform="rotate(-22 52.2 93.5)">
                <ellipse cx="52.2" cy="93.5" rx="9.4" ry="9.2" fill="url(#fur-el)"/>
                <path d="M44.8 93.8 Q52.2 97.6 59.6 93.8" fill="none" stroke="#4D2B19" stroke-width="2.7" stroke-linecap="round"/>
              </g>
              <g transform="rotate(-22 97.4 73.4)">
                <ellipse cx="97.4" cy="73.4" rx="9.2" ry="9" fill="url(#fur-er)"/>
                <path d="M90 73.8 Q97.4 77.6 104.8 73.8" fill="none" stroke="#4D2B19" stroke-width="2.7" stroke-linecap="round"/>
              </g>
            </svg>
          </div>
          <div class="edge-prog-track" aria-hidden="true">
            <div id="edge-prog-bar" class="edge-prog-bar"></div>
          </div>
        </div>
  `;
}

export class ChibaPet {
  private stage: HTMLElement;
  private fullRigHost: HTMLElement | null;
  private fullRigMounted = false;
  private lastProgress = 0;
  private playHeadEl: HTMLImageElement | null = null;
  private playBodyEl: HTMLImageElement | null = null;
  private playTailEl: HTMLImageElement | null = null;
  private playNotesEl: HTMLImageElement | null = null;
  private ringFg: SVGCircleElement | null = null;
  private ringDot: SVGCircleElement | null = null;
  private miniIconEl: HTMLImageElement | null;
  private miniEdgeIconEl: HTMLImageElement | null;
  private miniRingFg: SVGCircleElement | null;
  private miniEdgeBar: HTMLElement | null;
  private edgeBar: HTMLElement | null = null;
  private pokeFxEl: HTMLElement | null;
  private bounceTimer: number | null = null;
  private pokeTimer: number | null = null;
  private pokeIdx = 0;
  private blinkTimer: number | null = null;
  private state: PetVisualState = 'idle';
  private playbackStatus: Exclude<PetVisualState, 'edge-peek'> = 'idle';
  private petStyle: PetStyleMode = 'mini';
  private trayIconId: PetTrayIconId = '10';
  private themeId = 'dark';
  private previewThemeId: string | null = null;

  constructor(container: HTMLElement) {
    container.innerHTML = buildChibaPetMarkup();
    this.stage = container.querySelector('.chiba-stage')!;
    this.fullRigHost = container.querySelector('.full-rig-host');
    this.miniIconEl = container.querySelector('.mini-icon-img');
    this.miniEdgeIconEl = container.querySelector('.mini-edge-img');
    this.miniRingFg = container.querySelector('#mini-ring-fg');
    this.miniEdgeBar = container.querySelector('#mini-edge-prog-bar');
    this.pokeFxEl = container.querySelector('#pet-poke-fx');
    this.stage.style.setProperty('--drag-tilt', '0deg');
    this.syncVisual();
  }

  private syncFullRigMount(): void {
    if (!this.fullRigHost) return;
    if (this.petStyle === 'full' && !this.fullRigMounted) {
      this.fullRigHost.innerHTML = buildFullRigMarkup();
      this.playHeadEl = this.fullRigHost.querySelector('.play-head');
      this.playBodyEl = this.fullRigHost.querySelector('.play-body');
      this.playTailEl = this.fullRigHost.querySelector('.play-tail');
      this.playNotesEl = this.fullRigHost.querySelector('.play-notes');
      this.ringFg = this.fullRigHost.querySelector('#pet-ring-fg');
      this.ringDot = this.fullRigHost.querySelector('#pet-ring-dot');
      this.edgeBar = this.fullRigHost.querySelector('#edge-prog-bar');
      this.fullRigMounted = true;
      this.setProgress(this.lastProgress);
    } else if (this.petStyle === 'mini' && this.fullRigMounted) {
      this.fullRigHost.textContent = '';
      this.playHeadEl = null;
      this.playBodyEl = null;
      this.playTailEl = null;
      this.playNotesEl = null;
      this.ringFg = null;
      this.ringDot = null;
      this.edgeBar = null;
      this.fullRigMounted = false;
    }
  }

  private syncVisual(): void {
    this.syncFullRigMount();
    const isPreviewing = !!this.previewThemeId && this.state !== 'edge-peek';
    const iconSrc = TRAY_ICON_MAP[this.trayIconId] || trayIcon10Img;
    if (this.miniIconEl && this.miniIconEl.getAttribute('src') !== iconSrc) {
      this.miniIconEl.setAttribute('src', iconSrc);
    }
    if (this.miniEdgeIconEl && this.miniEdgeIconEl.getAttribute('src') !== iconSrc) {
      this.miniEdgeIconEl.setAttribute('src', iconSrc);
    }
    if (this.fullRigMounted) {
      const activeRig = resolveSkinRig(isPreviewing ? this.previewThemeId! : this.themeId);
      if (this.playHeadEl && this.playHeadEl.getAttribute('src') !== activeRig.head) {
        this.playHeadEl.setAttribute('src', activeRig.head);
      }
      if (this.playBodyEl && this.playBodyEl.getAttribute('src') !== activeRig.body) {
        this.playBodyEl.setAttribute('src', activeRig.body);
      }
      if (this.playTailEl && this.playTailEl.getAttribute('src') !== activeRig.tail) {
        this.playTailEl.setAttribute('src', activeRig.tail);
      }
      if (this.playNotesEl && this.playNotesEl.getAttribute('src') !== activeRig.notes) {
        this.playNotesEl.setAttribute('src', activeRig.notes);
      }
    }
    this.stage.dataset.petStyle = this.petStyle;
    this.stage.dataset.preview = isPreviewing ? '1' : '0';
    this.stage.dataset.display = isPreviewing ? 'playing' : this.state;
    this.stage.dataset.playState = isPreviewing ? 'playing' : this.playbackStatus;
    this.syncBlinkLoop();
  }

  private needsBlink(): boolean {
    if (this.petStyle !== 'full') return false;
    const display = this.stage.dataset.display;
    return display === 'paused' || display === 'loading' || display === 'edge-peek';
  }

  private syncBlinkLoop(): void {
    if (!this.needsBlink()) {
      if (this.blinkTimer !== null) {
        window.clearTimeout(this.blinkTimer);
        this.blinkTimer = null;
      }
      this.stage.classList.remove('is-blinking');
      return;
    }
    if (this.blinkTimer === null) {
      this.scheduleNextBlink();
    }
  }

  /** 仅在 paused / loading / edge-peek 态按需启动自然眨眼定时器，idle/playing 零 JS 定时器开销 */
  private scheduleNextBlink(): void {
    if (this.blinkTimer !== null) {
      window.clearTimeout(this.blinkTimer);
      this.blinkTimer = null;
    }
    if (!this.needsBlink()) return;
    const delay = 3200 + Math.floor(Math.random() * 2600);
    this.blinkTimer = window.setTimeout(() => {
      this.blinkTimer = null;
      if (this.needsBlink()) {
        const doBlink = () => {
          this.stage.classList.add('is-blinking');
          window.setTimeout(() => this.stage.classList.remove('is-blinking'), 145);
        };
        doBlink();
        if (Math.random() < 0.22) {
          window.setTimeout(doBlink, 240);
        }
        this.scheduleNextBlink();
      }
    }, delay);
  }

  setState(next: PetVisualState): void {
    this.state = next;
    if (next !== 'edge-peek') {
      this.playbackStatus = next;
    }
    this.stage.dataset.state = next;
    if (next !== 'playing') {
      this.stage.style.setProperty('--beat', '0');
    }
    this.syncVisual();
  }

  setPlaybackStatus(status: Exclude<PetVisualState, 'edge-peek'>): void {
    this.playbackStatus = status;
    this.syncVisual();
  }

  getState(): PetVisualState {
    return this.state;
  }

  setTheme(themeId: string): void {
    this.themeId = themeId || 'dark';
    this.syncVisual();
  }

  setPetStyle(style: PetStyleMode): void {
    this.petStyle = style === 'full' ? 'full' : 'mini';
    this.syncVisual();
  }

  setTrayIcon(iconId: PetTrayIconId): void {
    this.trayIconId = iconId === '01' || iconId === '04' ? iconId : '10';
    this.syncVisual();
  }

  setPreviewTheme(themeId: string | null): void {
    this.previewThemeId = themeId;
    this.syncVisual();
  }

  setDragging(active: boolean, tiltDeg = 0): void {
    this.stage.dataset.dragging = active ? '1' : '0';
    this.stage.style.setProperty('--drag-tilt', `${tiltDeg.toFixed(1)}deg`);
  }

  /** 右键“逗逗它”互动：轮换 3 种俏皮反应并飘起一颗轻盈小图标，零常驻开销 */
  triggerPoke(): void {
    const reactions = ['rp-poke-happy', 'rp-poke-shy', 'rp-poke-hop'] as const;
    const symbols = ['♥', '✦', '♪', '♡', '🐾'] as const;
    const reaction = reactions[this.pokeIdx % reactions.length];
    const symbol = symbols[this.pokeIdx % symbols.length];
    this.pokeIdx += 1;

    this.stage.classList.remove('rp-poke-happy', 'rp-poke-shy', 'rp-poke-hop');
    void this.stage.offsetWidth;
    this.stage.classList.add(reaction);

    // 若当前处于支持眨眼的姿态，顺带俏皮双眨眼
    if (this.needsBlink()) {
      const doBlink = () => {
        this.stage.classList.add('is-blinking');
        window.setTimeout(() => this.stage.classList.remove('is-blinking'), 130);
      };
      doBlink();
      window.setTimeout(doBlink, 210);
    }

    if (this.pokeFxEl) {
      this.pokeFxEl.textContent = '';
      const pop = document.createElement('span');
      pop.className = 'pet-poke-pop';
      pop.textContent = symbol;
      if (symbol === '♥' || symbol === '♡') {
        pop.style.color = '#ff7eb3';
      }
      this.pokeFxEl.appendChild(pop);
    }

    if (this.pokeTimer !== null) window.clearTimeout(this.pokeTimer);
    this.pokeTimer = window.setTimeout(() => {
      this.stage.classList.remove('rp-poke-happy', 'rp-poke-shy', 'rp-poke-hop');
      if (this.pokeFxEl) this.pokeFxEl.textContent = '';
      this.pokeTimer = null;
    }, 780);
  }

  /** 克制细腻的果冻轻压回弹（保留参数签名兼容调用方） */
  triggerBounce(_symbol?: string): void {
    this.stage.classList.remove('rp-boing');
    void this.stage.offsetWidth;
    this.stage.classList.add('rp-boing');
    if (this.bounceTimer !== null) window.clearTimeout(this.bounceTimer);
    this.bounceTimer = window.setTimeout(() => {
      this.stage.classList.remove('rp-boing');
      this.bounceTimer = null;
    }, 340);
  }

  setProgress(ratio: number): void {
    const p = Math.min(1, Math.max(0, ratio || 0));
    this.lastProgress = p;
    if (this.ringFg) {
      this.ringFg.style.strokeDashoffset = (RING_CIRCUMFERENCE * (1 - p)).toFixed(2);
    }
    if (this.ringDot) {
      const angleRad = (p * 360 - 90) * (Math.PI / 180);
      const dx = RING_CX + RING_RADIUS * Math.cos(angleRad);
      const dy = RING_CY + RING_RADIUS * Math.sin(angleRad);
      this.ringDot.setAttribute('cx', dx.toFixed(2));
      this.ringDot.setAttribute('cy', dy.toFixed(2));
      this.ringDot.style.opacity = p > 0.005 ? '1' : '0.85';
    }
    if (this.edgeBar) {
      this.edgeBar.style.height = `${(p * 100).toFixed(1)}%`;
    }
    if (this.miniRingFg) {
      this.miniRingFg.style.strokeDashoffset = (MINI_JB_CIRCUMFERENCE * (1 - p)).toFixed(2);
    }
    if (this.miniEdgeBar) {
      this.miniEdgeBar.style.height = `${(p * 100).toFixed(1)}%`;
    }
  }

  setBeatEnergy(energy: number): void {
    const clamped = Math.min(1, Math.max(0, energy));
    this.stage.style.setProperty('--beat', clamped.toFixed(3));
  }
}
