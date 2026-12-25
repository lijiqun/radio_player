import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';

const WEB_PLAYER_RS = path.resolve('src-tauri/src/engine/web_player.rs');

function extractBridgeJs() {
  const rs = fs.readFileSync(WEB_PLAYER_RS, 'utf8');
  const startMarker = 'const YT_WEB_BRIDGE_JS: &str = r#"';
  const startIdx = rs.indexOf(startMarker);
  assert.ok(startIdx >= 0, 'YT_WEB_BRIDGE_JS start marker not found');
  const bodyStart = startIdx + startMarker.length;
  const endMarker = '\n"#;';
  const endIdx = rs.indexOf(endMarker, bodyStart);
  assert.ok(endIdx > bodyStart, 'YT_WEB_BRIDGE_JS end marker not found');
  return rs.slice(bodyStart, endIdx);
}

function createHarness(initialUrl = 'https://www.youtube.com/watch?v=testVid00001') {
  const bridgeJs = extractBridgeJs();
  let now = 1_700_000_000_000;
  let nextTimerId = 1;
  const timers = new Map();
  const storage = new Map();
  const emitted = [];
  const calls = {
    setPlaybackQuality: [],
    setPlaybackQualityRange: [],
    loadVideoById: [],
    seekTo: [],
    locationReplace: [],
    videoPlay: 0,
    videoPause: 0,
  };

  const urlObj = new URL(initialUrl);
  const location = {
    get href() { return urlObj.href; },
    get hostname() { return urlObj.hostname; },
    get pathname() { return urlObj.pathname; },
    get search() { return urlObj.search; },
    get hash() { return urlObj.hash; },
    replace(next) {
      calls.locationReplace.push(String(next));
      const parsed = new URL(String(next), urlObj.href);
      urlObj.href = parsed.href;
    },
  };

  const adClasses = new Set();
  const playerState = {
    mpState: 1,
    videoId: urlObj.searchParams.get('v') || 'testVid00001',
    isLive: false,
    duration: 600,
    title: 'Test Song',
    author: 'Test Channel',
    levels: ['hd720', 'medium', 'small', 'tiny', 'auto'],
  };

  const mp = {
    classList: {
      contains(cls) { return adClasses.has(cls); },
      add(cls) { adClasses.add(cls); },
      remove(cls) { adClasses.delete(cls); },
    },
    getPlayerState() { return playerState.mpState; },
    getVideoData() {
      return {
        video_id: playerState.videoId,
        title: playerState.title,
        author: playerState.author,
        isLive: playerState.isLive,
      };
    },
    getDuration() { return playerState.duration; },
    getAvailableQualityLevels() { return playerState.levels; },
    setPlaybackQuality(q) { calls.setPlaybackQuality.push(q); },
    setPlaybackQualityRange(minQ, maxQ) { calls.setPlaybackQualityRange.push([minQ, maxQ]); },
    loadVideoById(opts) {
      calls.loadVideoById.push(opts);
      if (opts && opts.videoId) playerState.videoId = opts.videoId;
      if (opts && typeof opts.startSeconds === 'number') video.currentTime = opts.startSeconds;
    },
    seekTo(sec, allowSeekAhead) {
      calls.seekTo.push({ sec, allowSeekAhead });
      video.currentTime = sec;
    },
    playVideo() { video.paused = false; },
    pauseVideo() { video.paused = true; },
    stopVideo() { video.paused = true; },
    setVolume(v) { video.volume = Math.max(0, Math.min(1, v / 100)); },
    mute() { video.muted = true; },
    unMute() { video.muted = false; },
  };

  const video = {
    currentTime: 0,
    duration: 600,
    readyState: 4,
    networkState: 1,
    paused: false,
    ended: false,
    muted: false,
    volume: 1,
    playbackRate: 1,
    error: null,
    play() {
      calls.videoPlay += 1;
      video.paused = false;
      return Promise.resolve();
    },
    pause() {
      calls.videoPause += 1;
      video.paused = true;
    },
  };

  let rawTitle = '';
  const document = {
    head: { appendChild() {} },
    hidden: false,
    visibilityState: 'visible',
    get title() { return rawTitle; },
    set title(val) {
      rawTitle = String(val);
      if (rawTitle.startsWith('__RP_YT__')) {
        emitted.push(JSON.parse(rawTitle.slice('__RP_YT__'.length)));
      }
    },
    addEventListener() {},
    getElementById(id) {
      if (id === 'movie_player') return mp;
      if (id === 'rp-yt-lite-style' || id === 'rp-bili-lite-style') return {};
      return null;
    },
    querySelector(sel) {
      if (sel === 'video.html5-main-video') return video;
      if (sel === '.bpx-player-video-wrap video' || sel === 'video') return video;
      return null;
    },
    querySelectorAll() { return []; },
    createElement() { return { id: '', textContent: '', remove() {} }; },
  };

  const sessionStorage = {
    getItem(k) { return storage.has(k) ? storage.get(k) : null; },
    setItem(k, v) { storage.set(String(k), String(v)); },
    removeItem(k) { storage.delete(String(k)); },
  };

  const history = {
    replaceState(_state, _title, next) {
      if (next) {
        const parsed = new URL(String(next), urlObj.href);
        urlObj.href = parsed.href;
      }
    },
  };

  class FakeDate extends Date {
    constructor(...args) {
      if (args.length === 0) super(now);
      else super(...args);
    }
    static now() { return now; }
  }

  function scheduleTimer(fn, delay, interval) {
    const id = nextTimerId++;
    const ms = Math.max(0, Number(delay) || 0);
    timers.set(id, { fn, at: now + ms, interval, step: ms });
    return id;
  }

  function cancelTimer(id) {
    timers.delete(id);
  }

  const windowObj = {
    location,
    history,
    document,
    sessionStorage,
    navigator: { mediaSession: { metadata: null, setPositionState() {} } },
    addEventListener() {},
    ytInitialPlayerResponse: {
      playabilityStatus: { status: 'OK', reason: '' },
      videoDetails: { videoId: playerState.videoId },
    },
    setTimeout: (fn, delay) => scheduleTimer(fn, delay, false),
    clearTimeout: cancelTimer,
    setInterval: (fn, delay) => scheduleTimer(fn, delay, true),
    clearInterval: cancelTimer,
  };

  const context = {
    window: windowObj,
    document,
    location,
    history,
    sessionStorage,
    navigator: windowObj.navigator,
    URL,
    URLSearchParams,
    Date: FakeDate,
    setTimeout: windowObj.setTimeout,
    clearTimeout: windowObj.clearTimeout,
    setInterval: windowObj.setInterval,
    clearInterval: windowObj.clearInterval,
    console,
  };

  vm.runInNewContext(bridgeJs, context, { filename: 'YT_WEB_BRIDGE_JS' });

  function advanceBy(ms) {
    const target = now + Math.max(0, ms);
    let safety = 0;
    while (safety++ < 500) {
      let nextId = null;
      let nextTimer = null;
      for (const [id, entry] of timers.entries()) {
        if (entry.at <= target && (!nextTimer || entry.at < nextTimer.at)) {
          nextId = id;
          nextTimer = entry;
        }
      }
      if (!nextTimer) break;
      now = nextTimer.at;
      if (nextTimer.interval) {
        nextTimer.at = now + Math.max(1, nextTimer.step);
      } else {
        timers.delete(nextId);
      }
      nextTimer.fn();
    }
    now = target;
  }

  return {
    window: windowObj,
    mp,
    video,
    playerState,
    adClasses,
    sessionStorage,
    emitted,
    calls,
    advanceBy,
    lastState() { return emitted[emitted.length - 1]; },
  };
}

