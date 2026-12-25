import { listen } from '@tauri-apps/api/event';
import { ipc } from './ipc';
import type { ActiveEngine, MediaSource, PlaybackStatus } from '../types/models';
import { hasEofStalled, isNearTrackEnd } from '../utils/playback-eof';

export interface EngineCallbacks {
  onStatus: (status: PlaybackStatus) => void;
  onProgress: (currentTime: number, duration: number) => void;
  onMeta: (videoId: string, title: string, channel: string, duration: number) => void;
  onEnded: () => void;
  onError: (msg: string) => void;
  onNotice?: (msg: string) => void;
  onDiag?: (msg: string) => void;
  onEpisodePageChanged?: (videoId: string, page: number) => void;
}

interface YtWebStatePayload {
  v?: string;
  pg?: number;
  t?: number;
  d?: number;
  st?: string;
  title?: string;
  author?: string;
  login?: boolean;
  ad?: number;
  n?: number;
}

export interface AudioProcessingOptions {
  enableLoudnessNorm: boolean;
  enableAudioFade: boolean;
  enableSpectrum?: boolean;
}

const FADE_IN_SEC = 0.48;
const FADE_OUT_SEC = 0.35;
const COMPRESSOR_THRESHOLD = -20;
const COMPRESSOR_KNEE = 18;
const COMPRESSOR_RATIO = 3.2;
const COMPRESSOR_ATTACK = 0.008;
const COMPRESSOR_RELEASE = 0.22;
const MAKEUP_GAIN = 1.18;
const IDLE_SUSPEND_DELAY_MS = 5000;

/**
 * 双源混合音频播放引擎：
 * - 哔哩哔哩优先走纯音频 DASH 流（Rust 本地 HTTP Range 代理 + 原生 <audio>，免加载视频与网页渲染，大幅省 CPU/内存）；
 *   按需接入惰性 Web Audio API 节点图（DynamicsCompressorNode 软响度均衡 + GainNode 0.5s 淡入淡出），异常自动降级直通。
 * - 仅 YouTube 或极少数受限 B站 视频按需拉起离屏 `yt_web` 网页引擎，停播或切回 B站 纯音频立即销毁回收进程。
 */
export interface PlayExtraOptions {
  localPath?: string;
  audioUrl?: string;
}

export class DualAudioEngine {
  private audio: HTMLAudioElement;
  private mode: 'none' | 'direct-audio' | 'web' = 'none';
  private volume = 100;
  private muted = false;
  private status: PlaybackStatus = 'idle';
  private enableLoudnessNorm = true;
  private enableAudioFade = true;
  private enableSpectrum = true;
  private audioCtx: AudioContext | null = null;
  private sourceNode: MediaElementAudioSourceNode | null = null;
  private compressorNode: DynamicsCompressorNode | null = null;
  private makeupGainNode: GainNode | null = null;
  private fadeGainNode: GainNode | null = null;
  private analyserNode: AnalyserNode | null = null;
  private webAudioFailed = false;
  private graphConnectedMode: 'none' | 'norm' | 'bypass' = 'none';
  private fadeOpSeq = 0;
  private pauseFadeTimer: number | null = null;
  private ctxSuspendTimer: number | null = null;
  private pendingFadeIn = false;
  private fadeOutPausing = false;
  private currentVideoId = '';
  private currentPage = 1;
  private currentSource: MediaSource = 'bilibili';
  private webCurrentTime = 0;
  private pendingStartSeconds = 0;
  private biliPlayedOnce = false;
  private biliAudioRetried = false;
  private lastEndedKey = '';
  private eofWatchdogTimer: number | null = null;
  private eofWatchdogPos = -1;
  private eofWatchdogStartedAt = 0;
  private eofSynthesizedEnded = false;
  private lastTimeEmitAt = 0;
  private loginNotifiedFor = '';
  private adNotifiedFor = '';
  private playSeq = 0;
  private cb: EngineCallbacks;

  constructor(cb: EngineCallbacks) {
    this.cb = cb;
    this.audio = new Audio();
    this.audio.crossOrigin = 'anonymous';
    this.audio.preload = 'auto';
    this.bindNativeAudioEvents();
    this.bindWebPlayerEvents();
  }

  private clearEofWatchdog(): void {
    if (this.eofWatchdogTimer !== null) {
      window.clearTimeout(this.eofWatchdogTimer);
      this.eofWatchdogTimer = null;
    }
    this.eofWatchdogPos = -1;
    this.eofWatchdogStartedAt = 0;
  }

