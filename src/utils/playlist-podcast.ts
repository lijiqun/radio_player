import type { Playlist, PlaylistColor, Track } from '../types/models';

export const PLAYLIST_COLORS: ReadonlyArray<{ id: PlaylistColor; name: string; css: string }> = [
  { id: 'accent', name: '主题色', css: 'var(--ytj-accent)' },
  { id: 'amber', name: '琥珀', css: '#f59e0b' },
  { id: 'emerald', name: '翡翠', css: '#10b981' },
  { id: 'rose', name: '玫瑰', css: '#f43f5e' },
  { id: 'violet', name: '鸢尾', css: '#8b5cf6' },
  { id: 'cyan', name: '青岚', css: '#06b6d4' },
];

export const PODCAST_AUTO_PLAYED_RATIO = 0.92;
export const PODCAST_AUTO_PLAYED_MIN_DURATION = 30;

export function playlistColorCss(color: string): string {
  const hit = PLAYLIST_COLORS.find((c) => c.id === color);
  return hit ? hit.css : 'var(--ytj-accent)';
}

function trackKey(track?: Pick<Track, 'videoId' | 'page' | 'singleEpisode'> | null): string {
  const vid = (track?.videoId || '').trim();
  if (!vid) return '';
  if (track?.singleEpisode) {
    return `${vid}#p${Math.max(1, Math.floor(track.page || 1))}`;
  }
  return vid;
}

export function shouldAutoMarkPodcastPlayed(currentTime: number, duration: number): boolean {
  if (!Number.isFinite(currentTime) || !Number.isFinite(duration)) return false;
  if (duration < PODCAST_AUTO_PLAYED_MIN_DURATION) return false;
  return currentTime / duration >= PODCAST_AUTO_PLAYED_RATIO;
}

export function toggleTrackInPlaylist(
  playlists: Playlist[],
  playlistId: string,
  track: Track,
  nowTs = Math.floor(Date.now() / 1000)
): { playlists: Playlist[]; added: boolean } {
  const key = trackKey(track);
  if (!key) return { playlists, added: false };
  let added = false;
  const next = playlists.map((pl) => {
    if (pl.id !== playlistId) return pl;
    const exists = pl.items.some((it) => trackKey(it) === key);
    if (exists) {
      added = false;
      return {
        ...pl,
        items: pl.items.filter((it) => trackKey(it) !== key),
        updatedAt: nowTs,
      };
    }
    added = true;
    return {
      ...pl,
      items: [{ ...track }, ...pl.items],
      updatedAt: nowTs,
    };
  });
  return { playlists: next, added };
}

export function isTrackInAnyPlaylist(
  playlists: Playlist[],
  track?: Pick<Track, 'videoId' | 'page' | 'singleEpisode'> | null
): boolean {
  const key = trackKey(track);
  if (!key) return false;
  return playlists.some((pl) => pl.items.some((it) => trackKey(it) === key));
}

export function filterPodcastEpisodesByPlayed<T extends { videoId: string }>(
  episodes: T[],
  playedIds: Set<string>,
  includePlayed: boolean
): T[] {
  if (includePlayed) return episodes;
  return episodes.filter((ep) => !playedIds.has(ep.videoId));
}