test('1. does not switch playback quality mid-playback and pre-seeds sessionStorage yt-player-quality', () => {
  const h = createHarness();
  h.video.currentTime = 10;
  h.video.duration = 240;
  h.playerState.duration = 240;
  h.video.readyState = 4;
  h.video.paused = false;
  h.playerState.mpState = 1;

  h.advanceBy(2000);
  assert.equal(h.lastState().st, 'playing');
  assert.equal(h.calls.setPlaybackQuality.length, 0, 'must not call setPlaybackQuality after playback starts');
  assert.equal(h.calls.setPlaybackQualityRange.length, 0, 'must not call setPlaybackQualityRange after playback starts');

  const rawSeed = h.sessionStorage.getItem('yt-player-quality');
  assert.ok(rawSeed, 'expected yt-player-quality to be pre-seeded in sessionStorage');
  const parsedSeed = JSON.parse(rawSeed);
  const qualityData = JSON.parse(parsedSeed.data);
  assert.equal(qualityData.quality, 144);
  assert.equal(qualityData.previousQuality, 144);
});

test('2. SPA switch passes suggestedQuality: tiny to loadVideoById', () => {
  const h = createHarness();
  h.advanceBy(500);
  h.window.__rpYtLoad(
    'nextVid00002',
    30,
    80,
    false,
    'https://www.youtube.com/watch?v=nextVid00002',
    true
  );
  assert.equal(h.calls.loadVideoById.length, 1);
  assert.deepEqual({ ...h.calls.loadVideoById[0] }, {
    videoId: 'nextVid00002',
    startSeconds: 30,
    suggestedQuality: 'tiny',
  });
});

