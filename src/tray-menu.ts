import './styles/themes.css';
import './styles/tray-menu.css';
import pkg from '../package.json';
import { listen } from '@tauri-apps/api/event';
import icon01Img from './assets/tray-icons/icon-01.png';
import icon04Img from './assets/tray-icons/icon-04.png';
import icon10Img from './assets/tray-icons/icon-10.png';
import { ipc } from './services/ipc';
import type { PersistedState, PetStyle, PlaybackSnapshot, TrayIconId } from './types/models';
import {
  ICON_NEXT,
  ICON_PAUSE,
  ICON_PLAY,
  ICON_SEARCH,
  ICON_SLIDERS,
} from './utils/icons';

const ICON_EYE =
  '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>';
const ICON_EYE_OFF =
  '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94"/><path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19"/><path d="M14.12 14.12a3 3 0 1 1-4.24-4.24"/><line x1="1" y1="1" x2="23" y2="23"/></svg>';
const ICON_PANEL =
  '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2"/><line x1="3" y1="10" x2="21" y2="10"/></svg>';
const ICON_RESET =
  '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="7"/><line x1="12" y1="2" x2="12" y2="5"/><line x1="12" y1="19" x2="12" y2="22"/><line x1="2" y1="12" x2="5" y2="12"/><line x1="19" y1="12" x2="22" y2="12"/></svg>';
const ICON_USER =
  '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>';
const ICON_FOLDER =
  '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg>';
const ICON_LOGOUT =
  '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" y1="12" x2="9" y2="12"/></svg>';
const ICON_PET_SWAP =
  '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="8"/><path d="M12 8v8M8 12h8"/></svg>';
const ICON_GRID =
  '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/></svg>';
const ICON_TRAY =
  '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="4" width="20" height="16" rx="2"/><line x1="2" y1="15" x2="22" y2="15"/><circle cx="17.5" cy="17.5" r="1" fill="currentColor" stroke="none"/></svg>';

interface TrayMenuOpenPayload {
  caretX: number;
  caretPos: 'bottom' | 'top';
  petVisible: boolean;
  autostart?: boolean;
  playing?: boolean;
  theme?: string;
  trayIcon?: string;
  showTrayIcon?: boolean;
  petStyle?: string;
}

const initParams = new URLSearchParams(window.location.search);
let activeTheme = 'dark';
let petVisible = initParams.get('petVisible') !== '0';
let showTrayIcon = initParams.get('showTray') === '1';
let autostart = false;
let playing = false;
let activeTrayIcon: TrayIconId = '10';
let activePetStyle: PetStyle = 'mini';
let caretX = Number(initParams.get('caretX')) || 142;
let caretPos: 'bottom' | 'top' = initParams.get('caretPos') === 'top' ? 'top' : 'bottom';

let rootEl: HTMLElement | null = null;
let cardEl: HTMLElement | null = null;
let petIconEl: HTMLElement | null = null;
let petStyleBadgeEl: HTMLElement | null = null;
let playIconEl: HTMLElement | null = null;
let traySwitchEl: HTMLElement | null = null;
let switchEl: HTMLElement | null = null;

function normalizeTrayIcon(id?: string): TrayIconId {
  return id === '01' || id === '04' ? id : '10';
}

function normalizePetStyle(s?: string): PetStyle {
  return s === 'full' ? 'full' : 'mini';
}

function applyTheme(id: string): void {
  document.documentElement.dataset.ytjTheme = id || 'dark';
}