  private triggerDirectAudioEnded(reason?: string): void {
    if (this.mode !== 'direct-audio' || !this.currentVideoId) return;
    const key = `${this.currentVideoId}#p${this.currentPage}`;
    if (this.lastEndedKey === key) return;
    this.clearEofWatchdog();
    this.lastEndedKey = key;
    if (reason) {
      this.eofSynthesizedEnded = true;
      this.cb.onDiag?.(reason);
    }
    const dur = Number.isFinite(this.audio.duration) && this.audio.duration > 0 ? this.audio.duration : 0;
    if (dur > 0) {
      this.cb.onProgress(dur, dur);
    }
    try {
      this.audio.pause();
    } catch {
      // ignore
    }
    this.setStatus('paused');
    this.cb.onEnded();
  }

  private armEofWatchdogIfNeeded(reason: string): void {
    if (this.mode !== 'direct-audio' || !this.biliPlayedOnce || this.audio.paused || this.audio.ended) {
      this.clearEofWatchdog();
      return;
    }
    const cur = Number.isFinite(this.audio.currentTime) ? this.audio.currentTime : 0;
    const dur = Number.isFinite(this.audio.duration) && this.audio.duration > 0 ? this.audio.duration : 0;
    if (!isNearTrackEnd(cur, dur)) {
      this.clearEofWatchdog();
      return;
    }
    if (this.eofWatchdogTimer !== null && Math.abs(cur - this.eofWatchdogPos) < 0.15) {
      return;
    }
    this.clearEofWatchdog();
    this.eofWatchdogPos = cur;
    this.eofWatchdogStartedAt = Date.now();
    this.eofWatchdogTimer = window.setTimeout(() => {
      const startPos = this.eofWatchdogPos;
      const startAt = this.eofWatchdogStartedAt;
      this.eofWatchdogTimer = null;
      this.eofWatchdogPos = -1;
      this.eofWatchdogStartedAt = 0;
      if (this.mode !== 'direct-audio' || !this.biliPlayedOnce || this.audio.paused || this.audio.ended) {
        return;
      }
      const nowCur = Number.isFinite(this.audio.currentTime) ? this.audio.currentTime : 0;
      const nowDur = Number.isFinite(this.audio.duration) && this.audio.duration > 0 ? this.audio.duration : 0;
      if (isNearTrackEnd(nowCur, nowDur) && hasEofStalled(startPos, nowCur, Date.now() - startAt, 3400)) {
        this.triggerDirectAudioEnded(
          `direct-audio eof stall (${reason}) cur=${nowCur.toFixed(2)} dur=${nowDur.toFixed(2)}`
        );
      }
    }, 3500);
  }