test('3. mid-roll ad preserves content time/duration and recovers post-ad rewind', () => {
  const h = createHarness();
  h.video.duration = 600;
  h.playerState.duration = 600;
  h.video.currentTime = 185;
  h.advanceBy(1500);
  assert.equal(h.lastState().st, 'playing');
  assert.equal(h.lastState().t, 185);

  // Mid-roll ad starts with short ad video
  h.adClasses.add('ad-showing');
  h.video.duration = 15;
  h.video.currentTime = 1;
  h.advanceBy(1100);
  const adState = h.lastState();
  assert.equal(adState.ad, 1);
  assert.equal(adState.t, 185, 'must preserve last content time during mid-roll ad');
  assert.equal(adState.d, 600, 'must preserve last content duration during mid-roll ad');

  // Ad ends and YouTube rewinds main video back to 179s
  h.adClasses.delete('ad-showing');
  h.video.duration = 600;
  h.video.currentTime = 179;
  h.playerState.mpState = 1;
  h.video.readyState = 4;
  h.video.paused = false;
  h.advanceBy(1200);

  assert.ok(h.calls.seekTo.length >= 1, 'expected post-ad rewind recovery seekTo call');
  assert.equal(h.calls.seekTo[0].sec, 185);
  assert.ok(h.lastState().rw >= 1, 'expected rw counter to increment after recovery');
});

test('4. lingering ad-showing class does not skip main video to end', () => {
  const h = createHarness();
  h.video.duration = 240;
  h.playerState.duration = 240;
  h.video.currentTime = 100;
  h.advanceBy(1500);
  assert.equal(h.lastState().st, 'playing');

  // Lingering ad-showing class while main video is still mounted
  h.adClasses.add('ad-showing');
  h.advanceBy(1100);
  assert.equal(h.video.currentTime, 100, 'must not jump main video currentTime to duration when ad-showing lingers');
});

test('5. unexpected non-ad buffering rewind recovers once and respects cooldown', () => {
  const h = createHarness();
  h.video.duration = 600;
  h.playerState.duration = 600;
  h.video.currentTime = 120;
  // Advance past the initial 3.5s load grace window
  h.advanceBy(4500);
  assert.equal(h.lastState().st, 'playing');

  // Brief buffering dip
  h.playerState.mpState = 3;
  h.advanceBy(1000);
  assert.equal(h.lastState().st, 'loading');

  // Resumes 6s earlier
  h.playerState.mpState = 1;
  h.video.currentTime = 114;
  h.advanceBy(1000);
  assert.equal(h.calls.seekTo.length, 1, 'expected one-shot rewind recovery');
  assert.equal(h.calls.seekTo[0].sec, 120);

  // Another dip 2s later (within 8s cooldown) must NOT trigger seek loop
  h.playerState.mpState = 3;
  h.advanceBy(1000);
  h.playerState.mpState = 1;
  h.video.currentTime = 114;
  h.advanceBy(1000);
  assert.equal(h.calls.seekTo.length, 1, 'must respect rewind guard cooldown and not seek-loop');
});

test('6. intentional user backward seek is respected', () => {
  const h = createHarness();
  h.video.duration = 600;
  h.playerState.duration = 600;
  h.video.currentTime = 120;
  h.advanceBy(1500);
  assert.equal(h.lastState().st, 'playing');

  h.window.__rpYtCmd('seekTo', 20);
  const countAfterUserSeek = h.calls.seekTo.length;
  h.video.currentTime = 20;
  h.advanceBy(2500);
  assert.equal(h.calls.seekTo.length, countAfterUserSeek, 'must not override intentional user backward seek');
});

