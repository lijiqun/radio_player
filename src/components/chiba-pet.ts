import stateIdleImg from '../assets/pet/state-idle.webp';
import statePausedImg from '../assets/pet/state-paused.webp';
import stateLoadingImg from '../assets/pet/state-loading.webp';
import stateEdgeImg from '../assets/pet/state-edge.webp';

import skinDarkImg from '../assets/pet/skin-dark.webp';
import skinObsidianGlassImg from '../assets/pet/skin-obsidian-glass.webp';
import skinTeenageDeckImg from '../assets/pet/skin-teenage-deck.webp';
import skinVinylHiFiImg from '../assets/pet/skin-vinyl-hi-fi.webp';
import skinMatchaPaperImg from '../assets/pet/skin-matcha-paper.webp';
import skinCyberCassetteImg from '../assets/pet/skin-cyber-cassette.webp';
import skinCrimsonNocturneImg from '../assets/pet/skin-crimson-nocturne.webp';
import skinPorcelainMistImg from '../assets/pet/skin-porcelain-mist.webp';
import skinInkStoneImg from '../assets/pet/skin-ink-stone.webp';
import skinEbonyGoldImg from '../assets/pet/skin-ebony-gold.webp';

export type PetVisualState = 'idle' | 'playing' | 'paused' | 'loading' | 'edge-peek';

const RING_CX = 60;
const RING_CY = 60;
const RING_RADIUS = 53;
const RING_CIRCUMFERENCE = +(2 * Math.PI * RING_RADIUS).toFixed(2);

const SKIN_PET_MAP: Record<string, string> = {
  dark: skinDarkImg,
  'obsidian-glass': skinObsidianGlassImg,
  'teenage-deck': skinTeenageDeckImg,
  'vinyl-hi-fi': skinVinylHiFiImg,
  'matcha-paper': skinMatchaPaperImg,
  'cyber-cassette': skinCyberCassetteImg,
  'crimson-nocturne': skinCrimsonNocturneImg,
  'porcelain-mist': skinPorcelainMistImg,
  'ink-stone': skinInkStoneImg,
  'ebony-gold': skinEbonyGoldImg,
};

function resolveSkinPetImg(themeId: string): string {
  return SKIN_PET_MAP[themeId] || skinDarkImg;
}

/**
 * 1:1 官方切图版「柴音音」灵动桌宠组件
 * - 4 态基础高清透明 WebP + 10 套材质皮肤联动换色小柴犬 WebP
 * - 叠加动态发光外圈进度弧+端点圆珠、贴边右缘竖向进度条、呼吸光晕、声波涟漪、浮升 Zzz/音符粒子
 * - 支持点击/开播/换肤 Q 弹回弹粒子反馈（triggerBounce）及拖拽横向惯性倾斜（setDragging）
 */
export function buildChibaPetMarkup(): string {
  return `
    <div class="chiba-stage" data-state="idle" data-dragging="0">
      <div class="chiba-aura" aria-hidden="true"></div>
      <div class="chiba-ripples" aria-hidden="true">
        <span class="chiba-ripple r1"></span>
        <span class="chiba-ripple r2"></span>
      </div>
      <svg class="chiba-ring-svg" viewBox="0 0 120 120" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
        <circle class="pet-ring-bg" cx="${RING_CX}" cy="${RING_CY}" r="${RING_RADIUS}" fill="none" stroke-width="2.6" />
        <circle
          id="pet-ring-fg"
          class="pet-ring-fg"
          cx="${RING_CX}" cy="${RING_CY}" r="${RING_RADIUS}"
          fill="none" stroke-width="3.4" stroke-linecap="round"
          stroke-dasharray="${RING_CIRCUMFERENCE}"
          stroke-dashoffset="${RING_CIRCUMFERENCE}"
          transform="rotate(-90 ${RING_CX} ${RING_CY})"
        />
        <circle id="pet-ring-dot" class="pet-ring-dot" cx="${RING_CX}" cy="${RING_CY - RING_RADIUS}" r="3.8" fill="var(--pet-accent)" stroke="#FFFFFF" stroke-width="1.6" />
      </svg>
      <img class="chiba-img" src="${stateIdleImg}" alt="柴音音" draggable="false" />
      <div class="chiba-fx-idle" aria-hidden="true">
        <span class="chiba-z z1">Z</span>
        <span class="chiba-z z2">z</span>
        <span class="chiba-z z3">z</span>
      </div>
      <div class="chiba-fx-notes" aria-hidden="true">
        <span class="chiba-note n1">♪</span>
        <span class="chiba-note n2">♫</span>
        <span class="chiba-note n3">♩</span>
      </div>
      <div class="chiba-fx-burst" aria-hidden="true"></div>
      <div class="edge-prog-track" aria-hidden="true">
        <div id="edge-prog-bar" class="edge-prog-bar"></div>
      </div>
      <div id="pet-toast" class="pet-toast"></div>
    </div>
  `;
}

