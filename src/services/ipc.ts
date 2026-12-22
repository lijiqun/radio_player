import { invoke } from '@tauri-apps/api/core';
import type {
  AppSettings,
  BootstrapPayload,
  PersistedState,
  PlaybackSnapshot,
  ProxyTestResult,
  SearchResponse,
  StreamResolveResult,
  Track,
  VideoDetail,
  YtdlpStatus,
} from '../types/models';

export const ipc = {
  getBootstrapState: () => invoke<BootstrapPayload>('get_bootstrap_state'),
  getPlaybackSnapshot: () => invoke<PlaybackSnapshot>('get_playback_snapshot'),
  syncPlaybackSnapshot: (snapshot: PlaybackSnapshot) =>
    invoke<void>('sync_playback_snapshot', { snapshot }),

  searchVideos: (q: string) => invoke<SearchResponse>('search_videos', { q }),
  searchMore: () => invoke<SearchResponse>('search_more'),
  searchSuggest: (q: string) => invoke<string[]>('search_suggest', { q }),
  getVideoDetail: (videoId: string) => invoke<VideoDetail>('get_video_detail', { videoId }),
  getAuthorVideos: (videoId: string, author: string, preferHot: boolean) =>
    invoke<Track[]>('get_author_videos', { videoId, author, preferHot }),
  batchFillDurations: (videoIds: string[]) =>
    invoke<Record<string, string>>('batch_fill_durations', { videoIds }),

  resolveAudioStream: (videoId: string) =>
    invoke<StreamResolveResult>('resolve_audio_stream', { videoId }),
  checkYtdlpStatus: () => invoke<YtdlpStatus>('check_ytdlp_status'),
  updateYtdlp: () => invoke<YtdlpStatus>('update_ytdlp'),
  testProxy: (proxyMode: string, customProxy: string) =>
    invoke<ProxyTestResult>('test_proxy', { proxyMode, customProxy }),

  saveQueue: (queue: Track[], qIndex: number) =>
    invoke<void>('save_queue', { queue, qIndex }),
  saveFavorites: (favorites: Track[]) => invoke<void>('save_favorites', { favorites }),
  saveProgress: (videoId: string, seconds: number) =>
    invoke<void>('save_progress', { videoId, seconds: Math.round(seconds) }),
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
  getPetDragOrigin: () => invoke<[number, number, number] | null>('get_pet_drag_origin'),
  expandPetForDrag: () => invoke<[number, number, number] | null>('expand_pet_for_drag'),
  movePetWindow: (physX: number, physY: number) =>
    invoke<void>('move_pet_window', { physX, physY }),
  finishPetDrag: () => invoke<boolean>('finish_pet_drag'),
  setPetEdgeDock: (dock: boolean) => invoke<void>('set_pet_edge_dock', { dock }),
  webPlayerLoad: (videoId: string, startSeconds: number, volume: number, muted: boolean) =>
    invoke<void>('web_player_load', {
      videoId,
      startSeconds: Math.floor(startSeconds || 0),
      volume: Math.min(100, Math.max(0, Math.round(volume))),
      muted: !!muted,
    }),
  webPlayerCmd: (cmd: string, arg?: number) =>
    invoke<void>('web_player_cmd', { cmd, arg: arg ?? null }),
  openYoutubeLogin: () => invoke<void>('open_youtube_login'),
  saveYtdlpCookies: (content: string) => invoke<void>('save_ytdlp_cookies', { content }),
  clearYtdlpCookies: () => invoke<void>('clear_ytdlp_cookies'),
  logFrontendDiag: (windowLabel: string, message: string) =>
    invoke<void>('log_frontend_diag', { windowLabel, message }).catch(() => {}),
  quitApp: () => invoke<void>('quit_app'),
};
