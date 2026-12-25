import type { AmbientRuntimeState, AmbientSettings, AmbientTrackId } from '../types/models';
import {
  clampPercent,
  DEFAULT_AMBIENT_SETTINGS,
  isAmbientAudible,
} from '../utils/ambient-spectrum';

const RAMP_SEC = 0.16;
const SUSPEND_DELAY_MS = 220;

/**
 * 零音频资源程序化氛围白噪音合成引擎（运行于常驻 pet 窗口）：
 * - 细雨 / 海浪林风 / 壁炉柴火 / 黑胶炒豆 4 轨独立增益；
 * - 全部滑条归零或静音时立即淡出并 suspend() AudioContext，闲置 CPU 接近 0%。
 */
export class AmbientAudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private trackGains: Partial<Record<AmbientTrackId, GainNode>> = {};
  private suspendTimer: number | null = null;
  private failed = false;
  private state: AmbientRuntimeState = {
    ...DEFAULT_AMBIENT_SETTINGS,
    enabled: false,
    running: false,
  };

  constructor(initial?: Partial<AmbientSettings>) {
    if (initial) {
      this.state.rain = clampPercent(initial.rain ?? 0);
      this.state.wind = clampPercent(initial.wind ?? 0);
      this.state.fire = clampPercent(initial.fire ?? 0);
      this.state.vinyl = clampPercent(initial.vinyl ?? 0);
      this.state.master = clampPercent(initial.master ?? DEFAULT_AMBIENT_SETTINGS.master);
      this.state.muted = !!initial.muted;
    }
  }

  getState(): AmbientRuntimeState {
    return { ...this.state };
  }

  getSettings(): AmbientSettings {
    return {
      rain: this.state.rain,
      wind: this.state.wind,
      fire: this.state.fire,
      vinyl: this.state.vinyl,
      master: this.state.master,
      muted: this.state.muted,
    };
  }

  private createNoiseBuffer(
    ctx: AudioContext,
    kind: 'pink' | 'brown' | 'crackle' | 'vinyl'
  ): AudioBuffer {
    const len = ctx.sampleRate * 3;
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);

    if (kind === 'pink') {
      let b0 = 0;
      let b1 = 0;
      let b2 = 0;
      let b3 = 0;
      let b4 = 0;
      let b5 = 0;
      let b6 = 0;
      for (let i = 0; i < len; i++) {
        const w = Math.random() * 2 - 1;
        b0 = 0.99886 * b0 + w * 0.0555179;
        b1 = 0.99332 * b1 + w * 0.0750759;
        b2 = 0.969 * b2 + w * 0.153852;
        b3 = 0.8665 * b3 + w * 0.3104856;
        b4 = 0.55 * b4 + w * 0.5329522;
        b5 = -0.7616 * b5 - w * 0.016898;
        data[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.05;
        b6 = w * 0.115926;
      }
    } else if (kind === 'brown') {
      let last = 0;
      for (let i = 0; i < len; i++) {
        const w = Math.random() * 2 - 1;
        data[i] = (last + 0.02 * w) / 1.02;
        last = data[i];
        data[i] *= 1.8;
      }
    } else if (kind === 'crackle') {
      for (let i = 0; i < len; i++) {
        const r = Math.random();
        if (r > 0.99925) data[i] = (Math.random() * 2 - 1) * 0.95;
        else if (r > 0.9985) data[i] = (Math.random() * 2 - 1) * 0.35;
        else data[i] = 0;
      }
    } else {
      for (let i = 0; i < len; i++) {
        const r = Math.random();
        const dust = (r * 2 - 1) * 0.018;
        data[i] = r > 0.99945 ? (Math.random() * 2 - 1) * 0.65 : dust;
      }
    }

    return buf;
  }

  private ensureContext(): AudioContext | null {
    if (this.failed) return null;
    if (this.ctx) return this.ctx;
    try {
      const Ctx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctx) {
        this.failed = true;
        return null;
      }
      const ctx = new Ctx();
      const master = ctx.createGain();
      master.gain.value = 0;
      master.connect(ctx.destination);

      const loopSrc = (buf: AudioBuffer) => {
        const src = ctx.createBufferSource();
        src.buffer = buf;
        src.loop = true;
        src.start();
        return src;
      };

      // 1. 细雨：粉噪 + 低通柔和 + 高架抑制刺耳
      const rainGain = ctx.createGain();
      rainGain.gain.value = 0;
      const rainLp = ctx.createBiquadFilter();
      rainLp.type = 'lowpass';
      rainLp.frequency.value = 1350;
      const rainHs = ctx.createBiquadFilter();
      rainHs.type = 'highshelf';
      rainHs.frequency.value = 3200;
      rainHs.gain.value = -3;
      loopSrc(this.createNoiseBuffer(ctx, 'pink'))
        .connect(rainLp)
        .connect(rainHs)
        .connect(rainGain)
        .connect(master);

      // 2. 海浪林风：棕噪 + 低通 + 0.11Hz 慢呼吸 LFO
      const windGain = ctx.createGain();
      windGain.gain.value = 0;
      const windLp = ctx.createBiquadFilter();
      windLp.type = 'lowpass';
      windLp.frequency.value = 460;
      windLp.Q.value = 1.2;
      const lfo = ctx.createOscillator();
      const lfoGain = ctx.createGain();
      lfo.frequency.value = 0.11;
      lfoGain.gain.value = 260;
      lfo.connect(lfoGain).connect(windLp.frequency);
      lfo.start();
      loopSrc(this.createNoiseBuffer(ctx, 'brown'))
        .connect(windLp)
        .connect(windGain)
        .connect(master);

      // 3. 壁炉柴火：低频轰鸣 + 稀疏柴火噼啪
      const fireGain = ctx.createGain();
      fireGain.gain.value = 0;
      const fireLp = ctx.createBiquadFilter();
      fireLp.type = 'lowpass';
      fireLp.frequency.value = 150;
      const fireBp = ctx.createBiquadFilter();
      fireBp.type = 'bandpass';
      fireBp.frequency.value = 2300;
      fireBp.Q.value = 1.8;
      const fireSub = ctx.createGain();
      fireSub.gain.value = 0.45;
      const firePop = ctx.createGain();
      firePop.gain.value = 0.55;
      loopSrc(this.createNoiseBuffer(ctx, 'brown'))
        .connect(fireLp)
        .connect(fireSub)
        .connect(fireGain);
      loopSrc(this.createNoiseBuffer(ctx, 'crackle'))
        .connect(fireBp)
        .connect(firePop)
        .connect(fireGain);
      fireGain.connect(master);

      // 4. 黑胶炒豆：细腻底噪 + 稀疏静电轻响
      const vinylGain = ctx.createGain();
      vinylGain.gain.value = 0;
      const vinylHp = ctx.createBiquadFilter();
      vinylHp.type = 'highpass';
      vinylHp.frequency.value = 1800;
      loopSrc(this.createNoiseBuffer(ctx, 'vinyl'))
        .connect(vinylHp)
        .connect(vinylGain)
        .connect(master);

      this.ctx = ctx;
      this.masterGain = master;
      this.trackGains = {
        rain: rainGain,
        wind: windGain,
        fire: fireGain,
        vinyl: vinylGain,
      };
      return ctx;
    } catch {
      this.failed = true;
      return null;
    }
  }

  applyState(next: Partial<AmbientRuntimeState>): AmbientRuntimeState {
    if (next.rain !== undefined) this.state.rain = clampPercent(next.rain);
    if (next.wind !== undefined) this.state.wind = clampPercent(next.wind);
    if (next.fire !== undefined) this.state.fire = clampPercent(next.fire);
    if (next.vinyl !== undefined) this.state.vinyl = clampPercent(next.vinyl);
    if (next.master !== undefined) this.state.master = clampPercent(next.master);
    if (next.muted !== undefined) this.state.muted = !!next.muted;
    if (next.enabled !== undefined) this.state.enabled = !!next.enabled;

    const audible = isAmbientAudible(this.state);
    this.state.running = audible && !this.failed;

    if (this.suspendTimer !== null) {
      window.clearTimeout(this.suspendTimer);
      this.suspendTimer = null;
    }

    const ctx = audible ? this.ensureContext() : this.ctx;
    if (!ctx || !this.masterGain) {
      this.state.running = false;
      return this.getState();
    }

    const now = ctx.currentTime;
    const masterTarget = this.state.enabled && !this.state.muted ? this.state.master / 100 : 0;
    this.masterGain.gain.cancelScheduledValues(now);
    this.masterGain.gain.setValueAtTime(this.masterGain.gain.value, now);
    this.masterGain.gain.linearRampToValueAtTime(masterTarget, now + RAMP_SEC);

    (['rain', 'wind', 'fire', 'vinyl'] as AmbientTrackId[]).forEach((id) => {
      const g = this.trackGains[id];
      if (!g) return;
      const target =
        this.state.enabled && !this.state.muted ? (this.state[id] / 100) * 0.85 : 0;
      g.gain.cancelScheduledValues(now);
      g.gain.setValueAtTime(g.gain.value, now);
      g.gain.linearRampToValueAtTime(target, now + RAMP_SEC);
    });

    if (audible) {
      if (ctx.state === 'suspended') {
        void ctx.resume().catch(() => {});
      }
    } else if (ctx.state === 'running') {
      this.suspendTimer = window.setTimeout(() => {
        this.suspendTimer = null;
        if (!isAmbientAudible(this.state) && this.ctx && this.ctx.state === 'running') {
          void this.ctx.suspend().catch(() => {});
        }
      }, SUSPEND_DELAY_MS);
    }

    return this.getState();
  }

  dispose(): void {
    if (this.suspendTimer !== null) {
      window.clearTimeout(this.suspendTimer);
      this.suspendTimer = null;
    }
    if (this.ctx) {
      void this.ctx.close().catch(() => {});
      this.ctx = null;
    }
    this.masterGain = null;
    this.trackGains = {};
    this.state.running = false;
  }
}
