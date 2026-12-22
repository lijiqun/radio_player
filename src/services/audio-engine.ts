import { listen } from '@tauri-apps/api/event';
import { ipc } from './ipc';
import type { ActiveEngine, PlaybackStatus } from '../types/models';

export interface EngineCallbacks {
  onStatus: (status: PlaybackStatus) => void;
  onProgress: (currentTime: number, duration: number) => void;
  onMeta: (videoId: string, title: string, channel: string, duration: number) => void;
  onEnded: () => void;
  onError: (msg: string) => void;
  onBeat: (energy: number) => void;
  onNotice?: (msg: string) => void;
  onDiag?: (msg: string) => void;
}

interface YtWebStatePayload {
  v?: string;
  t?: number;
  d?: number;
  st?: string;
  title?: string;
  author?: string;
  login?: boolean;
  ad?: number;
  n?: number;
}

/**
 * 双保险音频播放宿主（常驻于 pet 窗口）：
 * - 主路径：local 127.0.0.1 代理后的 yt-dlp 纯音频流（<audio crossorigin="anonymous"> + AnalyserNode 实时律动）
 * - 兜底路径：独立隐藏官方 https://www.youtube.com/watch 网页窗口（yt_web，免疫 Error 150，支持登录账号）
 */
export class DualAudioEngine {
  private audioEl: HTMLAudioElement;
  private audioCtx: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private freqBuf: Uint8Array<ArrayBuffer> | null = null;
  private rafId: number | null = null;
  private fallbackPulseTimer: number | null = null;

  private activeEngine: ActiveEngine = 'stream';
  private volume = 100;
  private muted = false;
  private status: PlaybackStatus = 'idle';
  private currentVideoId = '';
  private webCurrentTime = 0;
  private lastEndedVid = '';
  private loginNotifiedFor = '';
  private adNotifiedFor = '';
  private cb: EngineCallbacks;

  constructor(host: HTMLElement, _localPort: number, cb: EngineCallbacks) {
    this.cb = cb;

    this.audioEl = document.createElement('audio');
    this.audioEl.crossOrigin = 'anonymous';
    this.audioEl.preload = 'auto';
    host.appendChild(this.audioEl);

    this.bindAudioEvents();
    this.bindWebPlayerEvents();
  }

  private bindAudioEvents(): void {
    this.audioEl.addEventListener('playing', () => {
      if (this.activeEngine !== 'stream') return;
      this.setStatus('playing');
      this.startAnalyserLoop();
    });
    this.audioEl.addEventListener('pause', () => {
      if (this.activeEngine !== 'stream') return;
      if (!this.audioEl.ended) {
        this.setStatus('paused');
        this.stopBeatLoops();
      }
    });
    this.audioEl.addEventListener('waiting', () => {
      if (this.activeEngine !== 'stream') return;
      this.setStatus('loading');
    });
    this.audioEl.addEventListener('ended', () => {
      if (this.activeEngine !== 'stream') return;
      this.stopBeatLoops();
      this.setStatus('paused');
      this.cb.onEnded();
    });
    this.audioEl.addEventListener('timeupdate', () => {
      if (this.activeEngine !== 'stream') return;
      const dur = Number.isFinite(this.audioEl.duration) ? this.audioEl.duration : 0;
      this.cb.onProgress(this.audioEl.currentTime || 0, dur);
    });
    this.audioEl.addEventListener('loadedmetadata', () => {
      if (this.activeEngine !== 'stream') return;
      const dur = Number.isFinite(this.audioEl.duration) ? this.audioEl.duration : 0;
      if (dur > 0) {
        this.cb.onMeta(this.currentVideoId, '', '', dur);
      }
    });
    this.audioEl.addEventListener('error', () => {
      if (this.activeEngine !== 'stream') return;
      const err = this.audioEl.error;
      this.cb.onDiag?.(`audio error code=${err?.code ?? 'none'} msg=${err?.message || ''}`);
      this.stopBeatLoops();
      this.cb.onError('stream_error');
    });
  }