  private bindNativeAudioEvents(): void {
    this.audio.addEventListener('loadedmetadata', () => {
      if (this.mode !== 'direct-audio') return;
      const dur = Number.isFinite(this.audio.duration) && this.audio.duration > 0 ? this.audio.duration : 0;
      if (dur > 0) {
        this.cb.onMeta(this.currentVideoId, '', '', dur);
      }
      this.tryApplyPendingStart();
      this.applyAudioVolume();
    });

    this.audio.addEventListener('canplay', () => {
      if (this.mode !== 'direct-audio') return;
      this.tryApplyPendingStart();
    });

    this.audio.addEventListener('playing', () => {
      if (this.mode !== 'direct-audio') return;
      this.biliPlayedOnce = true;
      this.fadeOutPausing = false;
      this.tryApplyPendingStart();
      if (this.pendingFadeIn) {
        this.pendingFadeIn = false;
        this.cancelCtxSuspend();
        if (this.enableAudioFade && this.isWebAudioActive()) {
          this.rampGainTo(this.targetLinearGain(), FADE_IN_SEC);
        } else {
          this.applyAudioVolume();
        }
      }
      if (this.status !== 'playing') {
        this.setStatus('playing');
      }
      if (!isNearTrackEnd(this.audio.currentTime, this.audio.duration)) {
        this.clearEofWatchdog();
      }
    });

    this.audio.addEventListener('waiting', () => {
      if (this.mode !== 'direct-audio') return;
      if (!this.audio.paused && this.status !== 'loading') {
        this.setStatus('loading');
      }
      this.armEofWatchdogIfNeeded('waiting');
    });

    this.audio.addEventListener('stalled', () => {
      if (this.mode !== 'direct-audio') return;
      this.armEofWatchdogIfNeeded('stalled');
    });

    this.audio.addEventListener('pause', () => {
      if (this.mode !== 'direct-audio' || this.audio.ended) return;
      this.clearEofWatchdog();
      if (this.fadeOutPausing) {
        this.fadeOutPausing = false;
        this.scheduleCtxSuspend();
        return;
      }
      if (this.status !== 'paused' && this.status !== 'idle') {
        this.setStatus('paused');
      }
      this.scheduleCtxSuspend();
    });

    this.audio.addEventListener('timeupdate', () => {
      if (this.mode !== 'direct-audio') return;
      const cur = Number.isFinite(this.audio.currentTime) ? this.audio.currentTime : 0;
      const dur = Number.isFinite(this.audio.duration) && this.audio.duration > 0 ? this.audio.duration : 0;
      if (isNearTrackEnd(cur, dur) && !this.audio.paused) {
        this.armEofWatchdogIfNeeded('timeupdate');
      } else {
        this.clearEofWatchdog();
      }
      if (this.pendingStartSeconds >= 3 && cur < 2) return;
      const now = Date.now();
      if (now - this.lastTimeEmitAt < 500) return;
      this.lastTimeEmitAt = now;
      this.cb.onProgress(cur, dur);
    });

    this.audio.addEventListener('ended', () => {
      if (this.mode !== 'direct-audio') return;
      this.triggerDirectAudioEnded();
    });

    this.audio.addEventListener('error', () => {
      if (this.mode !== 'direct-audio' || !this.currentVideoId) return;
      const errCode = this.audio.error?.code || 0;
      const curPos = Number.isFinite(this.audio.currentTime) ? this.audio.currentTime : 0;
      const dur = Number.isFinite(this.audio.duration) && this.audio.duration > 0 ? this.audio.duration : 0;
      if (this.biliPlayedOnce && isNearTrackEnd(curPos, dur)) {
        this.triggerDirectAudioEnded(
          `direct-audio eof error code=${errCode} cur=${curPos.toFixed(2)} dur=${dur.toFixed(2)}`
        );
        return;
      }
      const seq = this.playSeq;
      const vid = this.currentVideoId;
      const page = this.currentPage;
      this.cb.onDiag?.(`direct-audio error src=${this.currentSource} code=${errCode} playedOnce=${this.biliPlayedOnce} retried=${this.biliAudioRetried}`);

      if (this.currentSource === 'bilibili') {
        if (this.biliPlayedOnce && !this.biliAudioRetried) {
          this.biliAudioRetried = true;
          void this.startBiliAudioStream(seq, vid, Math.floor(curPos), page);
          return;
        }
        this.fallbackToWeb(seq, vid, Math.floor(curPos > 0 ? curPos : this.pendingStartSeconds), 'bilibili', page);
        return;
      }
      this.setStatus('paused');
      this.cb.onError(
        this.currentSource === 'local'
          ? '本地音频读取或解码失败，请确认文件存在且未损坏'
          : '音频流播放失败，请稍后重试'
      );
    });
  }

  private bindWebPlayerEvents(): void {
    void listen<YtWebStatePayload>('yt-web:state', (ev) => {
      if (this.mode !== 'web') return;
      const msg = ev.payload;
      if (!msg) return;
      if (msg.v && this.currentVideoId && msg.v !== this.currentVideoId) return;

      if (
        typeof msg.pg === 'number' &&
        msg.pg >= 1 &&
        msg.pg !== this.currentPage &&
        msg.v === this.currentVideoId
      ) {
        this.currentPage = Math.floor(msg.pg);
        this.lastEndedKey = '';
        this.cb.onEpisodePageChanged?.(msg.v, this.currentPage);
      }

      if (msg.login) {
        if (this.loginNotifiedFor !== this.currentVideoId) {
          this.loginNotifiedFor = this.currentVideoId;
          this.cb.onDiag?.(`yt_web needs login vid=${this.currentVideoId}`);
          this.setStatus('paused');
          this.cb.onError('当前代理需登录 YouTube，请点托盘或设置中的「登录 YouTube 账号」');
        }
        return;
      }

      if (msg.ad === 1 && this.currentVideoId && this.adNotifiedFor !== this.currentVideoId) {
        this.adNotifiedFor = this.currentVideoId;
        this.cb.onNotice?.('正在快速跳过 YouTube 贴片广告…');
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
        const nextT = Number(msg.t) || 0;
        const nextD = Number(msg.d) || 0;
        if (msg.ad === 1 && this.webCurrentTime > 0 && nextT <= 0) {
          // 贴片/中插广告期间忽略归零占位进度，避免 UI 进度条闪回 00:00
        } else {
          if (typeof msg.t === 'number') {
            this.webCurrentTime = Math.max(0, nextT);
          }
          this.cb.onProgress(nextT, nextD);
        }
      }

      const key = `${this.currentVideoId}#p${this.currentPage}`;
      switch (msg.st) {
        case 'playing':
          if (this.status !== 'playing') {
            this.setStatus('playing');
          }
          break;
        case 'paused':
          if (this.status !== 'paused') {
            this.setStatus('paused');
          }
          break;
        case 'loading':
          if (this.status !== 'loading') {
            this.setStatus('loading');
          }
          break;
        case 'ended':
          if (this.currentVideoId && this.lastEndedKey !== key) {
            this.lastEndedKey = key;
            this.setStatus('paused');
            this.cb.onEnded();
          }
          break;
      }
    });
  }