function syncDynamicUi(): void {
  if (rootEl) {
    rootEl.dataset.caretPos = caretPos;
    rootEl.querySelectorAll<HTMLButtonElement>('[data-tray-icon]').forEach((btn) => {
      btn.classList.toggle('is-active', btn.dataset.trayIcon === activeTrayIcon);
    });
  }
  if (cardEl) {
    const clamped = Math.max(20, Math.min(264, Math.round(caretX)));
    cardEl.style.setProperty('--caret-x', `${clamped}px`);
  }
  if (petIconEl) {
    petIconEl.innerHTML = petVisible ? ICON_EYE_OFF : ICON_EYE;
  }
  if (petStyleBadgeEl) {
    petStyleBadgeEl.textContent = activePetStyle === 'full' ? '大柴犬' : '小图标';
  }
  if (playIconEl) {
    playIconEl.innerHTML = playing ? ICON_PAUSE : ICON_PLAY;
  }
  if (traySwitchEl) {
    traySwitchEl.classList.toggle('is-on', showTrayIcon);
    const trayBtn = rootEl?.querySelector<HTMLButtonElement>('[data-action="toggle_tray_visible"]');
    trayBtn?.setAttribute('aria-checked', showTrayIcon ? 'true' : 'false');
  }
  if (switchEl) {
    switchEl.classList.toggle('is-on', autostart);
  }
}

