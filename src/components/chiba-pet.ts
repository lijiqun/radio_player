export type PetVisualState = 'idle' | 'playing' | 'paused' | 'loading' | 'edge-peek';

const RING_RADIUS = 41;
const RING_CIRCUMFERENCE = +(2 * Math.PI * RING_RADIUS).toFixed(2);

/**
 * 矢量 Q 版赤柴「柴音音」分层 SVG 组件
 * 已拍板策略：锁定经典赤柴毛色，换肤仅联动耳机外壳/耳垫、围巾、音符与进度环
 */
export function buildChibaPetMarkup(): string {
  return `
    <div class="chiba-stage" data-state="idle">
      <svg class="chiba-svg" viewBox="0 0 96 96" xmlns="http://www.w3.org/2000/svg" aria-label="柴音音">
        <!-- 1. 外圈播放进度环 -->
        <g id="layer-progress-ring" class="mode-active">
          <circle class="pet-ring-bg" cx="48" cy="48" r="${RING_RADIUS}" fill="none" stroke-width="2.6" />
          <circle
            id="pet-ring-fg"
            class="pet-ring-fg"
            cx="48" cy="48" r="${RING_RADIUS}"
            fill="none" stroke-width="2.8" stroke-linecap="round"
            stroke-dasharray="${RING_CIRCUMFERENCE}"
            stroke-dashoffset="${RING_CIRCUMFERENCE}"
            transform="rotate(-90 48 48)"
          />
        </g>

        <!-- 2. 待机打盹态（趴姿 + 耳机挂脖 + Zzz） -->
        <g class="mode-idle">
          <g id="layer-fx-zzz">
            <text class="zzz-1 pet-accent" x="66" y="34" font-size="8.5" font-weight="800" font-family="sans-serif">Z</text>
            <text class="zzz-2 pet-accent" x="72" y="27" font-size="10.5" font-weight="800" font-family="sans-serif">z</text>
            <text class="zzz-3 pet-accent" x="78" y="20" font-size="7.5" font-weight="800" font-family="sans-serif">z</text>
          </g>
          <g class="idle-breathe">
            <!-- 卷尾 -->
            <path d="M22 61 C12 58 10 47 18 45 C23 44 25 49 23 53" fill="#E39B4D" class="pet-stroke" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>
            <path d="M18 46 C22 46 23 50 21 53" fill="#FFF3DF"/>
            <!-- 趴姿身体 -->
            <ellipse cx="44" cy="64" rx="23" ry="12" fill="#E39B4D" class="pet-stroke" stroke-width="2.3"/>
            <ellipse cx="46" cy="67" rx="14" ry="7" fill="#FFF3DF"/>
            <!-- 前爪 -->
            <ellipse cx="43" cy="72" rx="6" ry="3.8" fill="#FFF3DF" class="pet-stroke" stroke-width="2"/>
            <ellipse cx="61" cy="72" rx="6.2" ry="3.8" fill="#FFF3DF" class="pet-stroke" stroke-width="2"/>
            <!-- 围巾 -->
            <path d="M40 59 Q52 65 65 59 L62 65 Q52 69 43 64 Z" class="pet-scarf pet-stroke" stroke-width="1.8" stroke-linejoin="round"/>
            <!-- 头 -->
            <g transform="translate(52 49)">
              <!-- 耳朵 -->
              <path d="M-15 -10 L-19 -24 L-5 -16 Z" fill="#E39B4D" class="pet-stroke" stroke-width="2.2" stroke-linejoin="round"/>
              <path d="M-15 -13 L-16.5 -20 L-9 -15.5 Z" fill="#F2B8A0"/>
              <path d="M8 -15 L17 -24 L16 -8 Z" fill="#E39B4D" class="pet-stroke" stroke-width="2.2" stroke-linejoin="round"/>
              <path d="M10 -14 L14.5 -19.5 L14 -10.5 Z" fill="#F2B8A0"/>
              <!-- 脸庞 -->
              <ellipse cx="0" cy="0" rx="18.5" ry="15" fill="#E39B4D" class="pet-stroke" stroke-width="2.3"/>
              <!-- 奶油颊 -->
              <path d="M-16 3 Q-10 -2 0 1 Q10 -2 16 3 Q15 13.5 0 14 Q-15 13.5 -16 3 Z" fill="#FFF3DF"/>
              <!-- 豆眉 -->
              <circle cx="-6" cy="-4.5" r="2.2" fill="#FFF3DF"/>
              <circle cx="6.5" cy="-4.5" r="2.2" fill="#FFF3DF"/>
              <!-- 闭眼打盹 -->
              <path d="M-10.5 1.5 Q-7 4.2 -3.5 1.5" fill="none" class="pet-stroke" stroke-width="2" stroke-linecap="round"/>
              <path d="M3.5 1.5 Q7 4.2 10.5 1.5" fill="none" class="pet-stroke" stroke-width="2" stroke-linecap="round"/>
              <!-- 鼻子与微笑 -->
              <ellipse cx="0" cy="5.5" rx="2.6" ry="1.8" fill="#3B2318"/>
              <path d="M-3 8.2 Q0 10.5 3 8.2" fill="none" class="pet-stroke" stroke-width="1.6" stroke-linecap="round"/>
              <!-- 挂脖耳机 -->
              <path d="M-15 12 Q-6 20 7 18" fill="none" class="pet-stroke" stroke-width="2.6" stroke-linecap="round"/>
              <ellipse cx="-14" cy="11.5" rx="4.2" ry="5" class="pet-accent pet-stroke" stroke-width="1.8"/>
              <ellipse cx="-12.8" cy="11.5" rx="2" ry="3.2" class="pet-earpad"/>
              <ellipse cx="10" cy="14" rx="4.5" ry="5" class="pet-accent pet-stroke" stroke-width="1.8" transform="rotate(-18 10 14)"/>
            </g>
          </g>
        </g>

        <!-- 3. 活跃态基座（听歌 / 暂停 / 加载 共用赤柴坐姿） -->
        <g class="mode-active">
          <!-- 飘浮音符（仅听歌态显示） -->
          <g id="layer-fx-notes" class="chiba-notes">
            <g class="note-1 pet-accent">
              <ellipse cx="70" cy="24" rx="3.2" ry="2.4"/>
              <rect x="72" y="13" width="1.9" height="11" rx="0.9"/>
              <path d="M73.5 13 L79 15 L79 18 L73.5 16 Z"/>
            </g>
            <g class="note-2 pet-accent-2">
              <ellipse cx="19" cy="28" rx="2.7" ry="2"/>
              <rect x="20.7" y="19" width="1.7" height="9" rx="0.8"/>
              <path d="M22 19 L27 21 L27 23.5 L22 21.5 Z"/>
            </g>
          </g>

          <!-- 尾巴 -->
          <g id="layer-tail" class="playing-tail">
            <path d="M63 66 C73 63 76 52 68 49 C63 47 61 52 64 56" fill="#E39B4D" class="pet-stroke" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>
            <path d="M68 50 C64 51 64 55 66 58" fill="#FFF3DF"/>
          </g>

          <!-- 坐姿躯干 -->
          <g id="layer-body">
            <ellipse cx="48" cy="64" rx="16.5" ry="13.5" fill="#E39B4D" class="pet-stroke" stroke-width="2.3"/>
            <ellipse cx="48" cy="66.5" rx="10.8" ry="10" fill="#FFF3DF"/>
          </g>

          <!-- 小爪 -->
          <g id="layer-paws">
            <ellipse cx="39" cy="75" rx="5.2" ry="3.8" fill="#FFF3DF" class="pet-stroke" stroke-width="2"/>
            <ellipse cx="57" cy="75" rx="5.2" ry="3.8" fill="#FFF3DF" class="pet-stroke" stroke-width="2"/>
          </g>

          <!-- 领巾/围巾（换肤联动） -->
          <g id="layer-scarf">
            <path d="M35 55 Q48 63 61 55 L58 61 Q48 67 38 61 Z" class="pet-scarf pet-stroke" stroke-width="1.9" stroke-linejoin="round"/>
            <path d="M43 59 L48 68 L53 59 Z" class="pet-scarf-dark pet-stroke" stroke-width="1.8" stroke-linejoin="round"/>
          </g>

          <!-- 头部组（含耳朵/表情/耳机） -->
          <g id="layer-head" class="playing-head">
            <!-- 耳朵 -->
            <g id="layer-ears">
              <path d="M31 35 L26 19 L41 28 Z" fill="#E39B4D" class="pet-stroke" stroke-width="2.3" stroke-linejoin="round"/>
              <path d="M31.5 32 L29 23 L37.5 29 Z" fill="#F2B8A0"/>
              <path d="M65 35 L70 19 L55 28 Z" fill="#E39B4D" class="pet-stroke" stroke-width="2.3" stroke-linejoin="round"/>
              <path d="M64.5 32 L67 23 L58.5 29 Z" fill="#F2B8A0"/>
            </g>

            <!-- 脸 -->
            <ellipse cx="48" cy="43" rx="20.5" ry="17" fill="#E39B4D" class="pet-stroke" stroke-width="2.3"/>
            <path d="M29.5 46.5 Q37 40 48 43.5 Q59 40 66.5 46.5 Q65 58 48 59 Q31 58 29.5 46.5 Z" fill="#FFF3DF"/>

            <!-- 腮红 -->
            <ellipse cx="35.5" cy="48.5" rx="3.2" ry="1.8" fill="#F48E7E" opacity="0.55"/>
            <ellipse cx="60.5" cy="48.5" rx="3.2" ry="1.8" fill="#F48E7E" opacity="0.55"/>

            <!-- 豆眉 -->
            <ellipse cx="40.5" cy="36.5" rx="2.5" ry="1.9" fill="#FFF3DF"/>
            <ellipse cx="55.5" cy="36.5" rx="2.5" ry="1.9" fill="#FFF3DF"/>

            <!-- 表情（默认听歌弯眼笑，暂停/加载切换圆眼） -->
            <g id="layer-face">
              <g class="face-happy">
                <path d="M36 44 Q40.2 39.8 44.2 44" fill="none" class="pet-stroke" stroke-width="2.2" stroke-linecap="round"/>
                <path d="M51.8 44 Q55.8 39.8 60 44" fill="none" class="pet-stroke" stroke-width="2.2" stroke-linecap="round"/>
                <ellipse cx="48" cy="47.2" rx="2.8" ry="1.9" fill="#3B2318"/>
                <path d="M44 50.5 Q48 55 52 50.5" fill="#F2857C" class="pet-stroke" stroke-width="1.6" stroke-linecap="round"/>
              </g>
              <g class="face-calm" style="display:none">
                <circle cx="40.2" cy="43.5" r="2.7" fill="#3B2318"/>
                <circle cx="39.3" cy="42.5" r="0.9" fill="#FFF"/>
                <circle cx="55.8" cy="43.5" r="2.7" fill="#3B2318"/>
                <circle cx="54.9" cy="42.5" r="0.9" fill="#FFF"/>
                <ellipse cx="48" cy="47.2" rx="2.8" ry="1.9" fill="#3B2318"/>
                <path d="M44.5 50.8 Q48 52.8 51.5 50.8" fill="none" class="pet-stroke" stroke-width="1.7" stroke-linecap="round"/>
              </g>
            </g>

            <!-- 复古头戴无线耳机（换肤联动） -->
            <g id="layer-headphones">
              <!-- 头梁 -->
              <path d="M26 42 C25 18 71 18 70 42" fill="none" class="pet-stroke" stroke-width="6" stroke-linecap="round"/>
              <path d="M26 42 C25 18 71 18 70 42" fill="none" class="pet-accent-stroke" stroke-width="3.4" stroke-linecap="round"/>
              <!-- 左耳罩 -->
              <rect x="20" y="36" width="9.5" height="15" rx="4.5" class="pet-accent pet-stroke" stroke-width="2"/>
              <rect x="25.5" y="38.5" width="4" height="10" rx="2" class="pet-earpad"/>
              <!-- 右耳罩 -->
              <rect x="66.5" y="36" width="9.5" height="15" rx="4.5" class="pet-accent pet-stroke" stroke-width="2"/>
              <rect x="66.5" y="38.5" width="4" height="10" rx="2" class="pet-earpad"/>
            </g>
          </g>

          <!-- 暂停小气泡角标 -->
          <g class="mode-paused">
            <circle cx="77" cy="24" r="9.5" fill="rgba(255,255,255,0.92)" class="pet-stroke" stroke-width="1.6"/>
            <polygon points="74.5,19.5 82,24 74.5,28.5" class="pet-accent"/>
          </g>

          <!-- 加载旋转光晕 -->
          <g class="mode-loading">
            <g class="loading-spinner">
              <circle cx="48" cy="10" r="5" fill="none" stroke="rgba(255,255,255,0.28)" stroke-width="2"/>
              <path d="M48 5 A5 5 0 0 1 53 10" fill="none" class="pet-accent-stroke" stroke-width="2.2" stroke-linecap="round"/>
            </g>
          </g>
        </g>

        <!-- 4. 右缘贴边探头态（44×96 viewBox 适配右侧边缘） -->
        <g class="mode-edge">
          <svg x="0" y="0" width="44" height="96" viewBox="0 0 44 96">
            <!-- 探出半张萌脸 -->
            <g transform="translate(8 20)">
              <path d="M22 8 L18 -4 L30 3 Z" fill="#E39B4D" class="pet-stroke" stroke-width="2.2" stroke-linejoin="round"/>
              <path d="M22 5 L20.5 0 L27 3.5 Z" fill="#F2B8A0"/>
              <ellipse cx="28" cy="24" rx="18" ry="17" fill="#E39B4D" class="pet-stroke" stroke-width="2.2"/>
              <path d="M12 28 Q20 22 36 24 L36 39 Q16 40 12 28 Z" fill="#FFF3DF"/>
              <circle cx="20" cy="21" r="2.6" fill="#3B2318"/>
              <circle cx="19" cy="20" r="0.9" fill="#FFF"/>
              <ellipse cx="26" cy="26" rx="2.5" ry="1.8" fill="#3B2318"/>
              <path d="M21 30 Q25 32.5 29 30" fill="none" class="pet-stroke" stroke-width="1.6" stroke-linecap="round"/>
              <path d="M18 42 Q26 45 34 42 L34 48 Q26 51 18 48 Z" class="pet-scarf pet-stroke" stroke-width="1.8"/>
              <!-- 扒住边缘的两只小爪 -->
              <ellipse cx="14" cy="40" rx="5" ry="4" fill="#FFF3DF" class="pet-stroke" stroke-width="2"/>
              <ellipse cx="14" cy="52" rx="5" ry="4" fill="#FFF3DF" class="pet-stroke" stroke-width="2"/>
            </g>
            <!-- 右缘发光竖向进度槽 -->
            <rect x="38" y="14" width="4.5" height="68" rx="2.2" fill="rgba(255,255,255,0.2)"/>
            <rect id="edge-prog-fill" class="edge-prog-fill" x="38" y="82" width="4.5" height="0" rx="2.2"/>
          </svg>
        </g>
      </svg>
      <div id="pet-toast" class="pet-toast"></div>
    </div>
  `;
}

