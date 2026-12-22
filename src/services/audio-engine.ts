import type { ActiveEngine, PlaybackStatus } from '../types/models';

export interface EngineCallbacks {
  onStatus: (status: PlaybackStatus) => void;
  onProgress: (currentTime: number, duration: number) => void;
  onMeta: (videoId: string, title: string, channel: string, duration: number) => void;
  onEnded: () => void;
  onError: (msg: string) => void;
  onBeat: (energy: number) => void;
  onDiag?: (msg: string) => void;
}

/**
 * 双保险音频播放宿主（常驻于 pet 窗口）：
 * - 主路径：local 127.0.0.1 代理后的 yt-dlp 纯音频流（<audio crossorigin="anonymous"> + AnalyserNode 实时律动）
 * - 兜底路径：local 127.0.0.1/player.html 承载的隐藏 YouTube IFrame（无 Error 153）
 */
export class DualAudioEngine {
  private audioEl: HTMLAudioElement;
  private iframeEl: HTMLIFrameElement;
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
  private pendingIframeCmd: { videoId: string; startSeconds: number } | null = null;
  private iframeBooted = false;
  private cb: EngineCallbacks;
  private localPort: number;

  constructor(host: HTMLElement, localPort: number, cb: EngineCallbacks) {
    this.localPort = localPort;
    this.cb = cb;

    this.audioEl = document.createElement('audio');
    this.audioEl.crossOrigin = 'anonymous';
    this.audioEl.preload = 'auto';
    host.appendChild(this.audioEl);

    this.iframeEl = document.createElement('iframe');
    this.iframeEl.allow = 'autoplay; encrypted-media';
    this.iframeEl.referrerPolicy = 'strict-origin-when-cross-origin';
    this.iframeEl.src = `http://127.0.0.1:${this.localPort}/player.html`;
    host.appendChild(this.iframeEl);

    this.bindAudioEvents();
    this.bindIframeEvents();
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

  private bindIframeEvents(): void {
    window.addEventListener('message', (ev: MessageEvent) => {
      const msg = ev.data;
      if (!msg || msg.source !== 'radio-iframe') return;
      if (msg.type === 'booted') {
        this.iframeBooted = true;
        if (this.pendingIframeCmd) {
          const p = this.pendingIframeCmd;
          this.pendingIframeCmd = null;
          this.postIframe({ cmd: 'load', videoId: p.videoId, startSeconds: p.startSeconds });
          this.postIframe({ cmd: 'setVolume', volume: this.volume });
          this.postIframe({ cmd: this.muted ? 'mute' : 'unMute' });
        }
        return;
      }
      if (this.activeEngine !== 'iframe') return;

      switch (msg.type) {
        case 'ready':
          this.postIframe({ cmd: 'setVolume', volume: this.volume });
          this.postIframe({ cmd: this.muted ? 'mute' : 'unMute' });
          break;
        case 'meta':
          this.cb.onMeta(
            msg.videoId || this.currentVideoId,
            msg.title || '',
            msg.channel || '',
            Number(msg.duration) || 0
          );
          break;
        case 'progress':
          this.cb.onProgress(Number(msg.currentTime) || 0, Number(msg.duration) || 0);
          break;
        case 'state': {
          const st = Number(msg.state);
          if (st === 1) {
            this.setStatus('playing');
            this.startFallbackBeat();
          } else if (st === 2) {
            this.setStatus('paused');
            this.stopBeatLoops();
          } else if (st === 3) {
            this.setStatus('loading');
          } else if (st === 0) {
            this.stopBeatLoops();
            this.setStatus('paused');
            this.cb.onEnded();
          }
          break;
        }
        case 'error': {
          this.stopBeatLoops();
          const code = msg.code;
          this.cb.onDiag?.(`iframe error code=${String(code)} msg=${String(msg.message || '')}`);
          const map: Record<number, string> = {
            2: '视频参数错误',
            5: '播放器渲染错误',
            100: '视频不存在或已删除',
            101: '作者禁止嵌入播放',
            150: '作者禁止嵌入播放',
            153: '嵌入来源校验受限',
          };
          this.cb.onError(map[code] || msg.message || `IFrame 错误 (${code})`);
          break;
        }
      }
    });
  }

  private postIframe(payload: Record<string, unknown>): void {
    try {
      this.iframeEl.contentWindow?.postMessage(
        Object.assign({ target: 'radio-iframe' }, payload),
        '*'
      );
    } catch {
      // ignore
    }
  }

  private ensureAudioGraph(): void {
    if (this.audioCtx) {
      if (this.audioCtx.state === 'suspended') {
        void this.audioCtx.resume().catch(() => {});
      }
      return;
    }
    try {
      const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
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
      if (this.status !== 'playing' || this.activeEngine !== 'stream' || !this.analyser || !this.freqBuf) {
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
      phase += 0.38;
      this.cb.onBeat(0.28 + 0.28 * Math.abs(Math.sin(phase)));
    }, 120);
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
    return 0;
  }

  playStream(videoId: string, streamUrl: string, startSeconds = 0): void {
    this.stopAll();
    this.activeEngine = 'stream';
    this.currentVideoId = videoId;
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

  playIframe(videoId: string, startSeconds = 0): void {
    this.stopAll();
    this.activeEngine = 'iframe';
    this.currentVideoId = videoId;
    this.setStatus('loading');
    this.postIframe({ cmd: 'setVolume', volume: this.volume });
    this.postIframe({ cmd: this.muted ? 'mute' : 'unMute' });
    if (this.iframeBooted) {
      this.postIframe({ cmd: 'load', videoId, startSeconds });
    } else {
      this.pendingIframeCmd = { videoId, startSeconds };
    }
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
      this.postIframe({ cmd: 'play' });
    }
  }

  pause(): void {
    if (this.activeEngine === 'stream') {
      this.audioEl.pause();
    } else {
      this.postIframe({ cmd: 'pause' });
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
      this.postIframe({ cmd: 'seekTo', seconds: s });
    }
  }

  setVolume(vol: number): void {
    this.volume = Math.min(100, Math.max(0, Math.round(vol)));
    if (this.activeEngine === 'stream') {
      this.audioEl.volume = this.muted ? 0 : this.volume / 100;
    }
    this.postIframe({ cmd: 'setVolume', volume: this.volume });
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.activeEngine === 'stream') {
      this.audioEl.volume = this.muted ? 0 : this.volume / 100;
    }
    this.postIframe({ cmd: this.muted ? 'mute' : 'unMute' });
  }

  stopAll(): void {
    this.stopBeatLoops();
    try {
      this.audioEl.pause();
      this.audioEl.removeAttribute('src');
      this.audioEl.load();
    } catch {
      // ignore
    }
    this.postIframe({ cmd: 'stop' });
  }
}