test('7. live stream rewind and spaFallbackTimer buffering dip are safe', () => {
  // Live stream case
  const live = createHarness();
  live.playerState.isLive = true;
  live.video.duration = 0;
  live.playerState.duration = 0;
  live.video.currentTime = 120;
  live.advanceBy(1500);
  live.playerState.mpState = 3;
  live.advanceBy(1000);
  live.playerState.mpState = 1;
  live.video.currentTime = 110;
  live.advanceBy(1500);
  assert.equal(live.calls.seekTo.length, 0, 'must not rewind-recover live streams');

  // spaFallbackTimer case
  const spa = createHarness();
  spa.advanceBy(500);
  spa.video.readyState = 1;
  spa.video.paused = false;
  spa.window.__rpYtLoad(
    'spaVid000003',
    10,
    80,
    false,
    'https://www.youtube.com/watch?v=spaVid000003',
    true
  );
  // Advances past startSec + 0.5, then briefly dips to readyState 1 at the 5s mark
  spa.video.currentTime = 12;
  spa.video.readyState = 1;
  spa.advanceBy(5500);
  assert.equal(
    spa.calls.locationReplace.length,
    0,
    'spaFallbackTimer must not reload page when currentTime already progressed past startSec + 0.5'
  );
});

test('8. YouTube mpState === 0 (ENDED) emits ended even when video.ended stays false', () => {
  const h = createHarness();
  h.video.duration = 3414;
  h.playerState.duration = 3414;
  h.video.currentTime = 3413;
  h.video.readyState = 4;
  h.video.paused = false;
  h.playerState.mpState = 1;
  h.advanceBy(1500);
  assert.equal(h.lastState().st, 'playing');

  // YouTube switches to ENDED state while video.ended remains false and readyState drops
  h.playerState.mpState = 0;
  h.video.ended = false;
  h.video.readyState = 1;
  h.advanceBy(1500);
  const st = h.lastState();
  assert.equal(st.st, 'ended', 'mpState === 0 must emit ended instead of spinning loading');
  assert.equal(st.t, 3414);
  assert.equal(st.d, 3414);
  assert.equal(st.eof, 1);
});

test('9. YouTube EOF buffering stall finishes after >= 2.5s and stays ended', () => {
  const h = createHarness();
  h.video.duration = 3414;
  h.playerState.duration = 3414;
  h.video.currentTime = 3411;
  h.video.readyState = 4;
  h.video.paused = false;
  h.playerState.mpState = 1;
  h.advanceBy(1500);
  assert.equal(h.lastState().st, 'playing');

  // Advance into final second and stall (e.g. DASH container/audio length mismatch)
  h.video.currentTime = 3413;
  h.playerState.mpState = 3;
  h.video.readyState = 1;
  h.video.ended = false;
  h.advanceBy(2000);
  assert.equal(h.lastState().st, 'loading', 'should stay loading briefly before 2.5s EOF stall threshold');

  h.advanceBy(2000);
  const endedState = h.lastState();
  assert.equal(endedState.st, 'ended', 'EOF stall >= 2.5s must synthesize ended');
  assert.equal(endedState.t, 3414);
  assert.equal(endedState.d, 3414);
  assert.equal(endedState.eof, 3);
  assert.equal(h.video.paused, true, 'EOF stall recovery should pause video cleanly');

  const emittedCount = h.emitted.length;
  h.advanceBy(5000);
  assert.equal(h.lastState().st, 'ended', 'subsequent ticks on already-ended video must not flip back to loading');
  assert.equal(h.emitted.length, emittedCount, 'already-ended video should stay quiet until reloaded or replayed');
});

test('10. YouTube post-roll ad at EOF ends track immediately instead of hanging in loading', () => {
  const h = createHarness();
  h.video.duration = 3414;
  h.playerState.duration = 3414;
  h.video.currentTime = 3413;
  h.video.readyState = 4;
  h.video.paused = false;
  h.playerState.mpState = 1;
  h.advanceBy(1500);
  assert.equal(h.lastState().st, 'playing');

  // Post-roll ad appears after content reached the final 2 seconds
  h.adClasses.add('ad-showing');
  h.video.duration = 15;
  h.video.currentTime = 0;
  h.advanceBy(1100);
  const st = h.lastState();
  assert.equal(st.st, 'ended', 'post-roll ad at EOF must end track instead of holding loading forever');
  assert.equal(st.ad, 0);
  assert.equal(st.t, 3414);
  assert.equal(st.d, 3414);
  assert.equal(st.eof, 2);
  assert.equal(h.video.paused, true);
});

