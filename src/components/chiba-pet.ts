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

interface SkinEyeSpec {
  lx: number;
  ly: number;
  rx: number;
  ry: number;
  furTop: string;
  furBot: string;
}

const SKIN_EYE_MAP: Record<string, SkinEyeSpec> = {
  dark: { lx: 84, ly: 83.5, rx: 131.5, ry: 86, furTop: '#ECA454', furBot: '#EAA659' },
  'obsidian-glass': { lx: 84, ly: 87, rx: 128.5, ry: 90, furTop: '#DBAE82', furBot: '#D6B496' },
  'teenage-deck': { lx: 84, ly: 84, rx: 132, ry: 87, furTop: '#ECA554', furBot: '#E9A85F' },
  'vinyl-hi-fi': { lx: 84, ly: 83.5, rx: 131.5, ry: 86, furTop: '#E9A14F', furBot: '#E7A65B' },
  'matcha-paper': { lx: 84, ly: 83.5, rx: 132, ry: 86, furTop: '#EAA251', furBot: '#ECA858' },
  'cyber-cassette': { lx: 84, ly: 84, rx: 130, ry: 87, furTop: '#E8A46B', furBot: '#E9A875' },
  'crimson-nocturne': { lx: 85, ly: 84, rx: 131, ry: 85, furTop: '#EAA556', furBot: '#E9A65C' },
  'porcelain-mist': { lx: 84, ly: 82.5, rx: 131, ry: 86, furTop: '#EAA150', furBot: '#EAA654' },
  'ink-stone': { lx: 85, ly: 84, rx: 131, ry: 85.5, furTop: '#EAA251', furBot: '#EBA963' },
  'ebony-gold': { lx: 85, ly: 81.5, rx: 132, ry: 85, furTop: '#EBA457', furBot: '#E8A355' },
};

const OPEN_EYE_ACTIONS = new Set(['act-yarn', 'act-tilt', 'act-butterfly', 'act-cheer']);

const PLAY_ACTIONS = [
  { name: 'act-yarn', durationMs: 3600 },
  { name: 'act-tilt', durationMs: 2800 },
  { name: 'act-bounce', durationMs: 2200 },
  { name: 'act-butterfly', durationMs: 3400 },
  { name: 'act-snuggle', durationMs: 2800 },
  { name: 'act-yawn', durationMs: 3000 },
  { name: 'act-cheer', durationMs: 2600 },
] as const;

type TimePeriod = 'normal' | 'morning' | 'noon' | 'night';

