export type MediaSource = 'youtube' | 'bilibili' | 'podcast' | 'local';
export type TrayIconId = '10' | '01' | '04';
export type PetStyle = 'mini' | 'full';

export interface Track {
  videoId: string;
  title: string;
  channel: string;
  duration: string;
  vc: number;
  pub?: string;
  source?: MediaSource;
  thumb?: string;
  page?: number;
  singleEpisode?: boolean;
  localPath?: string;
  localFolder?: string;
  audioUrl?: string;
  feedUrl?: string;
}

export interface Episode {
  index: number;
  videoId: string;
  page: number;
  title: string;
  duration: number;
}

export interface CollectionProgress {
  videoId: string;
  page: number;
  seconds: number;
  title?: string;
  updatedAt?: number;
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

export interface BiliAudioStream {
  streamUrl: string;
  duration: number;
  cid: number;
  mimeType: string;
}

export interface DirectAudioStream {
  streamUrl: string;
  duration: number;
  mimeType: string;
}

export interface LocalImportResult {
  added: number;
  skipped: number;
  library: Track[];
}

export interface PodcastFeed {
  id: string;
  title: string;
  feedUrl: string;
  kind: 'rss' | 'youtube' | 'bilibili' | 'xiaoyuzhou' | string;
  author: string;
  thumb: string;
  lastFetchedAt: number;
  etag?: string | null;
  lastModified?: string | null;
  latestPubTs: number;
  itemCount: number;
  unreadCount?: number;
}

export interface PodcastEpisodeItem {
  videoId: string;
  title: string;
  feedId: string;
  feedTitle: string;
  channel: string;
  duration: string;
  durationSecs: number;
  pubText: string;
  pubTs: number;
  source: MediaSource;
  audioUrl: string;
  feedUrl: string;
  thumb: string;
  chapters: Chapter[];
}

export interface OpmlCandidate {
  title: string;
  feedUrl: string;
  kind: string;
  category: string;
  selected: boolean;
}

export interface PodcastOverview {
  feeds: PodcastFeed[];
  recentItems: PodcastEpisodeItem[];
}

export interface PodcastRefreshResult {
  updatedFeeds: number;
  failedFeeds: number;
  skipped304: number;
  newItems: number;
  overview: PodcastOverview;
}

export interface PodcastRefreshProgress {
  feedId: string;
  done: number;
  total: number;
  newItems: number;
  overview: PodcastOverview;
}

export interface SimilarResponse {
  items: Track[];
  tags: string[];
  source: MediaSource;
  seedTitle: string;
  filteredKnown: number;
}

export interface VideoDetail {
  videoId: string;
  chapters: Chapter[];
  channelId: string | null;
  duration: string | null;
  title?: string | null;
  channel?: string | null;
  thumb?: string | null;
  episodes?: Episode[];
  collectionKind?: 'part' | 'season' | '';
  collectionKey?: string;
  collectionTitle?: string | null;
}

export interface LastSession {
  item: Track;
  ts: number;
}

export type PlayMode = 'seq' | 'all' | 'one';
export type EpisodePlayMode = 'seq' | 'shuffle' | 'one';
export type SearchSort = 'rel' | 'hot' | 'new';
export type ArtistSort = 'hot' | 'new';
export type EngineMode = 'auto' | 'stream' | 'iframe';
export type ProxyMode = 'system' | 'custom' | 'direct';
export type PlaybackStatus = 'idle' | 'loading' | 'playing' | 'paused';
export type ActiveEngine = 'stream' | 'iframe';
export type RowState = '' | 'loading' | 'playing' | 'queued';

export type AmbientTrackId = 'rain' | 'wind' | 'fire' | 'vinyl';

export interface AmbientSettings {
  rain: number;
  wind: number;
  fire: number;
  vinyl: number;
  master: number;
  muted: boolean;
}

export interface AmbientRuntimeState extends AmbientSettings {
  enabled: boolean;
  running: boolean;
}

export interface SpectrumPayload {
  bass: number;
  mid: number;
  high: number;
  bars: number[];
  live: boolean;
}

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
  source: MediaSource;
  trayIcon?: TrayIconId;
  showTrayIcon?: boolean;
  petStyle?: PetStyle;
  episodeShuffle?: boolean;
  episodePlayMode?: EpisodePlayMode;
  enableSmtc?: boolean;
  enableLoudnessNorm?: boolean;
  enableAudioFade?: boolean;
  enablePetEasterEggs?: boolean;
  enableSpectrum?: boolean;
  ambient?: AmbientSettings;
}

export type PlaylistColor = 'accent' | 'amber' | 'emerald' | 'rose' | 'violet' | 'cyan';

export interface Playlist {
  id: string;
  name: string;
  color: PlaylistColor | string;
  items: Track[];
  createdAt: number;
  updatedAt: number;
}

export interface PersistedState {
  settings: AppSettings;
  queue: Track[];
  qIndex: number;
  favorites: Track[];
  playlists?: Playlist[];
  recentHistory: Track[];
  localLibrary: Track[];
  podcastFeeds?: PodcastFeed[];
  podcastPlayedIds?: string[];
  progressMap: Record<string, number>;
  collectionProgress: Record<string, CollectionProgress>;
  searchHistory: string[];
  lastSession: LastSession | null;
}

export interface BootstrapPayload {
  state: PersistedState;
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
  episodes: Episode[];
  activeEpisodeVideoId: string;
  activeEpisodePage: number;
  collectionKind: string;
  collectionTitle: string;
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
      source: 'bilibili',
      trayIcon: '10',
      showTrayIcon: false,
      petStyle: 'mini',
      episodeShuffle: false,
      episodePlayMode: 'seq',
      enableSmtc: false,
      enableLoudnessNorm: true,
      enableAudioFade: true,
      enablePetEasterEggs: true,
      enableSpectrum: true,
      ambient: { rain: 0, wind: 0, fire: 0, vinyl: 0, master: 72, muted: false },
    },
    queue: [],
    qIndex: -1,
    favorites: [],
    playlists: [],
    recentHistory: [],
    localLibrary: [],
    podcastFeeds: [],
    podcastPlayedIds: [],
    progressMap: {},
    collectionProgress: {},
    searchHistory: [],
    lastSession: null,
  };
}