export class ChibaPet {
  private stage: HTMLElement;
  private ringFg: SVGCircleElement | null;
  private edgeFill: SVGRectElement | null;
  private faceHappy: SVGGElement | null;
  private faceCalm: SVGGElement | null;
  private notesEl: SVGGElement | null;
  private toastEl: HTMLElement | null;
  private toastTimer: number | null = null;
  private state: PetVisualState = 'idle';

  constructor(container: HTMLElement) {
    container.innerHTML = buildChibaPetMarkup();
    this.stage = container.querySelector('.chiba-stage')!;
    this.ringFg = container.querySelector('#pet-ring-fg');
    this.edgeFill = container.querySelector('#edge-prog-fill');
    this.faceHappy = container.querySelector('.face-happy');
    this.faceCalm = container.querySelector('.face-calm');
    this.notesEl = container.querySelector('.chiba-notes');
    this.toastEl = container.querySelector('#pet-toast');
  }

  setState(next: PetVisualState): void {
    this.state = next;
    this.stage.dataset.state = next;
    const isPlaying = next === 'playing';
    if (this.faceHappy) this.faceHappy.style.display = isPlaying ? 'inline' : 'none';
    if (this.faceCalm) this.faceCalm.style.display = isPlaying ? 'none' : 'inline';
    if (this.notesEl) this.notesEl.style.display = isPlaying ? 'inline' : 'none';
    if (!isPlaying) {
      this.stage.style.setProperty('--beat', '0');
    }
  }

  getState(): PetVisualState {
    return this.state;
  }

  setProgress(ratio: number): void {
    const p = Math.min(1, Math.max(0, ratio || 0));
    if (this.ringFg) {
      this.ringFg.style.strokeDashoffset = (RING_CIRCUMFERENCE * (1 - p)).toFixed(2);
    }
    if (this.edgeFill) {
      const h = p * 68;
      this.edgeFill.setAttribute('height', h.toFixed(1));
      this.edgeFill.setAttribute('y', (82 - h).toFixed(1));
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
