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
 * 双源网页播放引擎宿主：
 * 直接驱动离屏官方 YouTube / 哔哩哔哩 网页窗口 (`yt_web`)，按音源自动切换。
 */
export class DualAudioEngine {
  private volume = 100;
  private muted = false;
  private status: PlaybackStatus = 'idle';
  private currentVideoId = '';
  private currentPage = 1;
  private webCurrentTime = 0;
  private lastEndedVid = '';
  private loginNotifiedFor = '';
  private adNotifiedFor = '';
  private cb: EngineCallbacks;

  constructor(cb: EngineCallbacks) {
    this.cb = cb;
    this.bindWebPlayerEvents();
  }

  private bindWebPlayerEvents(): void {
    void listen<YtWebStatePayload>('yt-web:state', (ev) => {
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
        this.lastEndedVid = '';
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
          if (this.currentVideoId && this.lastEndedVid !== this.currentVideoId) {
            this.lastEndedVid = this.currentVideoId;
            this.setStatus('paused');
            this.cb.onEnded();
          }
          break;
      }
    });
  }

  private setStatus(next: PlaybackStatus): void {
    this.status = next;
    this.cb.onStatus(next);
  }

  getActiveEngine(): ActiveEngine {
    return 'iframe';
  }

  getCurrentTime(): number {
    return this.webCurrentTime;
  }

  play(videoId: string, startSeconds = 0, source: MediaSource = 'youtube', page = 1): void {
    this.currentVideoId = videoId;
    this.currentPage = Math.max(1, Math.floor(page || 1));
    this.webCurrentTime = 0;
    this.lastEndedVid = '';
    this.loginNotifiedFor = '';
    this.adNotifiedFor = '';
    this.setStatus('loading');
    void ipc.webPlayerLoad(videoId, startSeconds, this.volume, this.muted, source, this.currentPage).catch((err) => {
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
    void ipc.webPlayerCmd('play').catch(() => {});
  }

  pause(): void {
    void ipc.webPlayerCmd('pause').catch(() => {});
    this.setStatus('paused');
  }

  seekTo(seconds: number): void {
    const s = Math.max(0, seconds);
    void ipc.webPlayerCmd('seekTo', s).catch(() => {});
  }

  setVolume(vol: number): void {
    this.volume = Math.min(100, Math.max(0, Math.round(vol)));
    void ipc.webPlayerCmd('setVolume', this.volume).catch(() => {});
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    void ipc.webPlayerCmd(this.muted ? 'mute' : 'unMute').catch(() => {});
  }

  stopAll(): void {
    this.currentVideoId = '';
    this.currentPage = 1;
    this.webCurrentTime = 0;
    void ipc.webPlayerCmd('stop').catch(() => {});
  }
}