  private targetLinearGain(): number {
    return this.muted ? 0 : Math.min(1, Math.max(0, this.volume / 100));
  }

  private isWebAudioActive(): boolean {
    return !this.webAudioFailed && !!this.audioCtx && !!this.fadeGainNode && this.graphConnectedMode !== 'none';
  }

  private ensureWebAudioGraph(): boolean {
    if (this.webAudioFailed) return false;
    try {
      if (!this.audioCtx) {
        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (!AudioCtx) {
          this.webAudioFailed = true;
          return false;
        }
        const ctx = new AudioCtx();
        const source = ctx.createMediaElementSource(this.audio);
        const compressor = ctx.createDynamicsCompressor();
        compressor.threshold.value = COMPRESSOR_THRESHOLD;
        compressor.knee.value = COMPRESSOR_KNEE;
        compressor.ratio.value = COMPRESSOR_RATIO;
        compressor.attack.value = COMPRESSOR_ATTACK;
        compressor.release.value = COMPRESSOR_RELEASE;

        const makeup = ctx.createGain();
        makeup.gain.value = MAKEUP_GAIN;

        const fade = ctx.createGain();
        fade.gain.value = this.targetLinearGain();

        const analyser = ctx.createAnalyser();
        analyser.fftSize = 64;
        analyser.smoothingTimeConstant = 0.72;

        this.audioCtx = ctx;
        this.sourceNode = source;
        this.compressorNode = compressor;
        this.makeupGainNode = makeup;
        this.fadeGainNode = fade;
        this.analyserNode = analyser;
        this.graphConnectedMode = 'none';
      }
      this.rewireAudioGraph();
      this.audio.volume = 1;
      this.audio.muted = false;
      return true;
    } catch (err) {
      this.webAudioFailed = true;
      this.graphConnectedMode = 'none';
      try {
        void this.audioCtx?.close();
      } catch {
        // ignore
      }
      this.audioCtx = null;
      this.sourceNode = null;
      this.compressorNode = null;
      this.makeupGainNode = null;
      this.fadeGainNode = null;
      this.analyserNode = null;
      this.cb.onDiag?.(`Web Audio init failed, fallback to native audio: ${String(err)}`);
      this.applyAudioVolume();
      return false;
    }
  }

  private rewireAudioGraph(): void {
    if (!this.audioCtx || !this.sourceNode || !this.compressorNode || !this.makeupGainNode || !this.fadeGainNode) {
      return;
    }
    const desired: 'norm' | 'bypass' = this.enableLoudnessNorm ? 'norm' : 'bypass';
    if (desired === this.graphConnectedMode) return;
    try {
      this.sourceNode.disconnect();
    } catch {
      // ignore
    }
    try {
      this.compressorNode.disconnect();
    } catch {
      // ignore
    }
    try {
      this.makeupGainNode.disconnect();
    } catch {
      // ignore
    }
    try {
      this.fadeGainNode.disconnect();
    } catch {
      // ignore
    }
    try {
      this.analyserNode?.disconnect();
    } catch {
      // ignore
    }
    if (desired === 'norm') {
      this.sourceNode.connect(this.compressorNode);
      this.compressorNode.connect(this.makeupGainNode);
      this.makeupGainNode.connect(this.fadeGainNode);
      this.fadeGainNode.connect(this.audioCtx.destination);
    } else {
      this.sourceNode.connect(this.fadeGainNode);
      this.fadeGainNode.connect(this.audioCtx.destination);
    }
    if (this.analyserNode) {
      this.fadeGainNode.connect(this.analyserNode);
    }
    this.graphConnectedMode = desired;
  }

