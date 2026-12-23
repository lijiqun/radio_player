import { listen } from '@tauri-apps/api/event';
import { ipc } from './ipc';
import type { ActiveEngine, MediaSource, PlaybackStatus } from '../types/models';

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

/**
 * 双源混合音频播放引擎：
 * - 哔哩哔哩优先走纯音频 DASH 流（Rust 本地 HTTP Range 代理 + 原生 <audio>，免加载视频与网页渲染，大幅省 CPU/内存）；
 * - 仅 YouTube 或极少数受限 B站 视频按需拉起离屏 `yt_web` 网页引擎，停播或切回 B站 纯音频立即销毁回收进程。
 */
export class DualAudioEngine {
  private audio: HTMLAudioElement;
  private mode: 'none' | 'bili-audio' | 'web' = 'none';
  private volume = 100;
  private muted = false;
  private status: PlaybackStatus = 'idle';
  private currentVideoId = '';
  private currentPage = 1;
  private currentSource: MediaSource = 'bilibili';
  private webCurrentTime = 0;
  private pendingStartSeconds = 0;
  private biliPlayedOnce = false;
  private biliAudioRetried = false;
  private lastEndedKey = '';
  private lastTimeEmitAt = 0;
  private loginNotifiedFor = '';
  private adNotifiedFor = '';
  private playSeq = 0;
  private cb: EngineCallbacks;

  constructor(cb: EngineCallbacks) {
    this.cb = cb;
    this.audio = new Audio();
    this.audio.preload = 'auto';
    this.bindNativeAudioEvents();
    this.bindWebPlayerEvents();
  }