function render(): void {
  rootEl = document.getElementById('tray-menu-app');
  if (!rootEl) return;

  rootEl.innerHTML = `
    <div class="tm-card" role="menu">
      <div class="tm-header">
        <span class="tm-brand">柴音音</span>
        <span class="tm-ver">v${pkg.version}</span>
      </div>
      <div class="tm-sep" role="separator"></div>
      <div class="tm-group">
        <button class="tm-item" type="button" data-action="toggle_pet" role="menuitem" title="快捷键 Alt+P 轮切：大柴犬 → 小图标 → 隐藏 → 显示">
          <span class="tm-ico" id="tm-ico-pet">${petVisible ? ICON_EYE_OFF : ICON_EYE}</span>
          <span class="tm-label">显示/隐藏桌面宠物</span>
          <span class="tm-kbd">Alt+P</span>
        </button>
        <button class="tm-item" type="button" data-action="toggle_tray_visible" role="menuitemcheckbox" aria-checked="${showTrayIcon ? 'true' : 'false'}">
          <span class="tm-ico">${ICON_TRAY}</span>
          <span class="tm-label">显示通知栏图标</span>
          <span class="tm-switch${showTrayIcon ? ' is-on' : ''}" id="tm-switch-tray"><span class="tm-knob"></span></span>
        </button>
        <button class="tm-item" type="button" data-action="toggle_pet_style" role="menuitem" title="快捷键 Alt+P 轮切：大柴犬 → 小图标 → 隐藏 → 显示">
          <span class="tm-ico">${ICON_PET_SWAP}</span>
          <span class="tm-label">切换宠物形态</span>
          <span class="tm-badge" id="tm-pet-style-badge">${activePetStyle === 'full' ? '大柴犬' : '小图标'}</span>
        </button>
        <div class="tm-icon-row">
          <span class="tm-ico">${ICON_GRID}</span>
          <span class="tm-label">图标样式</span>
          <div class="tm-icon-picker">
            <button class="tm-icon-opt" type="button" data-tray-icon="10" data-action="set_tray_icon:10" title="萌柴徽章（默认）">
              <img src="${icon10Img}" alt="萌柴徽章" />
            </button>
            <button class="tm-icon-opt" type="button" data-tray-icon="01" data-action="set_tray_icon:01" title="耳机柴头">
              <img src="${icon01Img}" alt="耳机柴头" />
            </button>
            <button class="tm-icon-opt" type="button" data-tray-icon="04" data-action="set_tray_icon:04" title="播放柴徽">
              <img src="${icon04Img}" alt="播放柴徽" />
            </button>
          </div>
        </div>
        <button class="tm-item" type="button" data-action="open_search" role="menuitem">
          <span class="tm-ico">${ICON_SEARCH}</span>
          <span class="tm-label">唤起搜索面板</span>
        </button>
        <button class="tm-item" type="button" data-action="toggle_panel" role="menuitem">
          <span class="tm-ico">${ICON_PANEL}</span>
          <span class="tm-label">打开 / 收起主面板</span>
          <span class="tm-kbd">Ctrl+Alt+M</span>
        </button>
        <button class="tm-item" type="button" data-action="reset_pet" role="menuitem">
          <span class="tm-ico">${ICON_RESET}</span>
          <span class="tm-label">重置桌宠位置</span>
        </button>
      </div>

      <div class="tm-sep" role="separator"></div>

      <div class="tm-group">
        <button class="tm-item" type="button" data-action="play_pause" role="menuitem">
          <span class="tm-ico" id="tm-ico-play">${playing ? ICON_PAUSE : ICON_PLAY}</span>
          <span class="tm-label">播放 / 暂停</span>
          <span class="tm-kbd">Ctrl+Alt+Space</span>
        </button>
        <button class="tm-item" type="button" data-action="next_episode" role="menuitem">
          <span class="tm-ico">${ICON_NEXT}</span>
          <span class="tm-label">选集下一集</span>
          <span class="tm-kbd">Ctrl+Alt+N</span>
        </button>
        <button class="tm-item" type="button" data-action="next_track" role="menuitem">
          <span class="tm-ico">${ICON_NEXT}</span>
          <span class="tm-label">下一曲</span>
        </button>
      </div>

      <div class="tm-sep" role="separator"></div>

      <div class="tm-group">
        <button class="tm-item" type="button" data-action="proxy_settings" role="menuitem">
          <span class="tm-ico">${ICON_SLIDERS}</span>
          <span class="tm-label">网络代理与设置</span>
        </button>
        <button class="tm-item" type="button" data-action="bilibili_login" role="menuitem">
          <span class="tm-ico">${ICON_USER}</span>
          <span class="tm-label">登录哔哩哔哩账号</span>
        </button>
        <button class="tm-item" type="button" data-action="youtube_login" role="menuitem">
          <span class="tm-ico">${ICON_USER}</span>
          <span class="tm-label">登录 YouTube 账号</span>
        </button>
        <button class="tm-item" type="button" data-action="open_data_dir" role="menuitem">
          <span class="tm-ico">${ICON_FOLDER}</span>
          <span class="tm-label">打开诊断日志目录</span>
        </button>
      </div>

      <div class="tm-sep" role="separator"></div>

      <div class="tm-footer">
        <button class="tm-foot-btn" type="button" data-action="toggle_autostart" role="menuitemcheckbox" aria-checked="${autostart ? 'true' : 'false'}">
          <span class="tm-switch${autostart ? ' is-on' : ''}" id="tm-switch-autostart"><span class="tm-knob"></span></span>
          <span>开机自启</span>
        </button>
        <span class="tm-vsep" aria-hidden="true"></span>
        <button class="tm-foot-btn tm-quit" type="button" data-action="quit" role="menuitem">
          <span class="tm-ico">${ICON_LOGOUT}</span>
          <span>退出柴音音</span>
        </button>
      </div>

      <div class="tm-caret" aria-hidden="true"></div>
    </div>
  `;

  cardEl = rootEl.querySelector('.tm-card');
  petIconEl = rootEl.querySelector('#tm-ico-pet');
  petStyleBadgeEl = rootEl.querySelector('#tm-pet-style-badge');
  playIconEl = rootEl.querySelector('#tm-ico-play');
  traySwitchEl = rootEl.querySelector('#tm-switch-tray');
  switchEl = rootEl.querySelector('#tm-switch-autostart');

  rootEl.querySelectorAll<HTMLButtonElement>('[data-action]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const action = btn.dataset.action || '';
      if (!action) return;
      if (action === 'toggle_autostart') {
        autostart = !autostart;
        btn.setAttribute('aria-checked', autostart ? 'true' : 'false');
        syncDynamicUi();
      } else if (action === 'toggle_tray_visible') {
        showTrayIcon = !showTrayIcon;
        btn.setAttribute('aria-checked', showTrayIcon ? 'true' : 'false');
        syncDynamicUi();
      } else if (action === 'toggle_pet_style') {
        activePetStyle = activePetStyle === 'full' ? 'mini' : 'full';
        syncDynamicUi();
      } else if (action.startsWith('set_tray_icon:')) {
        activeTrayIcon = normalizeTrayIcon(action.slice('set_tray_icon:'.length));
        syncDynamicUi();
      }
      void ipc.trayMenuAction(action);
    });
  });

  syncDynamicUi();
}

document.addEventListener('contextmenu', (e) => {
  e.preventDefault();
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    e.preventDefault();
    void ipc.hideTrayMenu();
  }
});

