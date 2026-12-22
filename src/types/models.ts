export interface Track {
  videoId: string;
  title: string;
  channel: string;
  duration: string;
  vc: number;
  pub?: string;
}

export interface Chapter {
  t: number;
  title: string;
}

export interface SearchResponse {
  items: Track[];
  hasMore: boolean;
  mode: string;
}

export interface VideoDetail {
  videoId: string;
  chapters: Chapter[];
  channelId: string | null;
  duration: string | null;
}

export interface LastSession {
  item: Track;
  ts: number;
}

export type PlayMode = 'seq' | 'all' | 'one';
export type SearchSort = 'rel' | 'hot' | 'new';
export type ArtistSort = 'hot' | 'new';
export type EngineMode = 'auto' | 'stream' | 'iframe';
export type ProxyMode = 'system' | 'custom' | 'direct';
export type PlaybackStatus = 'idle' | 'loading' | 'playing' | 'paused';
export type ActiveEngine = 'stream' | 'iframe';

export interface AppSettings {
  theme: string;
  playMode: PlayMode;
  artistSort: ArtistSort;
  engineMode: EngineMode;
  proxyMode: ProxyMode;
  customProxy: string;
  apiKey: string;
  volume: number;
  autostart: boolean;
  petX: number | null;
  petY: number | null;
  petEdgeDocked: boolean;
  ytdlpCookieSource?: string;
}

export interface PersistedState {
  settings: AppSettings;
  queue: Track[];
  qIndex: number;
  favorites: Track[];
  progressMap: Record<string, number>;
  searchHistory: string[];
  lastSession: LastSession | null;
}

export interface BootstrapPayload {
  state: PersistedState;
  localServerPort: number;
  effectiveProxy: string | null;
}

export interface PlaybackSnapshot {
  item: Track | null;
  status: PlaybackStatus;
  currentTime: number;
  duration: number;
  volume: number;
  muted: boolean;
  engine: ActiveEngine;
  chapters: Chapter[];
}

export interface YtdlpStatus {
  installed: boolean;
  path: string | null;
  version: string | null;
}

export interface StreamResolveResult {
  engine: ActiveEngine;
  streamUrl: string | null;
  title: string | null;
  channel: string | null;
  duration: number | null;
  fallbackReason: string | null;
}

export interface ProxyTestResult {
  ok: boolean;
  latencyMs: number;
  effectiveProxy: string | null;
  message: string;
}

export interface ToastPayload {
  msg: string;
  level?: 'info' | 'success' | 'error';
}

export interface ThemeMeta {
  id: string;
  name: string;
  orb: string;
}

export function createDefaultPersistedState(): PersistedState {
  return {
    settings: {
      theme: 'dark',
      playMode: 'seq',
      artistSort: 'hot',
      engineMode: 'auto',
      proxyMode: 'system',
      customProxy: '',
      apiKey: '',
      volume: 100,
      autostart: false,
      petX: null,
      petY: null,
      petEdgeDocked: false,
      ytdlpCookieSource: 'none',
    },
    queue: [],
    qIndex: -1,
    favorites: [],
    progressMap: {},
    searchHistory: [],
    lastSession: null,
  };
}