  private bindNativeAudioEvents(): void {
    this.audio.addEventListener('loadedmetadata', () => {
      if (this.mode !== 'bili-audio') return;
      const dur = Number.isFinite(this.audio.duration) && this.audio.duration > 0 ? this.audio.duration : 0;
      if (dur > 0) {
        this.cb.onMeta(this.currentVideoId, '', '', dur);
      }
      this.tryApplyPendingStart();
      this.applyAudioVolume();
    });

    this.audio.addEventListener('canplay', () => {
      if (this.mode !== 'bili-audio') return;
      this.tryApplyPendingStart();
    });

    this.audio.addEventListener('playing', () => {
      if (this.mode !== 'bili-audio') return;
      this.biliPlayedOnce = true;
      this.tryApplyPendingStart();
      if (this.status !== 'playing') {
        this.setStatus('playing');
      }
    });

    this.audio.addEventListener('waiting', () => {
      if (this.mode !== 'bili-audio') return;
      if (!this.audio.paused && this.status !== 'loading') {
        this.setStatus('loading');
      }
    });

    this.audio.addEventListener('pause', () => {
      if (this.mode !== 'bili-audio' || this.audio.ended) return;
      if (this.status !== 'paused' && this.status !== 'idle') {
        this.setStatus('paused');
      }
    });

    this.audio.addEventListener('timeupdate', () => {
      if (this.mode !== 'bili-audio') return;
      const cur = Number.isFinite(this.audio.currentTime) ? this.audio.currentTime : 0;
      if (this.pendingStartSeconds >= 3 && cur < 2) return;
      const now = Date.now();
      if (now - this.lastTimeEmitAt < 500) return;
      this.lastTimeEmitAt = now;
      const dur = Number.isFinite(this.audio.duration) && this.audio.duration > 0 ? this.audio.duration : 0;
      this.cb.onProgress(cur, dur);
    });

    this.audio.addEventListener('ended', () => {
      if (this.mode !== 'bili-audio') return;
      const key = `${this.currentVideoId}#p${this.currentPage}`;
      if (this.currentVideoId && this.lastEndedKey !== key) {
        this.lastEndedKey = key;
        this.setStatus('paused');
        this.cb.onEnded();
      }
    });

    this.audio.addEventListener('error', () => {
      if (this.mode !== 'bili-audio' || !this.currentVideoId) return;
      const errCode = this.audio.error?.code || 0;
      const curPos = Number.isFinite(this.audio.currentTime) ? this.audio.currentTime : 0;
      const seq = this.playSeq;
      const vid = this.currentVideoId;
      const page = this.currentPage;
      this.cb.onDiag?.(`bili-audio error code=${errCode} playedOnce=${this.biliPlayedOnce} retried=${this.biliAudioRetried}`);

      if (this.biliPlayedOnce && !this.biliAudioRetried) {
        this.biliAudioRetried = true;
        void this.startBiliAudioStream(seq, vid, Math.floor(curPos), page);
        return;
      }
      this.fallbackToWeb(seq, vid, Math.floor(curPos > 0 ? curPos : this.pendingStartSeconds), 'bilibili', page);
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
        if (typeof msg.t === 'number') {
          this.webCurrentTime = Math.max(0, msg.t);
        }
        this.cb.onProgress(Number(msg.t) || 0, Number(msg.d) || 0);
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

  private applyAudioVolume(): void {
    this.audio.volume = Math.min(1, Math.max(0, this.volume / 100));
    this.audio.muted = this.muted;
  }

  private tryApplyPendingStart(): void {
    if (this.mode !== 'bili-audio' || this.pendingStartSeconds < 3) return;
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

  private async startBiliAudioStream(
    seq: number,
    videoId: string,
    startSeconds: number,
    page: number
  ): Promise<void> {
    try {
      const res = await ipc.resolveBiliAudio(videoId, page);
      if (seq !== this.playSeq || this.mode !== 'bili-audio') return;
      this.pendingStartSeconds = Math.max(0, Math.floor(startSeconds || 0));
      if (res.duration > 0) {
        this.cb.onMeta(videoId, '', '', res.duration);
      }
      this.applyAudioVolume();
      this.audio.src = res.streamUrl;
      await this.audio.play();
    } catch (err) {
      if (seq !== this.playSeq || this.mode !== 'bili-audio') return;
      this.cb.onDiag?.(`bili-audio resolve/play failed, fallback to web: ${String(err)}`);
      this.fallbackToWeb(seq, videoId, startSeconds, 'bilibili', page);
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
    return this.mode === 'bili-audio' ? 'stream' : 'iframe';
  }

  getCurrentTime(): number {
    if (this.mode === 'bili-audio') {
      return Number.isFinite(this.audio.currentTime) ? this.audio.currentTime : 0;
    }
    return this.webCurrentTime;
  }

  play(videoId: string, startSeconds = 0, source: MediaSource = 'bilibili', page = 1): void {
    const seq = ++this.playSeq;
    const prevMode = this.mode;
    this.currentVideoId = videoId;
    this.currentPage = Math.max(1, Math.floor(page || 1));
    this.currentSource = source;
    this.webCurrentTime = 0;
    this.pendingStartSeconds = Math.max(0, Math.floor(startSeconds || 0));
    this.biliPlayedOnce = false;
    this.biliAudioRetried = false;
    this.lastEndedKey = '';
    this.loginNotifiedFor = '';
    this.adNotifiedFor = '';
    this.lastTimeEmitAt = 0;
    this.mode = 'none';
    this.resetNativeAudio();
    this.setStatus('loading');

    if (source === 'bilibili') {
      // 切回 B站 纯音频流时立即销毁离屏 yt_web 进程释放内存
      if (prevMode === 'web') {
        void ipc.webPlayerCmd('stop').catch(() => {});
      }
      this.mode = 'bili-audio';
      void this.startBiliAudioStream(seq, videoId, startSeconds, this.currentPage);
      return;
    }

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
    if (this.mode === 'bili-audio') {
      void this.audio.play().catch((err) => {
        this.cb.onDiag?.(`bili-audio resume failed: ${String(err)}`);
        this.fallbackToWeb(
          this.playSeq,
          this.currentVideoId,
          Math.floor(this.getCurrentTime()),
          this.currentSource,
          this.currentPage
        );
      });
      return;
    }
    void ipc.webPlayerCmd('play').catch(() => {});
  }

  pause(): void {
    if (this.mode === 'bili-audio') {
      this.audio.pause();
      this.setStatus('paused');
      return;
    }
    void ipc.webPlayerCmd('pause').catch(() => {});
    this.setStatus('paused');
  }

  seekTo(seconds: number): void {
    const s = Math.max(0, seconds);
    if (this.mode === 'bili-audio') {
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
    this.applyAudioVolume();
    if (this.mode === 'web') {
      void ipc.webPlayerCmd('setVolume', this.volume).catch(() => {});
    }
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    this.applyAudioVolume();
    if (this.mode === 'web') {
      void ipc.webPlayerCmd(this.muted ? 'mute' : 'unMute').catch(() => {});
    }
  }

  stopAll(): void {
    const wasWeb = this.mode === 'web';
    this.playSeq++;
    this.mode = 'none';
    this.currentVideoId = '';
    this.currentPage = 1;
    this.webCurrentTime = 0;
    this.pendingStartSeconds = 0;
    this.resetNativeAudio();
    if (wasWeb) {
      void ipc.webPlayerCmd('stop').catch(() => {});
    }
  }
}
