import type { AmbientRuntimeState, AmbientTrackId } from '../types/models';
import {
  AMBIENT_PRESETS,
  clampPercent,
  DEFAULT_AMBIENT_SETTINGS,
} from '../utils/ambient-spectrum';
import {
  ICON_FIRE,
  ICON_RAIN,
  ICON_VINYL,
  ICON_WIND,
  ICON_X,
} from '../utils/icons';

export interface AmbientPanelHandlers {
  onClose: () => void;
  onUpdate: (partial: Partial<AmbientRuntimeState>) => void;
}

const TRACK_META: ReadonlyArray<{
  id: AmbientTrackId;
  name: string;
  desc: string;
  icon: string;
}> = [
  { id: 'rain', name: '细雨', desc: '柔和雨幕', icon: ICON_RAIN },
  { id: 'wind', name: '海浪林风', desc: '9s 潮汐呼吸', icon: ICON_WIND },
  { id: 'fire', name: '壁炉柴火', desc: '暖炉噼啪', icon: ICON_FIRE },
  { id: 'vinyl', name: '黑胶炒豆', desc: '复古唱针', icon: ICON_VINYL },
];

export class AmbientPanel {
  el: HTMLElement;
  private statusPillEl: HTMLElement;
  private statusTextEl: HTMLElement;
  private muteBtn: HTMLButtonElement;
  private masterRangeEl: HTMLInputElement;
  private masterValEl: HTMLElement;
  private trackRanges = new Map<AmbientTrackId, HTMLInputElement>();
  private trackVals = new Map<AmbientTrackId, HTMLElement>();
  private handlers: AmbientPanelHandlers;
  private current: AmbientRuntimeState = {
    ...DEFAULT_AMBIENT_SETTINGS,
    enabled: false,
    running: false,
  };

  constructor(handlers: AmbientPanelHandlers) {
    this.handlers = handlers;
    this.el = document.createElement('div');
    this.el.className = 'rp-card rp-amb-card';
    this.el.innerHTML = `
      <div class="rp-phead">
        <span class="rp-amb-head-title">氛围声景</span>
        <span class="rp-ctx-pill"><i></i><span class="rp-ctx-tx">待机休眠</span></span>
        <span class="rp-spacer"></span>
        <button class="rp-mini-btn rp-amb-mute" type="button">静音</button>
        <button class="rp-btn rp-amb-close" type="button" title="关闭">${ICON_X}</button>
      </div>
      <div class="rp-amb-presets">
        ${AMBIENT_PRESETS.map(
          (p) => `<button class="rp-mini-btn rp-amb-preset" data-preset="${p.id}" type="button">${p.name}</button>`
        ).join('')}
        <span class="rp-spacer"></span>
        <button class="rp-mini-btn rp-amb-zero" type="button">归零</button>
      </div>
      <div class="rp-amb-tracks"></div>
      <div class="rp-amb-master">
        <span>主混音音量</span>
        <input class="rp-amb-range rp-amb-master-in" type="range" min="0" max="100" value="72" />
        <span class="rp-amb-val rp-amb-master-val">72%</span>
      </div>
      <div class="rp-amb-note">纯 Web Audio 实时合成（零音频打包体积）；全部归零或静音自动休眠，支持与任意音源混播或待机独享。</div>
    `;

    this.statusPillEl = this.el.querySelector('.rp-ctx-pill')!;
    this.statusTextEl = this.el.querySelector('.rp-ctx-tx')!;
    this.muteBtn = this.el.querySelector('.rp-amb-mute')!;
    this.masterRangeEl = this.el.querySelector('.rp-amb-master-in')!;
    this.masterValEl = this.el.querySelector('.rp-amb-master-val')!;

    const tracksWrap = this.el.querySelector('.rp-amb-tracks')!;
    for (const meta of TRACK_META) {
      const row = document.createElement('div');
      row.className = 'rp-amb-row';
      row.innerHTML = `
        <span class="rp-amb-ico">${meta.icon}</span>
        <div class="rp-amb-meta">
          <div class="rp-amb-name">${meta.name}</div>
          <div class="rp-amb-desc">${meta.desc}</div>
        </div>
        <input class="rp-amb-range" type="range" min="0" max="100" value="0" />
        <span class="rp-amb-val">0%</span>
      `;
      const range = row.querySelector('input')!;
      const valEl = row.querySelector<HTMLElement>('.rp-amb-val')!;
      range.addEventListener('input', () => {
        const v = clampPercent(Number(range.value));
        valEl.textContent = `${v}%`;
        this.handlers.onUpdate({
          [meta.id]: v,
          enabled: true,
          muted: v > 0 ? false : this.current.muted,
        });
      });
      this.trackRanges.set(meta.id, range);
      this.trackVals.set(meta.id, valEl);
      tracksWrap.appendChild(row);
    }

    this.el.querySelector('.rp-amb-close')!.addEventListener('click', () => this.handlers.onClose());
    this.muteBtn.addEventListener('click', () => {
      const nextMuted = !this.current.muted;
      this.handlers.onUpdate({ muted: nextMuted, enabled: !nextMuted });
    });
    this.el.querySelector('.rp-amb-zero')!.addEventListener('click', () => {
      this.handlers.onUpdate({ rain: 0, wind: 0, fire: 0, vinyl: 0, enabled: false });
    });
    this.el.querySelectorAll<HTMLButtonElement>('.rp-amb-preset').forEach((btn) => {
      btn.addEventListener('click', () => {
        const preset = AMBIENT_PRESETS.find((p) => p.id === btn.dataset.preset);
        if (!preset) return;
        this.handlers.onUpdate({
          ...preset.values,
          muted: false,
          enabled: true,
        });
      });
    });
    this.masterRangeEl.addEventListener('input', () => {
      const v = clampPercent(Number(this.masterRangeEl.value));
      this.masterValEl.textContent = `${v}%`;
      this.handlers.onUpdate({ master: v });
    });
  }

  render(st: AmbientRuntimeState): void {
    this.current = { ...st };
    this.statusPillEl.classList.toggle('running', !!st.running);
    this.statusTextEl.textContent = st.running ? '混音中' : '待机休眠';

    this.muteBtn.classList.toggle('rp-active', !!st.muted);
    this.muteBtn.textContent = st.muted ? '已静音' : '静音';

    this.masterRangeEl.value = String(clampPercent(st.master));
    this.masterValEl.textContent = `${clampPercent(st.master)}%`;

    for (const meta of TRACK_META) {
      const v = clampPercent(st[meta.id]);
      const range = this.trackRanges.get(meta.id);
      const valEl = this.trackVals.get(meta.id);
      if (range) range.value = String(v);
      if (valEl) valEl.textContent = `${v}%`;
    }
  }
}
