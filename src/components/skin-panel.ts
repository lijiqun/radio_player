import { emit } from '@tauri-apps/api/event';
import type { ThemeMeta } from '../types/models';
import { THEMES, getThemeMeta } from '../utils/format';
import { ICON_PALETTE, ICON_X } from '../utils/icons';
import { showToast } from './toast';

import orbDark from '../assets/orbs/orb-dark.webp';
import orbObsidianGlass from '../assets/orbs/orb-obsidian-glass.webp';
import orbTeenageDeck from '../assets/orbs/orb-teenage-deck.webp';
import orbVinylHiFi from '../assets/orbs/orb-vinyl-hi-fi.webp';
import orbMatchaPaper from '../assets/orbs/orb-matcha-paper.webp';
import orbCyberCassette from '../assets/orbs/orb-cyber-cassette.webp';
import orbCrimsonNocturne from '../assets/orbs/orb-crimson-nocturne.webp';
import orbPorcelainMist from '../assets/orbs/orb-porcelain-mist.webp';
import orbInkStone from '../assets/orbs/orb-ink-stone.webp';
import orbEbonyGold from '../assets/orbs/orb-ebony-gold.webp';

const ORB_IMG_MAP: Record<string, string> = {
  dark: orbDark,
  'obsidian-glass': orbObsidianGlass,
  'teenage-deck': orbTeenageDeck,
  'vinyl-hi-fi': orbVinylHiFi,
  'matcha-paper': orbMatchaPaper,
  'cyber-cassette': orbCyberCassette,
  'crimson-nocturne': orbCrimsonNocturne,
  'porcelain-mist': orbPorcelainMist,
  'ink-stone': orbInkStone,
  'ebony-gold': orbEbonyGold,
};

export interface SkinPanelHandlers {
  onClose: () => void;
  onSelectTheme: (themeId: string) => void;
}

/**
 * 严格 300px × 116px 外观皮肤色盘弹窗：
 * 5×2 共 10 颗官方精绘 22px 材质色珠（无 Hex 文字行），悬停实时预览同步柴音音，退出自动还原
 */
export class SkinPanel {
  el: HTMLElement;
  private labelEl: HTMLElement;
  private hintEl: HTMLElement;
  private gridEl: HTMLElement;
  private currentTheme = 'dark';
  private previewThemeId: string | null = null;
  private handlers: SkinPanelHandlers;

  constructor(handlers: SkinPanelHandlers) {
    this.handlers = handlers;
    this.el = document.createElement('div');
    this.el.className = 'rp-card rp-skinpanel';
    this.el.innerHTML = `
      <div class="rp-phead">
        <span class="rp-ptitle">${ICON_PALETTE}<span class="rp-skinlabel"></span></span>
        <span class="rp-skinhint"></span>
        <button class="rp-btn rp-skclose" title="关闭">${ICON_X}</button>
      </div>
      <div class="rp-swatchgrid"></div>
    `;
    this.labelEl = this.el.querySelector('.rp-skinlabel')!;
    this.hintEl = this.el.querySelector('.rp-skinhint')!;
    this.gridEl = this.el.querySelector('.rp-swatchgrid')!;

    this.el.querySelector('.rp-skclose')!.addEventListener('click', () => {
      this.clearPreview();
      this.handlers.onClose();
    });
    this.gridEl.addEventListener('mouseleave', () => this.clearPreview());
    this.renderOrbs();
  }

  private renderOrbs(): void {
    this.gridEl.textContent = '';
    THEMES.forEach((t: ThemeMeta) => {
      const orb = document.createElement('button');
      orb.type = 'button';
      orb.className = 'rp-orb' + (t.id === this.currentTheme ? ' rp-cur' : '');
      orb.dataset.themeId = t.id;
      orb.setAttribute('aria-label', t.name);
      orb.title = t.name;
      const orbSrc = ORB_IMG_MAP[t.id];
      if (orbSrc) {
        const img = document.createElement('img');
        img.className = 'rp-orb-img';
        img.src = orbSrc;
        img.alt = t.name;
        img.draggable = false;
        orb.appendChild(img);
      } else {
        orb.style.background = t.orb;
      }
      orb.addEventListener('mouseenter', () => this.preview(t.id));
      orb.addEventListener('focus', () => this.preview(t.id));
      orb.addEventListener('click', () => {
        const changed = t.id !== this.currentTheme;
        this.previewThemeId = null;
        this.currentTheme = t.id;
        this.syncHeader(t.id, false);
        this.syncSelection();
        this.handlers.onSelectTheme(t.id);
        if (changed) showToast(`已应用皮肤：${t.name}`, 'success');
      });
      this.gridEl.appendChild(orb);
    });
    this.syncHeader(this.currentTheme, false);
  }

  private syncHeader(id: string, isPreview: boolean): void {
    const meta = getThemeMeta(id);
    this.labelEl.textContent = meta.name;
    this.hintEl.textContent = isPreview && meta.id !== this.currentTheme ? '预览' : '';
  }

  private preview(id: string): void {
    this.previewThemeId = id;
    document.documentElement.dataset.ytjTheme = id;
    this.syncHeader(id, true);
    void emit('theme:preview', id);
  }

  clearPreview(): void {
    if (this.previewThemeId === null) return;
    this.previewThemeId = null;
    document.documentElement.dataset.ytjTheme = this.currentTheme;
    this.syncHeader(this.currentTheme, false);
    void emit('theme:restore-preview', {});
  }

  syncSelection(): void {
    this.gridEl.querySelectorAll<HTMLButtonElement>('.rp-orb').forEach((orb) => {
      orb.classList.toggle('rp-cur', orb.dataset.themeId === this.currentTheme);
    });
    if (this.previewThemeId === null) this.syncHeader(this.currentTheme, false);
  }

  setCurrentTheme(id: string): void {
    this.currentTheme = getThemeMeta(id).id;
    this.previewThemeId = null;
    this.syncSelection();
  }
}