async function bootstrap(): Promise<void> {
  applyTheme(activeTheme);
  render();

  await listen<TrayMenuOpenPayload>('tray-menu:open', (ev) => {
    const p = ev.payload;
    if (!p) return;
    if (typeof p.caretX === 'number') caretX = p.caretX;
    if (p.caretPos === 'top' || p.caretPos === 'bottom') caretPos = p.caretPos;
    if (typeof p.petVisible === 'boolean') petVisible = p.petVisible;
    if (typeof p.autostart === 'boolean') {
      autostart = p.autostart;
      const autoBtn = rootEl?.querySelector<HTMLButtonElement>('[data-action="toggle_autostart"]');
      autoBtn?.setAttribute('aria-checked', autostart ? 'true' : 'false');
    }
    if (typeof p.playing === 'boolean') playing = p.playing;
    if (typeof p.trayIcon === 'string') activeTrayIcon = normalizeTrayIcon(p.trayIcon);
    if (typeof p.showTrayIcon === 'boolean') showTrayIcon = p.showTrayIcon;
    if (typeof p.petStyle === 'string') activePetStyle = normalizePetStyle(p.petStyle);
    if (typeof p.theme === 'string' && p.theme) {
      activeTheme = p.theme;
      applyTheme(activeTheme);
    }
    syncDynamicUi();
  });

  await listen<boolean>('tray-menu:autostart-changed', (ev) => {
    autostart = !!ev.payload;
    const autoBtn = rootEl?.querySelector<HTMLButtonElement>('[data-action="toggle_autostart"]');
    autoBtn?.setAttribute('aria-checked', autostart ? 'true' : 'false');
    syncDynamicUi();
  });

  await listen<string>('tray:icon-changed', (ev) => {
    activeTrayIcon = normalizeTrayIcon(ev.payload);
    syncDynamicUi();
  });

  await listen<boolean>('tray:visibility-changed', (ev) => {
    showTrayIcon = !!ev.payload;
    syncDynamicUi();
  });

  await listen<string>('pet:style-changed', (ev) => {
    activePetStyle = normalizePetStyle(ev.payload);
    syncDynamicUi();
  });

  await listen<boolean>('pet:visibility-changed', (ev) => {
    petVisible = !!ev.payload;
    syncDynamicUi();
  });

  await listen<PlaybackSnapshot>('player:snapshot', (ev) => {
    const nextPlaying = ev.payload?.status === 'playing';
    if (nextPlaying !== playing) {
      playing = nextPlaying;
      syncDynamicUi();
    }
  });

  await listen<string>('theme:preview', (ev) => {
    if (ev.payload) applyTheme(ev.payload);
  });

  await listen<string>('theme:changed', (ev) => {
    if (ev.payload) {
      activeTheme = ev.payload;
      applyTheme(activeTheme);
    }
  });

  await listen('theme:restore-preview', () => {
    applyTheme(activeTheme);
  });

  await listen<PersistedState>('state:reloaded', (ev) => {
    if (ev.payload?.settings) {
      activeTheme = ev.payload.settings.theme || 'dark';
      autostart = !!ev.payload.settings.autostart;
      activeTrayIcon = normalizeTrayIcon(ev.payload.settings.trayIcon);
      showTrayIcon = !!ev.payload.settings.showTrayIcon;
      activePetStyle = normalizePetStyle(ev.payload.settings.petStyle);
      applyTheme(activeTheme);
      syncDynamicUi();
    }
  });

  try {
    const boot = await ipc.getBootstrapState();
    activeTheme = boot.state.settings.theme || 'dark';
    autostart = !!boot.state.settings.autostart;
    activeTrayIcon = normalizeTrayIcon(boot.state.settings.trayIcon);
    showTrayIcon = !!boot.state.settings.showTrayIcon;
    activePetStyle = normalizePetStyle(boot.state.settings.petStyle);
    applyTheme(activeTheme);
  } catch {
    // ignore
  }

  try {
    const snap = await ipc.getPlaybackSnapshot();
    playing = snap.status === 'playing';
  } catch {
    // ignore
  }

  syncDynamicUi();
}

void bootstrap();