  private bindWebPlayerEvents(): void {
    void listen<YtWebStatePayload>('yt-web:state', (ev) => {
      if (this.activeEngine !== 'iframe') return;
      const msg = ev.payload;
      if (!msg) return;
      if (msg.v && this.currentVideoId && msg.v !== this.currentVideoId) return;

      if (msg.login) {
        if (this.loginNotifiedFor !== this.currentVideoId) {
          this.loginNotifiedFor = this.currentVideoId;
          this.cb.onDiag?.(`yt_web needs login vid=${this.currentVideoId}`);
          this.stopBeatLoops();
          this.setStatus('paused');
          this.cb.onError('当前代理需登录 YouTube，请点托盘或设置中的「登录 YouTube 账号」');
        }
        return;
      }

      if (msg.ad === 1 && this.currentVideoId && this.adNotifiedFor !== this.currentVideoId) {
        this.adNotifiedFor = this.currentVideoId;
        this.cb.onNotice?.('YouTube 贴片广告播放中，结束后自动切入正片');
      }

      if (msg.title || (msg.d && msg.d > 0)) {
        this.cb.onMeta(
          msg.v || this.currentVideoId,
          msg.title || '',
          msg.author || '',
          Number(msg.d) || 0
        );
      }

      if (typeof msg.t === 'number' || typeof msg.d === 'number') {
        if (typeof msg.t === 'number') {
          this.webCurrentTime = Math.max(0, msg.t);
        }
        this.cb.onProgress(Number(msg.t) || 0, Number(msg.d) || 0);
      }

      switch (msg.st) {
        case 'playing':
          if (this.status !== 'playing') {
            this.setStatus('playing');
            this.startFallbackBeat();
          }
          break;
        case 'paused':
          if (this.status !== 'paused') {
            this.setStatus('paused');
            this.stopBeatLoops();
          }
          break;
        case 'loading':
          if (this.status !== 'loading') {
            this.setStatus('loading');
          }
          break;
        case 'ended':
          if (this.currentVideoId && this.lastEndedVid !== this.currentVideoId) {
            this.lastEndedVid = this.currentVideoId;
            this.stopBeatLoops();
            this.setStatus('paused');
            this.cb.onEnded();
          }
          break;
      }
    });
  }

  private ensureAudioGraph(): void {
    if (this.audioCtx) {
      if (this.audioCtx.state === 'suspended') {
        void this.audioCtx.resume().catch(() => {});
      }
      return;
    }
    try {
      const Ctx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.audioCtx = new Ctx();
      const source = this.audioCtx.createMediaElementSource(this.audioEl);
      this.analyser = this.audioCtx.createAnalyser();
      this.analyser.fftSize = 64;
      this.analyser.smoothingTimeConstant = 0.72;
      source.connect(this.analyser);
      this.analyser.connect(this.audioCtx.destination);
      this.freqBuf = new Uint8Array(new ArrayBuffer(this.analyser.frequencyBinCount));
    } catch {
      // 某些环境无法挂载 Web Audio 图时优雅回退为轻量脉冲律动
      this.analyser = null;
      this.freqBuf = null;
    }
  }

  private startAnalyserLoop(): void {
    this.stopBeatLoops();
    if (!this.analyser || !this.freqBuf) {
      this.startFallbackBeat();
      return;
    }
    const tick = () => {
      if (
        this.status !== 'playing' ||
        this.activeEngine !== 'stream' ||
        !this.analyser ||
        !this.freqBuf
      ) {
        return;
      }
      this.analyser.getByteFrequencyData(this.freqBuf);
      // 取低中频能量驱动柴音音点头律动
      let sum = 0;
      const bins = Math.min(8, this.freqBuf.length);
      for (let i = 0; i < bins; i++) sum += this.freqBuf[i];
      const norm = bins > 0 ? sum / (bins * 255) : 0;
      this.cb.onBeat(norm);
      this.rafId = window.requestAnimationFrame(tick);
    };
    this.rafId = window.requestAnimationFrame(tick);
  }

  private startFallbackBeat(): void {
    this.stopBeatLoops();
    let phase = 0;
    this.fallbackPulseTimer = window.setInterval(() => {
      if (this.status !== 'playing') {
        this.stopBeatLoops();
        return;
      }
      phase += 0.14;
      this.cb.onBeat(0.15 + 0.2 * Math.abs(Math.sin(phase)));
    }, 180);
  }