  private cancelCtxSuspend(): void {
    if (this.ctxSuspendTimer !== null) {
      window.clearTimeout(this.ctxSuspendTimer);
      this.ctxSuspendTimer = null;
    }
    if (this.audioCtx && this.audioCtx.state === 'suspended') {
      void this.audioCtx.resume().catch(() => {});
    }
  }

  private scheduleCtxSuspend(): void {
    if (this.ctxSuspendTimer !== null) {
      window.clearTimeout(this.ctxSuspendTimer);
      this.ctxSuspendTimer = null;
    }
    if (!this.audioCtx) return;
    this.ctxSuspendTimer = window.setTimeout(() => {
      this.ctxSuspendTimer = null;
      if (this.status !== 'playing' && this.audioCtx && this.audioCtx.state === 'running') {
        void this.audioCtx.suspend().catch(() => {});
      }
    }, IDLE_SUSPEND_DELAY_MS);
  }

  private cancelPendingFade(): void {
    this.fadeOpSeq++;
    this.fadeOutPausing = false;
    if (this.pauseFadeTimer !== null) {
      window.clearTimeout(this.pauseFadeTimer);
      this.pauseFadeTimer = null;
    }
    if (this.audioCtx && this.fadeGainNode) {
      try {
        const now = this.audioCtx.currentTime;
        const param = this.fadeGainNode.gain;
        param.cancelScheduledValues(now);
        param.setValueAtTime(param.value, now);
      } catch {
        // ignore
      }
    }
  }

  private rampGainTo(target: number, durationSec: number): void {
    if (!this.audioCtx || !this.fadeGainNode) return;
    const safeTarget = Math.min(1, Math.max(0, target));
    const now = this.audioCtx.currentTime;
    const param = this.fadeGainNode.gain;
    try {
      param.cancelScheduledValues(now);
      const cur = Math.min(1, Math.max(0, param.value));
      param.setValueAtTime(cur, now);
      param.linearRampToValueAtTime(safeTarget, now + Math.max(0.01, durationSec));
    } catch {
      param.value = safeTarget;
    }
  }

  private setGainImmediate(target: number): void {
    if (!this.audioCtx || !this.fadeGainNode) return;
    const safeTarget = Math.min(1, Math.max(0, target));
    const now = this.audioCtx.currentTime;
    const param = this.fadeGainNode.gain;
    try {
      param.cancelScheduledValues(now);
      param.setValueAtTime(safeTarget, now);
    } catch {
      param.value = safeTarget;
    }
  }

  private applyAudioVolume(): void {
    if (this.isWebAudioActive()) {
      this.audio.volume = 1;
      this.audio.muted = false;
      this.setGainImmediate(this.targetLinearGain());
      return;
    }
    this.audio.volume = this.targetLinearGain();
    this.audio.muted = this.muted;
  }

  setAudioProcessing(opts: AudioProcessingOptions): void {
    this.enableLoudnessNorm = !!opts.enableLoudnessNorm;
    this.enableAudioFade = !!opts.enableAudioFade;
    if (opts.enableSpectrum !== undefined) {
      this.enableSpectrum = !!opts.enableSpectrum;
    }
    if (this.audioCtx && !this.webAudioFailed) {
      this.rewireAudioGraph();
    } else if (
      this.mode === 'direct-audio' &&
      this.status === 'playing' &&
      (this.enableLoudnessNorm || this.enableAudioFade || this.enableSpectrum)
    ) {
      if (this.ensureWebAudioGraph()) {
        this.cancelCtxSuspend();
        this.setGainImmediate(this.targetLinearGain());
      }
    }
    if (this.mode === 'web') {
      void ipc.webPlayerCmd('setFade', this.enableAudioFade ? 1 : 0).catch(() => {});
    }
  }

  sampleSpectrumBins(out: Uint8Array<ArrayBuffer>): boolean {
    if (
      !this.enableSpectrum ||
      this.mode !== 'direct-audio' ||
      this.status !== 'playing' ||
      !this.analyserNode ||
      !this.audioCtx ||
      this.audioCtx.state !== 'running'
    ) {
      return false;
    }
    this.analyserNode.getByteFrequencyData(out);
    return true;
  }