export class ChibaPet {
  private stage: HTMLElement;
  private imgEl: HTMLImageElement;
  private ringFg: SVGCircleElement | null;
  private ringDot: SVGCircleElement | null;
  private edgeBar: HTMLElement | null;
  private burstEl: HTMLElement | null;
  private toastEl: HTMLElement | null;
  private toastTimer: number | null = null;
  private bounceTimer: number | null = null;
  private state: PetVisualState = 'idle';
  private themeId = 'dark';
  private previewThemeId: string | null = null;

  constructor(container: HTMLElement) {
    container.innerHTML = buildChibaPetMarkup();
    this.stage = container.querySelector('.chiba-stage')!;
    this.imgEl = container.querySelector('.chiba-img')!;
    this.ringFg = container.querySelector('#pet-ring-fg');
    this.ringDot = container.querySelector('#pet-ring-dot');
    this.edgeBar = container.querySelector('#edge-prog-bar');
    this.burstEl = container.querySelector('.chiba-fx-burst');
    this.toastEl = container.querySelector('#pet-toast');
    this.stage.style.setProperty('--drag-tilt', '0deg');
    this.syncImage();
  }

  private syncImage(): void {
    let targetSrc: string;
    let isPreviewingSkin = false;
    if (this.previewThemeId && this.state !== 'edge-peek') {
      targetSrc = resolveSkinPetImg(this.previewThemeId);
      isPreviewingSkin = true;
    } else {
      switch (this.state) {
        case 'playing':
          targetSrc = resolveSkinPetImg(this.themeId);
          break;
        case 'paused':
          targetSrc = statePausedImg;
          break;
        case 'loading':
          targetSrc = stateLoadingImg;
          break;
        case 'edge-peek':
          targetSrc = stateEdgeImg;
          break;
        case 'idle':
        default:
          targetSrc = stateIdleImg;
          break;
      }
    }
    this.stage.dataset.preview = isPreviewingSkin ? '1' : '0';
    if (this.imgEl.getAttribute('src') !== targetSrc) {
      this.imgEl.setAttribute('src', targetSrc);
    }
  }

  setState(next: PetVisualState): void {
    this.state = next;
    this.stage.dataset.state = next;
    if (next !== 'playing') {
      this.stage.style.setProperty('--beat', '0');
    }
    this.syncImage();
  }

  getState(): PetVisualState {
    return this.state;
  }

  setTheme(themeId: string): void {
    this.themeId = themeId || 'dark';
    this.syncImage();
  }

  setPreviewTheme(themeId: string | null): void {
    this.previewThemeId = themeId;
    this.syncImage();
  }

  setDragging(active: boolean, tiltDeg = 0): void {
    this.stage.dataset.dragging = active ? '1' : '0';
    this.stage.style.setProperty('--drag-tilt', `${tiltDeg.toFixed(1)}deg`);
  }

  /** 触发果冻 Q 弹回弹，并可选喷出 1~2 颗轻盈上浮微粒子 */
  triggerBounce(symbol?: string): void {
    this.stage.classList.remove('rp-boing');
    // 强制重排使连续点击也能立刻重播动画
    void this.stage.offsetWidth;
    this.stage.classList.add('rp-boing');
    if (this.bounceTimer !== null) window.clearTimeout(this.bounceTimer);
    this.bounceTimer = window.setTimeout(() => {
      this.stage.classList.remove('rp-boing');
      this.bounceTimer = null;
    }, 440);

    if (symbol && this.burstEl) {
      const count = symbol === '✦' ? 2 : 1;
      for (let i = 0; i < count; i++) {
        const p = document.createElement('span');
        p.className = 'chiba-burst-p';
        p.textContent = symbol;
        const offsetX = count === 2 ? (i === 0 ? -18 : 16) : (Math.random() > 0.5 ? 12 : -12);
        p.style.setProperty('--bx', `${offsetX}px`);
        this.burstEl.appendChild(p);
        window.setTimeout(() => p.remove(), 780);
      }
    }
  }

  setProgress(ratio: number): void {
    const p = Math.min(1, Math.max(0, ratio || 0));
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
  }

  setBeatEnergy(energy: number): void {
    const clamped = Math.min(1, Math.max(0, energy));
    this.stage.style.setProperty('--beat', clamped.toFixed(3));
  }

  showMiniToast(msg: string): void {
    if (!this.toastEl) return;
    this.toastEl.textContent = msg;
    this.toastEl.classList.add('rp-show');
    if (this.toastTimer !== null) window.clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => {
      this.toastEl?.classList.remove('rp-show');
    }, 2200);
  }
}