function resolveTimePeriod(hour: number): TimePeriod {
  if (hour >= 6 && hour <= 9) return 'morning';
  if (hour >= 12 && hour <= 13) return 'noon';
  if (hour >= 23 || hour <= 4) return 'night';
  return 'normal';
}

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
            <div class="rig-layer play-shiba">
              <img class="rig-layer play-tail" src="${skinDarkTail}" alt="" draggable="false" />
              <img class="rig-layer play-body" src="${skinDarkBody}" alt="" draggable="false" />
              <div class="rig-layer play-head">
                <img class="rig-layer play-head-img" src="${skinDarkHead}" alt="柴音音听歌" draggable="false" />
                <svg class="rig-layer play-open-eyes" viewBox="0 0 240 240" aria-hidden="true">
                  <defs>
                    <linearGradient id="play-eye-fur" x1="0" y1="0" x2="0" y2="1">
                      <stop id="play-eye-fur-top" offset="0%" stop-color="#ECA454" />
                      <stop id="play-eye-fur-bot" offset="100%" stop-color="#EAA659" />
                    </linearGradient>
                    <radialGradient id="play-eye-iris" cx="42%" cy="38%" r="68%">
                      <stop offset="0%" stop-color="#5E3219" />
                      <stop offset="62%" stop-color="#3A1B0B" />
                      <stop offset="100%" stop-color="#281105" />
                    </radialGradient>
                  </defs>
                  <g id="play-eye-l" transform="translate(84 83.5)">
                    <ellipse cx="0" cy="0" rx="11.5" ry="6.8" fill="url(#play-eye-fur)" />
                    <ellipse cx="0" cy="0.2" rx="7.4" ry="7.8" fill="url(#play-eye-iris)" stroke="#3A1B0B" stroke-width="0.6" />
                    <circle cx="-2.4" cy="-2.7" r="2.55" fill="#FFFFFF" />
                    <circle cx="2.4" cy="2.4" r="1.15" fill="#FFFFFF" opacity="0.92" />
                  </g>
                  <g id="play-eye-r" transform="translate(131.5 86)">
                    <ellipse cx="0" cy="0" rx="11.5" ry="6.8" fill="url(#play-eye-fur)" />
                    <ellipse cx="0" cy="0.2" rx="7.4" ry="7.8" fill="url(#play-eye-iris)" stroke="#3A1B0B" stroke-width="0.6" />
                    <circle cx="-2.4" cy="-2.7" r="2.55" fill="#FFFFFF" />
                    <circle cx="2.4" cy="2.4" r="1.15" fill="#FFFFFF" opacity="0.92" />
                  </g>
                </svg>
              </div>
            </div>
            <img class="rig-layer play-notes" src="${skinDarkNotes}" alt="" draggable="false" />
            <div class="play-props" aria-hidden="true">
              <svg class="prop-yarn-ball" viewBox="0 0 24 24" width="20" height="20" xmlns="http://www.w3.org/2000/svg">
                <path d="M18.5 18.2c2.2 1.1 3.2 0.2 3.8-1.4" fill="none" stroke="var(--pet-accent)" stroke-width="2" stroke-linecap="round"/>
                <path d="M18.5 18.2c2.2 1.1 3.2 0.2 3.8-1.4" fill="none" stroke="#4D2B19" stroke-width="0.7" stroke-linecap="round" opacity="0.65"/>
                <circle cx="11.5" cy="12.5" r="8.2" fill="var(--pet-accent)" stroke="#4D2B19" stroke-width="1.5"/>
                <ellipse cx="9" cy="9.2" rx="2.6" ry="1.4" transform="rotate(-28 9 9.2)" fill="#FFFFFF" opacity="0.34"/>
                <path d="M4.8 11.4c4.2-1.8 9.2-1.6 13.8 1.2" fill="none" stroke="#4D2B19" stroke-width="1.15" stroke-linecap="round" opacity="0.7"/>
                <path d="M6.4 16.2c3.2-3.2 7.2-5.4 11.4-6.2" fill="none" stroke="#4D2B19" stroke-width="1.1" stroke-linecap="round" opacity="0.65"/>
                <path d="M8.8 5.2c0.2 4.6 1.6 9.8 5.2 14.4" fill="none" stroke="#4D2B19" stroke-width="1.1" stroke-linecap="round" opacity="0.65"/>
              </svg>
              <svg class="prop-shiba-paw" viewBox="0 0 24 24" width="17" height="17" xmlns="http://www.w3.org/2000/svg">
                <path d="M6 5c0-1.5 12-1.5 12 0l1.2 9.4c0.3 3.4-2.4 5.8-7.2 5.8s-7.5-2.4-7.2-5.8z" fill="#FCE5C8" stroke="#4D2B19" stroke-width="1.6" stroke-linejoin="round"/>
                <path d="M6.4 6.2h11.2l0.6 4.4c-3.8-1.4-8.4-1.4-12.4 0z" fill="#E8A866"/>
                <ellipse cx="12" cy="14.8" rx="3.2" ry="2.2" fill="#F59E9E"/>
                <circle cx="8.6" cy="12" r="1.2" fill="#F59E9E"/>
                <circle cx="12" cy="11.2" r="1.25" fill="#F59E9E"/>
                <circle cx="15.4" cy="12" r="1.2" fill="#F59E9E"/>
              </svg>
              <svg class="prop-butterfly" viewBox="0 0 24 20" width="20" height="16" xmlns="http://www.w3.org/2000/svg">
                <g class="bf-wing-l">
                  <path d="M12 10C9.5 3.5 2.5 2.8 3.2 8.2c0.4 2.8 3.4 4.2 8.8 1.8z" fill="#FFE082" stroke="#4D2B19" stroke-width="1.3" stroke-linejoin="round"/>
                  <path d="M12 10.6c-2.6 0.4-6.8 2.2-5.4 5.2 1 2.2 4.6 1 5.4-5.2z" fill="#FFB74D" stroke="#4D2B19" stroke-width="1.2" stroke-linejoin="round"/>
                </g>
                <g class="bf-wing-r">
                  <path d="M12 10c2.5-6.5 9.5-7.2 8.8-1.8-0.4 2.8-3.4 4.2-8.8 1.8z" fill="#FFE082" stroke="#4D2B19" stroke-width="1.3" stroke-linejoin="round"/>
                  <path d="M12 10.6c2.6 0.4 6.8 2.2 5.4 5.2-1 2.2-4.6 1-5.4-5.2z" fill="#FFB74D" stroke="#4D2B19" stroke-width="1.2" stroke-linejoin="round"/>
                </g>
                <ellipse cx="12" cy="10.4" rx="1.2" ry="3.8" fill="#4D2B19"/>
              </svg>
              <span class="prop-fx-sparkle">✦</span>
              <span class="prop-fx-hearts">
                <span class="prop-heart prop-heart-a">♥</span>
                <span class="prop-heart prop-heart-b">♥</span>
              </span>
              <span class="prop-fx-notes">
                <span class="prop-note prop-note-a">♪</span>
                <span class="prop-note prop-note-b">♫</span>
              </span>
              <span class="prop-yawn-bubble">zZ</span>
              <span class="prop-cheer-paws">
                <span class="prop-cheer-paw prop-cheer-l">🐾</span>
                <span class="prop-cheer-paw prop-cheer-r">🐾</span>
              </span>
            </div>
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
  private playShibaEl: HTMLElement | null = null;
  private playBodyEl: HTMLImageElement | null = null;
  private playTailEl: HTMLImageElement | null = null;
  private playNotesEl: HTMLImageElement | null = null;
  private miniBallEl: HTMLElement | null;
  private miniEqRects: SVGRectElement[];
  private playEyeL: SVGGElement | null = null;
  private playEyeR: SVGGElement | null = null;
  private playEyeFurTop: SVGStopElement | null = null;
  private playEyeFurBot: SVGStopElement | null = null;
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
  private actionTimer: number | null = null;
  private actionClearTimer: number | null = null;
  private eyeOpenTimer: number | null = null;
  private eyeDelayTimer: number | null = null;
  private eyeCloseTimer: number | null = null;
  private eyeBlinkMidTimer: number | null = null;
  private activeAction: string | null = null;
  private lastActionIdx = -1;
  private state: PetVisualState = 'idle';
  private playbackStatus: Exclude<PetVisualState, 'edge-peek'> = 'idle';
  private petStyle: PetStyleMode = 'mini';
  private trayIconId: PetTrayIconId = '10';
  private themeId = 'dark';
  private previewThemeId: string | null = null;
  private easterEggsEnabled = true;
  private timePeriod: TimePeriod = 'normal';
  private timeCheckTimer: number | null = null;
  private lastHeadRubAt = 0;
  private headRubTimer: number | null = null;

  constructor(container: HTMLElement) {
    container.innerHTML = buildChibaPetMarkup();
    this.stage = container.querySelector('.chiba-stage')!;
    this.fullRigHost = container.querySelector('.full-rig-host');
    this.miniIconEl = container.querySelector('.mini-icon-img');
    this.miniEdgeIconEl = container.querySelector('.mini-edge-img');
    this.miniRingFg = container.querySelector('#mini-ring-fg');
    this.miniBallEl = container.querySelector('.mini-jukebox-ball');
    this.miniEqRects = Array.from(container.querySelectorAll<SVGRectElement>('.mini-jb-eq rect'));
    this.miniEdgeBar = container.querySelector('#mini-edge-prog-bar');
    this.pokeFxEl = container.querySelector('#pet-poke-fx');
    this.stage.style.setProperty('--drag-tilt', '0deg');
    this.syncVisual();
  }

  private syncFullRigMount(): void {
    if (!this.fullRigHost) return;
    if (this.petStyle === 'full' && !this.fullRigMounted) {
      this.fullRigHost.innerHTML = buildFullRigMarkup();
      this.playShibaEl = this.fullRigHost.querySelector('.play-shiba');
      this.playHeadEl = this.fullRigHost.querySelector('.play-head-img');
      this.playBodyEl = this.fullRigHost.querySelector('.play-body');
      this.playTailEl = this.fullRigHost.querySelector('.play-tail');
      this.playNotesEl = this.fullRigHost.querySelector('.play-notes');
      this.playEyeL = this.fullRigHost.querySelector('#play-eye-l');
      this.playEyeR = this.fullRigHost.querySelector('#play-eye-r');
      this.playEyeFurTop = this.fullRigHost.querySelector('#play-eye-fur-top');
      this.playEyeFurBot = this.fullRigHost.querySelector('#play-eye-fur-bot');
      this.ringFg = this.fullRigHost.querySelector('#pet-ring-fg');
      this.ringDot = this.fullRigHost.querySelector('#pet-ring-dot');
      this.edgeBar = this.fullRigHost.querySelector('#edge-prog-bar');
      this.fullRigMounted = true;
      this.setProgress(this.lastProgress);
    } else if (this.petStyle === 'mini' && this.fullRigMounted) {
      this.fullRigHost.textContent = '';
      this.playShibaEl = null;
      this.playHeadEl = null;
      this.playBodyEl = null;
      this.playTailEl = null;
      this.playNotesEl = null;
      this.playEyeL = null;
      this.playEyeR = null;
      this.playEyeFurTop = null;
      this.playEyeFurBot = null;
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
      const effectiveTheme = isPreviewing ? this.previewThemeId! : this.themeId;
      const activeRig = resolveSkinRig(effectiveTheme);
      const eyeSpec = SKIN_EYE_MAP[effectiveTheme] || SKIN_EYE_MAP.dark;
      if (this.playHeadEl && this.playHeadEl.getAttribute('src') !== activeRig.head) {
        this.playHeadEl.setAttribute('src', activeRig.head);
      }
      if (this.playEyeL) {
        this.playEyeL.setAttribute('transform', `translate(${eyeSpec.lx} ${eyeSpec.ly})`);
      }
      if (this.playEyeR) {
        this.playEyeR.setAttribute('transform', `translate(${eyeSpec.rx} ${eyeSpec.ry})`);
      }
      if (this.playEyeFurTop) {
        this.playEyeFurTop.setAttribute('stop-color', eyeSpec.furTop);
      }
      if (this.playEyeFurBot) {
        this.playEyeFurBot.setAttribute('stop-color', eyeSpec.furBot);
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
    this.syncTimePeriod();
    this.syncBlinkLoop();
    this.syncActionLoop();
  }

  private syncTimePeriod(): void {
    const active =
      this.petStyle === 'full' &&
      this.easterEggsEnabled &&
      this.state !== 'edge-peek' &&
      !this.previewThemeId;
    if (!active) {
      this.timePeriod = 'normal';
      this.stage.dataset.timePeriod = 'normal';
      if (this.timeCheckTimer !== null) {
        window.clearInterval(this.timeCheckTimer);
        this.timeCheckTimer = null;
      }
      return;
    }

    const period = resolveTimePeriod(new Date().getHours());
    this.timePeriod = period;
    this.stage.dataset.timePeriod = period;

    if (this.timeCheckTimer === null) {
      this.timeCheckTimer = window.setInterval(() => {
        if (this.petStyle === 'full' && this.easterEggsEnabled) {
          this.syncTimePeriod();
        }
      }, 600_000);
    }
  }

  setEasterEggsEnabled(enabled: boolean): void {
    this.easterEggsEnabled = !!enabled;
    this.syncTimePeriod();
  }

  private canRunPlayAction(): boolean {
    return (
      this.petStyle === 'full' &&
      this.stage.dataset.display === 'playing' &&
      this.stage.dataset.preview !== '1'
    );
  }

  private clearActiveAction(): void {
    if (this.actionClearTimer !== null) {
      window.clearTimeout(this.actionClearTimer);
      this.actionClearTimer = null;
    }
    if (this.activeAction !== null) {
      this.activeAction = null;
      delete this.stage.dataset.action;
    }
  }

  private setEyesOpen(open: boolean): void {
    this.stage.classList.toggle('is-eyes-open', open);
  }

  private clearEyeTimers(): void {
    if (this.eyeDelayTimer !== null) {
      window.clearTimeout(this.eyeDelayTimer);
      this.eyeDelayTimer = null;
    }
    if (this.eyeCloseTimer !== null) {
      window.clearTimeout(this.eyeCloseTimer);
      this.eyeCloseTimer = null;
    }
    if (this.eyeBlinkMidTimer !== null) {
      window.clearTimeout(this.eyeBlinkMidTimer);
      this.eyeBlinkMidTimer = null;
    }
  }

  private openEyesFor(durationMs: number, withMidBlink = true): void {
    this.clearEyeTimers();
    if (!this.canRunPlayAction()) {
      this.setEyesOpen(false);
      return;
    }
    this.setEyesOpen(true);
    if (withMidBlink && durationMs >= 1600) {
      const midDelay = Math.round(durationMs * 0.52);
      this.eyeBlinkMidTimer = window.setTimeout(() => {
        this.eyeBlinkMidTimer = null;
        if (!this.canRunPlayAction()) return;
        this.setEyesOpen(false);
        this.eyeBlinkMidTimer = window.setTimeout(() => {
          this.eyeBlinkMidTimer = null;
          if (this.canRunPlayAction() && this.eyeCloseTimer !== null) {
            this.setEyesOpen(true);
          }
        }, 125);
      }, midDelay);
    }
    this.eyeCloseTimer = window.setTimeout(() => {
      this.eyeCloseTimer = null;
      this.setEyesOpen(false);
      if (this.canRunPlayAction() && this.eyeOpenTimer === null) {
        this.scheduleNextEyePeek();
      }
    }, durationMs);
  }

  private scheduleNextEyePeek(): void {
    if (this.eyeOpenTimer !== null) {
      window.clearTimeout(this.eyeOpenTimer);
      this.eyeOpenTimer = null;
    }
    if (!this.canRunPlayAction()) return;
    const delay = 7200 + Math.floor(Math.random() * 4800);
    this.eyeOpenTimer = window.setTimeout(() => {
      this.eyeOpenTimer = null;
      if (!this.canRunPlayAction()) return;
      if (this.activeAction === null) {
        this.openEyesFor(1800 + Math.floor(Math.random() * 1000), Math.random() < 0.55);
      } else {
        this.scheduleNextEyePeek();
      }
    }, delay);
  }

  private stopActionLoop(): void {
    if (this.actionTimer !== null) {
      window.clearTimeout(this.actionTimer);
      this.actionTimer = null;
    }
    if (this.eyeOpenTimer !== null) {
      window.clearTimeout(this.eyeOpenTimer);
      this.eyeOpenTimer = null;
    }
    this.clearEyeTimers();
    this.setEyesOpen(false);
    this.clearActiveAction();
  }

  private playActionByIndex(idx: number): void {
    const act = PLAY_ACTIONS[idx % PLAY_ACTIONS.length];
    this.clearActiveAction();
    this.clearEyeTimers();
    void this.stage.offsetWidth;
    this.lastActionIdx = idx % PLAY_ACTIONS.length;
    this.activeAction = act.name;
    this.stage.dataset.action = act.name;
    if (OPEN_EYE_ACTIONS.has(act.name)) {
      this.eyeDelayTimer = window.setTimeout(() => {
        this.eyeDelayTimer = null;
        if (this.activeAction === act.name && this.canRunPlayAction()) {
          this.openEyesFor(Math.max(1200, act.durationMs - 560), true);
        }
      }, 240);
    } else {
      this.setEyesOpen(false);
    }
    this.actionClearTimer = window.setTimeout(() => {
      this.actionClearTimer = null;
      this.activeAction = null;
      delete this.stage.dataset.action;
      if (this.canRunPlayAction()) {
        this.scheduleNextAction(false);
      }
    }, act.durationMs);
  }

  private scheduleNextAction(initial = false): void {
    if (this.actionTimer !== null) {
      window.clearTimeout(this.actionTimer);
      this.actionTimer = null;
    }
    if (!this.canRunPlayAction()) return;
    const delay = initial
      ? 2600 + Math.floor(Math.random() * 1400)
      : 5200 + Math.floor(Math.random() * 3400);
    this.actionTimer = window.setTimeout(() => {
      this.actionTimer = null;
      if (!this.canRunPlayAction()) return;
      let nextIdx: number;
      if (this.timePeriod === 'night' && this.easterEggsEnabled && Math.random() < 0.35) {
        nextIdx = PLAY_ACTIONS.findIndex((a) => a.name === 'act-yawn');
        if (nextIdx < 0) nextIdx = 0;
      } else if (initial && this.lastActionIdx === -1) {
        nextIdx = Math.random() < 0.65 ? 0 : Math.floor(Math.random() * PLAY_ACTIONS.length);
      } else {
        const candidates = PLAY_ACTIONS.map((_, i) => i).filter((i) => i !== this.lastActionIdx);
        nextIdx = candidates[Math.floor(Math.random() * candidates.length)];
      }
      this.playActionByIndex(nextIdx);
    }, delay);
  }

  private syncActionLoop(): void {
    if (!this.canRunPlayAction()) {
      this.stopActionLoop();
      return;
    }
    if (this.activeAction === null && this.actionTimer === null) {
      this.scheduleNextAction(true);
    }
    if (this.eyeOpenTimer === null && this.eyeCloseTimer === null && this.eyeDelayTimer === null) {
      this.scheduleNextEyePeek();
    }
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

  /** 右键“逗逗它”互动：大柴犬听歌态直接轮播下一套小剧场，其余态轮换 3 种俏皮反应 */
  triggerPoke(): void {
    if (this.canRunPlayAction()) {
      if (this.actionTimer !== null) {
        window.clearTimeout(this.actionTimer);
        this.actionTimer = null;
      }
      const nextIdx = (this.lastActionIdx + 1) % PLAY_ACTIONS.length;
      this.playActionByIndex(nextIdx);
      return;
    }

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

  /** 摸头互动：仅大柴犬形态且开启彩蛋时触发，带 2.8s 冷却 */
  triggerHeadRub(): boolean {
    if (this.petStyle !== 'full' || !this.easterEggsEnabled || this.state === 'edge-peek') {
      return false;
    }
    const now = Date.now();
    if (now - this.lastHeadRubAt < 2800) return false;
    this.lastHeadRubAt = now;

    if (this.canRunPlayAction()) {
      this.setEyesOpen(false);
    }
    this.stage.classList.remove('rp-head-rub');
    void this.stage.offsetWidth;
    this.stage.classList.add('rp-head-rub');

    if (this.pokeFxEl) {
      const rubSymbols = ['♥', '♡', '✦'] as const;
      const sym = rubSymbols[Math.floor(Math.random() * rubSymbols.length)];
      this.pokeFxEl.textContent = '';
      const pop = document.createElement('span');
      pop.className = 'pet-poke-pop';
      pop.textContent = sym;
      pop.style.color = sym === '✦' ? '#ffe082' : '#ff7eb3';
      this.pokeFxEl.appendChild(pop);
    }

    if (this.headRubTimer !== null) window.clearTimeout(this.headRubTimer);
    this.headRubTimer = window.setTimeout(() => {
      this.stage.classList.remove('rp-head-rub');
      if (this.pokeFxEl && this.pokeTimer === null) this.pokeFxEl.textContent = '';
      this.headRubTimer = null;
    }, 950);
    return true;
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

  /**
   * N7 实时频谱驱动（零外扩阴影；大柴犬严格仅缩放 .play-shiba 统一骨骼容器，禁给 .play-head 加负向 translateY）
   */
  setSpectrumEnergy(energy: { bass: number; mid: number; high: number } | null): void {
    if (!energy || this.stage.dataset.display !== 'playing' || this.stage.dataset.preview === '1') {
      if (this.stage.dataset.liveSpec) {
        delete this.stage.dataset.liveSpec;
      }
      if (this.miniBallEl) this.miniBallEl.style.transform = '';
      if (this.miniEqRects.length === 3) {
        this.miniEqRects.forEach((r) => {
          r.setAttribute('y', '13');
          r.setAttribute('height', '10');
        });
      }
      if (this.playShibaEl) this.playShibaEl.style.transform = '';
      if (this.playNotesEl) {
        this.playNotesEl.style.transform = '';
        this.playNotesEl.style.opacity = '';
      }
      return;
    }

    const bass = Math.min(1, Math.max(0, energy.bass || 0));
    const mid = Math.min(1, Math.max(0, energy.mid || 0));
    const high = Math.min(1, Math.max(0, energy.high || 0));
    this.stage.dataset.liveSpec = '1';

    if (this.petStyle === 'mini') {
      const vals = [bass, mid, high];
      if (this.miniEqRects.length === 3) {
        for (let i = 0; i < 3; i++) {
          const h = Math.max(3, Math.min(13, 3 + vals[i] * 10));
          const y = 18 - h / 2;
          this.miniEqRects[i].setAttribute('height', h.toFixed(1));
          this.miniEqRects[i].setAttribute('y', y.toFixed(1));
        }
      }
      if (this.miniBallEl) {
        this.miniBallEl.style.transform = `scale(${(1 + bass * 0.04).toFixed(3)})`;
      }
    } else if (this.petStyle === 'full') {
      if (this.playShibaEl && !this.activeAction) {
        const sx = 1 + bass * 0.045;
        const sy = 1 - bass * 0.032;
        this.playShibaEl.style.transform = `scale(${sx.toFixed(3)}, ${sy.toFixed(3)})`;
      } else if (this.playShibaEl && this.activeAction) {
        this.playShibaEl.style.transform = '';
      }
      if (this.playNotesEl) {
        this.playNotesEl.style.transform = `translateY(${(-high * 5).toFixed(1)}px)`;
        this.playNotesEl.style.opacity = (0.55 + mid * 0.45).toFixed(2);
      }
    }
  }
}