  private tryApplyPendingStart(): void {
    if (this.mode !== 'direct-audio' || this.pendingStartSeconds < 3) return;
    const dur = Number.isFinite(this.audio.duration) && this.audio.duration > 0 ? this.audio.duration : 0;
    const target = dur > 0 ? Math.min(this.pendingStartSeconds, Math.max(0, dur - 1)) : this.pendingStartSeconds;
    try {
      const cur = Number.isFinite(this.audio.currentTime) ? this.audio.currentTime : 0;
      if (Math.abs(cur - target) > 2.5) {
        this.audio.currentTime = target;
      }
      const after = Number.isFinite(this.audio.currentTime) ? this.audio.currentTime : 0;
      if (Math.abs(after - target) <= 2.5 || this.audio.readyState >= 2) {
        this.pendingStartSeconds = 0;
      }
    } catch {
      // seekable 尚未就绪时保留 pendingStartSeconds，待 canplay/playing 重试
    }
  }

  private resetNativeAudio(): void {
    try {
      this.audio.pause();
      this.audio.removeAttribute('src');
      this.audio.load();
    } catch {
      // ignore
    }
  }

  private async playDirectStreamUrl(
    seq: number,
    videoId: string,
    streamUrl: string,
    duration: number,
    startSeconds: number
  ): Promise<void> {
    if (seq !== this.playSeq || this.mode !== 'direct-audio') return;
    this.pendingStartSeconds = Math.max(0, Math.floor(startSeconds || 0));
    if (duration > 0) {
      this.cb.onMeta(videoId, '', '', duration);
    }
    const useWebAudio =
      (this.enableLoudnessNorm || this.enableAudioFade || this.enableSpectrum) &&
      this.ensureWebAudioGraph();
    if (useWebAudio) {
      this.cancelCtxSuspend();
      this.cancelPendingFade();
      if (this.enableAudioFade && this.targetLinearGain() > 0.001) {
        this.setGainImmediate(0.0001);
        this.pendingFadeIn = true;
      } else {
        this.pendingFadeIn = false;
        this.setGainImmediate(this.targetLinearGain());
      }
    } else {
      this.pendingFadeIn = false;
      this.applyAudioVolume();
    }
    this.audio.src = streamUrl;
    await this.audio.play();
    if (seq !== this.playSeq || this.mode !== 'direct-audio') return;
    if (this.pendingFadeIn && this.enableAudioFade && this.isWebAudioActive()) {
      this.pendingFadeIn = false;
      this.rampGainTo(this.targetLinearGain(), FADE_IN_SEC);
    }
  }

  private async startBiliAudioStream(
    seq: number,
    videoId: string,
    startSeconds: number,
    page: number
  ): Promise<void> {
    try {
      const res = await ipc.resolveBiliAudio(videoId, page);
      await this.playDirectStreamUrl(seq, videoId, res.streamUrl, res.duration, startSeconds);
    } catch (err) {
      if (seq !== this.playSeq || this.mode !== 'direct-audio') return;
      this.pendingFadeIn = false;
      this.cb.onDiag?.(`bili-audio resolve/play failed, fallback to web: ${String(err)}`);
      this.fallbackToWeb(seq, videoId, startSeconds, 'bilibili', page);
    }
  }

  private async startLocalAudioStream(
    seq: number,
    videoId: string,
    localPath: string,
    startSeconds: number
  ): Promise<void> {
    try {
      if (!localPath) {
        throw new Error('缺少本地文件路径');
      }
      const res = await ipc.resolveLocalAudio(localPath);
      await this.playDirectStreamUrl(seq, videoId, res.streamUrl, res.duration, startSeconds);
    } catch (err) {
      if (seq !== this.playSeq || this.mode !== 'direct-audio') return;
      this.pendingFadeIn = false;
      this.setStatus('paused');
      this.cb.onError(`本地音频播放失败：${String(err)}`);
    }
  }

  private async startPodcastAudioStream(
    seq: number,
    videoId: string,
    audioUrl: string,
    startSeconds: number
  ): Promise<void> {
    try {
      if (!audioUrl) {
        throw new Error('缺少播客音频直链');
      }
      const res = await ipc.resolvePodcastAudio(audioUrl);
      await this.playDirectStreamUrl(seq, videoId, res.streamUrl, res.duration, startSeconds);
    } catch (err) {
      if (seq !== this.playSeq || this.mode !== 'direct-audio') return;
      this.pendingFadeIn = false;
      this.setStatus('paused');
      this.cb.onError(`播客音频播放失败：${String(err)}`);
    }
  }