test('11. YouTube mid-track buffering stays loading and does not falsely end', () => {
  const h = createHarness();
  h.video.duration = 3414;
  h.playerState.duration = 3414;
  h.video.currentTime = 1200;
  h.video.readyState = 4;
  h.video.paused = false;
  h.playerState.mpState = 1;
  h.advanceBy(1500);
  assert.equal(h.lastState().st, 'playing');

  h.playerState.mpState = 3;
  h.video.readyState = 1;
  h.advanceBy(6000);
  assert.equal(h.lastState().st, 'loading');
  assert.ok(h.emitted.every((x) => x.st !== 'ended'), 'mid-track buffering must never emit ended');
});

test('12. YouTube user pause near EOF stays paused and does not falsely end', () => {
  const h = createHarness();
  h.video.duration = 3414;
  h.playerState.duration = 3414;
  h.video.currentTime = 3413;
  h.video.readyState = 4;
  h.video.paused = false;
  h.playerState.mpState = 1;
  h.advanceBy(1500);
  assert.equal(h.lastState().st, 'playing');

  h.window.__rpYtCmd('pause');
  h.advanceBy(6000);
  assert.equal(h.lastState().st, 'paused');
  assert.ok(h.emitted.every((x) => x.st !== 'ended'), 'user-paused video near EOF must never emit ended');
});

test('13. YouTube replay and repeat-one after ended clear lastEndedFor and can end again', () => {
  const h = createHarness();
  h.video.duration = 3414;
  h.playerState.duration = 3414;
  h.video.currentTime = 3413;
  h.video.readyState = 4;
  h.video.paused = false;
  h.playerState.mpState = 1;
  h.advanceBy(1500);

  // First end via mpState === 0
  h.playerState.mpState = 0;
  h.advanceBy(1500);
  assert.equal(h.lastState().st, 'ended');
  const firstEndedCount = h.emitted.filter((x) => x.st === 'ended').length;

  // Repeat-one: seekTo(0) + play()
  h.window.__rpYtCmd('seekTo', 0);
  h.window.__rpYtCmd('play');
  h.playerState.mpState = 1;
  h.video.readyState = 4;
  h.video.paused = false;
  h.advanceBy(1500);
  assert.equal(h.lastState().st, 'playing', 'repeat-one seekTo(0) + play() must resume playing');

  // Second end
  h.video.currentTime = 3413;
  h.playerState.mpState = 0;
  h.advanceBy(1500);
  assert.equal(
    h.emitted.filter((x) => x.st === 'ended').length,
    firstEndedCount + 1,
    'repeat-one must be able to emit ended a second time'
  );

  // Direct play() after ended seeks back to 0 and replays
  const seekBefore = h.calls.seekTo.length;
  h.window.__rpYtCmd('play');
  assert.ok(h.calls.seekTo.length > seekBefore, 'direct play() after ended must seek back to 0');
  assert.equal(h.calls.seekTo[h.calls.seekTo.length - 1].sec, 0);
  h.playerState.mpState = 1;
  h.video.readyState = 4;
  h.video.paused = false;
  h.advanceBy(1500);
  assert.equal(h.lastState().st, 'playing');
});

test('14. Bilibili web EOF stall emits ended after >= 2.5s and stays ended', () => {
  const h = createHarness('https://www.bilibili.com/video/BV1test000001');
  h.video.duration = 3414;
  h.video.currentTime = 3411;
  h.video.readyState = 4;
  h.video.paused = false;
  h.advanceBy(1600);
  assert.equal(h.lastState().st, 'playing');

  // Advance into final second and stall
  h.video.currentTime = 3413;
  h.video.readyState = 1;
  h.video.ended = false;
  h.advanceBy(2000);
  assert.equal(h.lastState().st, 'loading');

  h.advanceBy(2000);
  const st = h.lastState();
  assert.equal(st.st, 'ended', 'Bilibili EOF stall >= 2.5s must synthesize ended');
  assert.equal(st.t, 3414);
  assert.equal(st.d, 3414);
  assert.equal(st.eof, 3);
  assert.equal(h.video.paused, true);

  const count = h.emitted.length;
  h.advanceBy(5000);
  assert.equal(h.lastState().st, 'ended');
  assert.equal(h.emitted.length, count);
});
