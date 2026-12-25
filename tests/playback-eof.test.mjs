import assert from 'node:assert/strict';
import test from 'node:test';
import {
  EOF_MIN_DURATION_SEC,
  EOF_NEAR_WINDOW_SEC,
  EOF_POS_EPSILON_SEC,
  hasEofStalled,
  isNearTrackEnd,
} from '../src/utils/playback-eof.ts';

test('isNearTrackEnd detects final 2 seconds of regular tracks and rejects mid/short/live', () => {
  assert.equal(EOF_NEAR_WINDOW_SEC, 2.0);
  assert.equal(EOF_MIN_DURATION_SEC, 10);
  assert.equal(isNearTrackEnd(3413, 3414), true);
  assert.equal(isNearTrackEnd(3412, 3414), true);
  assert.equal(isNearTrackEnd(3411.99, 3414), false);
  assert.equal(isNearTrackEnd(1200, 3414), false);
  assert.equal(isNearTrackEnd(0, 0), false);
  assert.equal(isNearTrackEnd(4.5, 5), false);
  assert.equal(isNearTrackEnd(NaN, 3414), false);
  assert.equal(isNearTrackEnd(3413, Infinity), false);
});

test('hasEofStalled requires both elapsed threshold and minimal position movement', () => {
  assert.equal(EOF_POS_EPSILON_SEC, 0.15);
  assert.equal(hasEofStalled(3413.0, 3413.0, 2500, 2500), true);
  assert.equal(hasEofStalled(3413.0, 3413.1, 3500, 3400), true);
  assert.equal(hasEofStalled(3413.0, 3413.0, 2499, 2500), false);
  assert.equal(hasEofStalled(3413.0, 3413.2, 4000, 2500), false);
});