  private fallbackToWeb(
    seq: number,
    videoId: string,
    startSeconds: number,
    source: MediaSource,
    page: number
  ): void {
    if (seq !== this.playSeq) return;
    this.clearEofWatchdog();
    this.eofSynthesizedEnded = false;
    this.resetNativeAudio();
    this.mode = 'web';
    this.webCurrentTime = Math.max(0, startSeconds);
    void ipc
      .webPlayerLoad(videoId, startSeconds, this.volume, this.muted, source, page)
      .catch((err) => {
        if (seq !== this.playSeq) return;
        this.cb.onDiag?.(`yt_web load failed: ${String(err)}`);
        this.setStatus('paused');
        this.cb.onError(`播放启动失败：${String(err)}`);
      });
  }

  private setStatus(next: PlaybackStatus): void {
    this.status = next;
    this.cb.onStatus(next);
  }

  getActiveEngine(): ActiveEngine {
    return this.mode === 'direct-audio' ? 'stream' : 'iframe';
  }

  getCurrentTime(): number {
    if (this.mode === 'direct-audio') {
      return Number.isFinite(this.audio.currentTime) ? this.audio.currentTime : 0;
    }
    return this.webCurrentTime;
  }

  play(
    videoId: string,
    startSeconds = 0,
    source: MediaSource = 'bilibili',
    page = 1,
    extra?: PlayExtraOptions
  ): void {
    const seq = ++this.playSeq;
    const prevMode = this.mode;
    this.cancelPendingFade();
    this.pendingFadeIn = false;
    this.currentVideoId = videoId;
    this.currentPage = Math.max(1, Math.floor(page || 1));
    this.currentSource = source;
    this.webCurrentTime = 0;
    this.pendingStartSeconds = Math.max(0, Math.floor(startSeconds || 0));
    this.biliPlayedOnce = false;
    this.biliAudioRetried = false;
    this.lastEndedKey = '';
    this.eofSynthesizedEnded = false;
    this.clearEofWatchdog();
    this.loginNotifiedFor = '';
    this.adNotifiedFor = '';
    this.lastTimeEmitAt = 0;
    this.mode = 'none';
    this.resetNativeAudio();
    this.setStatus('loading');

    if (source === 'bilibili' || source === 'local' || source === 'podcast') {
      // 切回纯音频/本地/播客流时立即销毁离屏 yt_web 进程释放内存
      if (prevMode === 'web') {
        void ipc.webPlayerCmd('stop').catch(() => {});
      }
      this.mode = 'direct-audio';
      if (source === 'local') {
        void this.startLocalAudioStream(seq, videoId, extra?.localPath || '', startSeconds);
      } else if (source === 'podcast') {
        void this.startPodcastAudioStream(seq, videoId, extra?.audioUrl || '', startSeconds);
      } else {
        void this.startBiliAudioStream(seq, videoId, startSeconds, this.currentPage);
      }
      return;
    }

    this.scheduleCtxSuspend();
    this.mode = 'web';
    void ipc
      .webPlayerLoad(videoId, startSeconds, this.volume, this.muted, source, this.currentPage)
      .catch((err) => {
        if (seq !== this.playSeq) return;
        this.cb.onDiag?.(`yt_web load failed: ${String(err)}`);
        this.setStatus('paused');
        this.cb.onError(`播放启动失败：${String(err)}`);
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
    if (this.lastEndedKey) {
      this.lastEndedKey = '';
    }
    if (this.mode === 'direct-audio') {
      this.cancelPendingFade();
      if (this.eofSynthesizedEnded) {
        this.eofSynthesizedEnded = false;
        try {
          this.audio.currentTime = 0;
        } catch {
          this.pendingStartSeconds = 0;
        }
      }
      const useWebAudio =
        (this.enableLoudnessNorm || this.enableAudioFade || this.enableSpectrum) &&
        this.ensureWebAudioGraph();
      if (useWebAudio) {
        this.cancelCtxSuspend();
        if (this.enableAudioFade && this.targetLinearGain() > 0.001) {
          if (this.audio.paused) {
            this.setGainImmediate(0.0001);
          }
          this.pendingFadeIn = true;
        } else {
          this.pendingFadeIn = false;
          this.setGainImmediate(this.targetLinearGain());
        }
      } else {
        this.pendingFadeIn = false;
        this.applyAudioVolume();
      }
      const seq = this.playSeq;
      void this.audio
        .play()
        .then(() => {
          if (seq !== this.playSeq || this.mode !== 'direct-audio') return;
          if (this.pendingFadeIn && this.enableAudioFade && this.isWebAudioActive()) {
            this.pendingFadeIn = false;
            this.rampGainTo(this.targetLinearGain(), FADE_IN_SEC);
          }
        })
        .catch((err) => {
          if (seq !== this.playSeq || this.mode !== 'direct-audio') return;
          this.pendingFadeIn = false;
          this.cb.onDiag?.(`direct-audio resume failed: ${String(err)}`);
          if (this.currentSource === 'bilibili') {
            this.fallbackToWeb(
              this.playSeq,
              this.currentVideoId,
              Math.floor(this.getCurrentTime()),
              this.currentSource,
              this.currentPage
            );
          } else {
            this.setStatus('paused');
            this.cb.onError(`恢复播放失败：${String(err)}`);
          }
        });
      return;
    }
    void ipc.webPlayerCmd('play').catch(() => {});
  }

  pause(): void {
    if (this.mode === 'direct-audio') {
      this.pendingFadeIn = false;
      this.cancelPendingFade();
      if (
        !this.audio.paused &&
        this.enableAudioFade &&
        this.isWebAudioActive() &&
        this.targetLinearGain() > 0.001
      ) {
        const op = this.fadeOpSeq;
        this.fadeOutPausing = true;
        this.setStatus('paused');
        this.rampGainTo(0.0001, FADE_OUT_SEC);
        this.pauseFadeTimer = window.setTimeout(() => {
          this.pauseFadeTimer = null;
          if (op !== this.fadeOpSeq || this.mode !== 'direct-audio') return;
          this.audio.pause();
          this.scheduleCtxSuspend();
        }, Math.round(FADE_OUT_SEC * 1000) + 15);
        return;
      }
      this.audio.pause();
      this.setStatus('paused');
      this.scheduleCtxSuspend();
      return;
    }
    void ipc.webPlayerCmd('pause').catch(() => {});
    this.setStatus('paused');
  }

  seekTo(seconds: number): void {
    const s = Math.max(0, seconds);
    this.lastEndedKey = '';
    this.eofSynthesizedEnded = false;
    this.clearEofWatchdog();
    if (this.mode === 'direct-audio') {
      const dur = Number.isFinite(this.audio.duration) && this.audio.duration > 0 ? this.audio.duration : 0;
      const target = dur > 0 ? Math.min(s, Math.max(0, dur - 0.5)) : s;
      try {
        this.audio.currentTime = target;
      } catch {
        this.pendingStartSeconds = Math.floor(target);
      }
      return;
    }
    void ipc.webPlayerCmd('seekTo', s).catch(() => {});
  }

  setVolume(vol: number): void {
    this.volume = Math.min(100, Math.max(0, Math.round(vol)));
    this.pendingFadeIn = false;
    this.cancelPendingFade();
    if (this.isWebAudioActive()) {
      this.rampGainTo(this.targetLinearGain(), 0.02);
    } else {
      this.applyAudioVolume();
    }
    if (this.mode === 'web') {
      void ipc.webPlayerCmd('setVolume', this.volume).catch(() => {});
    }
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    this.pendingFadeIn = false;
    this.cancelPendingFade();
    if (this.isWebAudioActive()) {
      this.rampGainTo(this.targetLinearGain(), 0.02);
    } else {
      this.applyAudioVolume();
    }
    if (this.mode === 'web') {
      void ipc.webPlayerCmd(this.muted ? 'mute' : 'unMute').catch(() => {});
    }
  }

  stopAll(): void {
    const wasWeb = this.mode === 'web';
    this.playSeq++;
    this.pendingFadeIn = false;
    this.eofSynthesizedEnded = false;
    this.clearEofWatchdog();
    this.cancelPendingFade();
    this.mode = 'none';
    this.currentVideoId = '';
    this.currentPage = 1;
    this.webCurrentTime = 0;
    this.pendingStartSeconds = 0;
    this.resetNativeAudio();
    this.scheduleCtxSuspend();
    if (wasWeb) {
      void ipc.webPlayerCmd('stop').catch(() => {});
    }
  }
}