  private stopBeatLoops(): void {
    if (this.rafId !== null) {
      window.cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    if (this.fallbackPulseTimer !== null) {
      window.clearInterval(this.fallbackPulseTimer);
      this.fallbackPulseTimer = null;
    }
    this.cb.onBeat(0);
  }

  private setStatus(next: PlaybackStatus): void {
    this.status = next;
    this.cb.onStatus(next);
  }

  getActiveEngine(): ActiveEngine {
    return this.activeEngine;
  }

  getCurrentTime(): number {
    if (this.activeEngine === 'stream') {
      return this.audioEl.currentTime || 0;
    }
    return this.webCurrentTime;
  }

  playStream(videoId: string, streamUrl: string, startSeconds = 0): void {
    this.stopAll();
    this.activeEngine = 'stream';
    this.currentVideoId = videoId;
    this.lastEndedVid = '';
    this.loginNotifiedFor = '';
    this.adNotifiedFor = '';
    this.setStatus('loading');
    this.ensureAudioGraph();
    this.audioEl.volume = this.muted ? 0 : Math.min(1, Math.max(0, this.volume / 100));
    this.audioEl.src = streamUrl;
    if (startSeconds >= 3) {
      const seekOnce = () => {
        try {
          this.audioEl.currentTime = startSeconds;
        } catch {
          // ignore
        }
        this.audioEl.removeEventListener('loadedmetadata', seekOnce);
      };
      this.audioEl.addEventListener('loadedmetadata', seekOnce);
    }
    void this.audioEl.play().catch((err) => {
      // 自动播放受限交由用户点击继续
      this.cb.onDiag?.(`audio play rejected: ${String(err)}`);
      this.setStatus('paused');
    });
  }

  /**
   * 网页兜底引擎：加载到独立隐藏官方 YouTube 网页窗口 (yt_web)
   * （保留方法名以最小化上层改动）
   */
  playIframe(videoId: string, startSeconds = 0): void {
    this.stopAll(true);
    this.activeEngine = 'iframe';
    this.currentVideoId = videoId;
    this.webCurrentTime = 0;
    this.lastEndedVid = '';
    this.loginNotifiedFor = '';
    this.adNotifiedFor = '';
    this.setStatus('loading');
    void ipc.webPlayerLoad(videoId, startSeconds, this.volume, this.muted).catch((err) => {
      this.cb.onDiag?.(`yt_web load failed: ${String(err)}`);
      this.setStatus('paused');
      this.cb.onError(`网页引擎启动失败：${String(err)}`);
    });
  }

  togglePlay(): void {
    if (this.status === 'playing' || this.status === 'loading') {
      this.pause();
    } else {
      this.resume();
    }
  }

  resume(): void {
    if (!this.currentVideoId) return;
    if (this.activeEngine === 'stream') {
      this.ensureAudioGraph();
      void this.audioEl.play().catch((err) => {
        this.cb.onDiag?.(`audio resume rejected: ${String(err)}`);
      });
    } else {
      void ipc.webPlayerCmd('play').catch(() => {});
    }
  }

  pause(): void {
    if (this.activeEngine === 'stream') {
      this.audioEl.pause();
    } else {
      void ipc.webPlayerCmd('pause').catch(() => {});
    }
    this.stopBeatLoops();
    this.setStatus('paused');
  }

  seekTo(seconds: number): void {
    const s = Math.max(0, seconds);
    if (this.activeEngine === 'stream') {
      try {
        this.audioEl.currentTime = s;
      } catch {
        // ignore
      }
    } else {
      void ipc.webPlayerCmd('seekTo', s).catch(() => {});
    }
  }

  setVolume(vol: number): void {
    this.volume = Math.min(100, Math.max(0, Math.round(vol)));
    if (this.activeEngine === 'stream') {
      this.audioEl.volume = this.muted ? 0 : this.volume / 100;
    } else {
      void ipc.webPlayerCmd('setVolume', this.volume).catch(() => {});
    }
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.activeEngine === 'stream') {
      this.audioEl.volume = this.muted ? 0 : this.volume / 100;
    } else {
      void ipc.webPlayerCmd(this.muted ? 'mute' : 'unMute').catch(() => {});
    }
  }

  stopAll(skipWebStop = false): void {
    this.stopBeatLoops();
    this.webCurrentTime = 0;
    try {
      this.audioEl.pause();
      this.audioEl.removeAttribute('src');
      this.audioEl.load();
    } catch {
      // ignore
    }
    if (!skipWebStop) {
      void ipc.webPlayerCmd('stop').catch(() => {});
    }
  }
}
