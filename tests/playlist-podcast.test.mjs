import assert from 'node:assert/strict';
import test from 'node:test';
import {
  filterPodcastEpisodesByPlayed,
  isTrackInAnyPlaylist,
  playlistColorCss,
  shouldAutoMarkPodcastPlayed,
  toggleTrackInPlaylist,
} from '../src/utils/playlist-podcast.ts';

test('auto-mark podcast played requires duration >= 30s and ratio >= 92%', () => {
  assert.equal(shouldAutoMarkPodcastPlayed(28, 29), false);
  assert.equal(shouldAutoMarkPodcastPlayed(91, 100), false);
  assert.equal(shouldAutoMarkPodcastPlayed(92, 100), true);
  assert.equal(shouldAutoMarkPodcastPlayed(552, 600), true);
  assert.equal(shouldAutoMarkPodcastPlayed(Number.NaN, 100), false);
  assert.equal(shouldAutoMarkPodcastPlayed(100, 0), false);
});

test('toggleTrackInPlaylist isolates single-episode Bilibili tracks from whole video', () => {
  const whole = { videoId: 'BV1multi00001', title: '全集', channel: 'UP', duration: '', vc: 0 };
  const ep3 = {
    videoId: 'BV1multi00001',
    title: 'P3',
    channel: 'UP',
    duration: '04:00',
    vc: 0,
    page: 3,
    singleEpisode: true,
  };
  const initial = [{ id: 'pl-1', name: '写代码', color: 'emerald', items: [], createdAt: 1, updatedAt: 1 }];

  const r1 = toggleTrackInPlaylist(initial, 'pl-1', whole, 10);
  assert.equal(r1.added, true);
  assert.equal(r1.playlists[0].items.length, 1);
  assert.equal(isTrackInAnyPlaylist(r1.playlists, whole), true);
  assert.equal(isTrackInAnyPlaylist(r1.playlists, ep3), false);

  const r2 = toggleTrackInPlaylist(r1.playlists, 'pl-1', ep3, 11);
  assert.equal(r2.added, true);
  assert.equal(r2.playlists[0].items.length, 2);
  assert.equal(isTrackInAnyPlaylist(r2.playlists, ep3), true);

  const r3 = toggleTrackInPlaylist(r2.playlists, 'pl-1', ep3, 12);
  assert.equal(r3.added, false);
  assert.equal(r3.playlists[0].items.length, 1);
  assert.equal(isTrackInAnyPlaylist(r3.playlists, whole), true);
  assert.equal(isTrackInAnyPlaylist(r3.playlists, ep3), false);
});

test('filterPodcastEpisodesByPlayed respects includePlayed flag', () => {
  const eps = [{ videoId: 'ep1' }, { videoId: 'ep2' }, { videoId: 'ep3' }];
  const played = new Set(['ep2']);
  assert.deepEqual(filterPodcastEpisodesByPlayed(eps, played, false), [
    { videoId: 'ep1' },
    { videoId: 'ep3' },
  ]);
  assert.equal(filterPodcastEpisodesByPlayed(eps, played, true).length, 3);
});

test('playlistColorCss falls back to theme accent token', () => {
  assert.equal(playlistColorCss('emerald'), '#10b981');
  assert.equal(playlistColorCss('unknown'), 'var(--ytj-accent)');
});
