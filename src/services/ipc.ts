import { invoke } from '@tauri-apps/api/core';
import type {
  AppSettings,
  BiliAudioStream,
  BootstrapPayload,
  CollectionProgress,
  DirectAudioStream,
  LocalImportResult,
  MediaSource,
  OpmlCandidate,
  PersistedState,
  PlaybackSnapshot,
  Playlist,
  PodcastEpisodeItem,
  PodcastOverview,
  PodcastRefreshResult,
  ProxyTestResult,
  SearchResponse,
  SimilarResponse,
  Track,
  VideoDetail,
} from '../types/models';

export const ipc = {
  getBootstrapState: () => invoke<BootstrapPayload>('get_bootstrap_state'),
  getPlaybackSnapshot: () => invoke<PlaybackSnapshot>('get_playback_snapshot'),
  syncPlaybackSnapshot: (snapshot: PlaybackSnapshot) =>
    invoke<void>('sync_playback_snapshot', { snapshot }),

  searchVideos: (q: string, source?: MediaSource) =>
    invoke<SearchResponse>('search_videos', { q, source: source ?? null }),
  searchMore: () => invoke<SearchResponse>('search_more'),
  searchSuggest: (q: string, source?: MediaSource) =>
    invoke<string[]>('search_suggest', { q, source: source ?? null }),
  getVideoDetail: (videoId: string, source?: MediaSource) =>
    invoke<VideoDetail>('get_video_detail', { videoId, source: source ?? null }),
  getAuthorVideos: (videoId: string, author: string, preferHot: boolean, source?: MediaSource) =>
    invoke<Track[]>('get_author_videos', { videoId, author, preferHot, source: source ?? null }),
  getSimilarVideos: (videoId: string, title: string, channel: string, source: MediaSource) =>
    invoke<SimilarResponse>('get_similar_videos', { videoId, title, channel, source }),
  batchFillDurations: (videoIds: string[]) =>
    invoke<Record<string, string>>('batch_fill_durations', { videoIds }),

  testProxy: (proxyMode: string, customProxy: string) =>
    invoke<ProxyTestResult>('test_proxy', { proxyMode, customProxy }),

  saveQueue: (queue: Track[], qIndex: number) =>
    invoke<void>('save_queue', { queue, qIndex }),
  saveFavorites: (favorites: Track[]) => invoke<void>('save_favorites', { favorites }),
  savePlaylists: (playlists: Playlist[]) =>
    invoke<Playlist[]>('save_playlists', { playlists }),
  exportPlaylistFile: (playlistId: string) =>
    invoke<boolean>('export_playlist_file', { playlistId }),
  importPlaylistFile: () => invoke<Playlist | null>('import_playlist_file'),
  saveRecentHistory: (history: Track[]) => invoke<void>('save_recent_history', { history }),
  saveProgress: (videoId: string, seconds: number) =>
    invoke<void>('save_progress', { videoId, seconds: Math.round(seconds) }),
  saveCollectionProgress: (key: string, progress: CollectionProgress | null) =>
    invoke<void>('save_collection_progress', { key, progress }),
  clearAllProgress: () => invoke<number>('clear_all_progress'),
  saveSearchHistory: (history: string[]) => invoke<void>('save_search_history', { history }),
  saveLastSession: (item: Track | null, ts: number) =>
    invoke<void>('save_last_session', { item, ts }),
  saveSettings: (settings: AppSettings) => invoke<void>('save_settings', { settings }),
  exportBackup: () => invoke<string>('export_backup'),
  importBackup: (jsonStr: string) => invoke<PersistedState>('import_backup', { jsonStr }),

  togglePanel: () => invoke<void>('toggle_panel'),
  hidePanel: () => invoke<void>('hide_panel'),
  resizeAndAnchorPanel: (height: number) => invoke<void>('resize_and_anchor_panel', { height }),
  showHud: () => invoke<void>('show_hud'),
  hideHud: () => invoke<void>('hide_hud'),
  hideTrayMenu: () => invoke<void>('hide_tray_menu'),
  openTrayMenuAtCursor: () => invoke<void>('open_tray_menu_at_cursor'),
  trayMenuAction: (action: string) => invoke<void>('tray_menu_action', { action }),
  getPetDragOrigin: () => invoke<[number, number] | null>('get_pet_drag_origin'),
  expandPetForDrag: () => invoke<[number, number] | null>('expand_pet_for_drag'),
  movePetWindow: (offsetX: number, offsetY: number) =>
    invoke<void>('move_pet_window', { offsetX, offsetY }),
  finishPetDrag: () => invoke<boolean>('finish_pet_drag'),
  setPetEdgeDock: (dock: boolean) => invoke<void>('set_pet_edge_dock', { dock }),
  resolveBiliAudio: (videoId: string, page?: number) =>
    invoke<BiliAudioStream>('resolve_bili_audio', {
      videoId,
      page: page && page >= 1 ? Math.floor(page) : 1,
    }),
  pickLocalFiles: () => invoke<LocalImportResult>('pick_local_files'),
  pickLocalFolder: () => invoke<LocalImportResult>('pick_local_folder'),
  importLocalPaths: (paths: string[]) => invoke<LocalImportResult>('import_local_paths', { paths }),
  removeLocalTrack: (videoId: string) => invoke<Track[]>('remove_local_track', { videoId }),
  removeLocalTracks: (videoIds: string[]) => invoke<Track[]>('remove_local_tracks', { videoIds }),
  checkLocalMissing: () => invoke<string[]>('check_local_missing'),
  pruneLocalMissing: () => invoke<LocalImportResult>('prune_local_missing'),
  resolveLocalAudio: (localPath: string) =>
    invoke<DirectAudioStream>('resolve_local_audio', { localPath }),
  revealLocalFile: (localPath: string) => invoke<void>('reveal_local_file', { localPath }),
  clearLocalLibrary: () => invoke<number>('clear_local_library'),
  getPodcastOverview: () => invoke<PodcastOverview>('get_podcast_overview'),
  getPodcastFeedEpisodes: (feedId: string) =>
    invoke<PodcastEpisodeItem[]>('get_podcast_feed_episodes', { feedId }),
  resolveXiaoyuzhouEpisode: (url: string) =>
    invoke<PodcastEpisodeItem>('resolve_xiaoyuzhou_episode', { url }),
  subscribePodcastInput: (input: string) =>
    invoke<PodcastOverview>('subscribe_podcast_input', { input }),
  refreshPodcasts: (feedId: string | null, force: boolean) =>
    invoke<PodcastRefreshResult>('refresh_podcasts', { feedId, force }),
  clearPodcastCache: () => invoke<PodcastOverview>('clear_podcast_cache'),
  clearPodcastFeeds: () => invoke<PodcastOverview>('clear_podcast_feeds'),
  markPodcastFeedRead: (feedId: string) =>
    invoke<PodcastOverview>('mark_podcast_feed_read', { feedId }),
  savePodcastPlayedIds: (ids: string[]) =>
    invoke<string[]>('save_podcast_played_ids', { ids }),
  markPodcastEpisodePlayed: (videoId: string, played: boolean) =>
    invoke<string[]>('mark_podcast_episode_played', { videoId, played }),
  removePodcastFeed: (feedId: string) =>
    invoke<PodcastOverview>('remove_podcast_feed', { feedId }),
  pickOpmlFile: () => invoke<OpmlCandidate[]>('pick_opml_file'),
  importOpmlFeeds: (items: OpmlCandidate[]) =>
    invoke<PodcastRefreshResult>('import_opml_feeds', { items }),
  resolvePodcastAudio: (audioUrl: string) =>
    invoke<DirectAudioStream>('resolve_podcast_audio', { audioUrl }),
  webPlayerLoad: (
    videoId: string,
    startSeconds: number,
    volume: number,
    muted: boolean,
    source?: MediaSource,
    page?: number
  ) =>
    invoke<void>('web_player_load', {
      videoId,
      startSeconds: Math.floor(startSeconds || 0),
      volume: Math.min(100, Math.max(0, Math.round(volume))),
      muted: !!muted,
      source: source ?? null,
      page: page && page >= 1 ? Math.floor(page) : 1,
    }),
  webPlayerCmd: (cmd: string, arg?: number) =>
    invoke<void>('web_player_cmd', { cmd, arg: arg ?? null }),
  openYoutubeLogin: () => invoke<void>('open_youtube_login'),
  openBilibiliLogin: () => invoke<void>('open_bilibili_login'),
  openDataDir: () => invoke<void>('open_data_dir'),
  logFrontendDiag: (windowLabel: string, message: string) =>
    invoke<void>('log_frontend_diag', { windowLabel, message }).catch(() => {}),
  quitApp: () => invoke<void>('quit_app'),
};
