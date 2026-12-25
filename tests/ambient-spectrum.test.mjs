import assert from 'node:assert/strict';
import test from 'node:test';
import {
  AMBIENT_PRESETS,
  clampPercent,
  isAmbientAudible,
} from '../src/utils/ambient-spectrum.ts';

test('clampPercent handles bounds, decimals, and NaN/Infinity', () => {
  assert.equal(clampPercent(-12), 0);
  assert.equal(clampPercent(42.6), 43);
  assert.equal(clampPercent(180), 100);
  assert.equal(clampPercent(Number.NaN), 0);
  assert.equal(clampPercent(Number.POSITIVE_INFINITY), 0);
});

test('isAmbientAudible suspends when disabled, muted, master 0, or all tracks 0', () => {
  const base = { enabled: true, muted: false, master: 72, rain: 0, wind: 0, fire: 0, vinyl: 0 };
  assert.equal(isAmbientAudible(base), false);
  assert.equal(isAmbientAudible({ ...base, rain: 30 }), true);
  assert.equal(isAmbientAudible({ ...base, rain: 30, muted: true }), false);
  assert.equal(isAmbientAudible({ ...base, rain: 30, enabled: false }), false);
  assert.equal(isAmbientAudible({ ...base, rain: 30, master: 0 }), false);
});

test('AMBIENT_PRESETS has 3 valid presets within 0..100', () => {
  assert.equal(AMBIENT_PRESETS.length, 3);
  for (const preset of AMBIENT_PRESETS) {
    const vals = Object.values(preset.values);
    assert.ok(vals.every((v) => v >= 0 && v <= 100));
    assert.ok(vals.some((v) => v > 0));
  }
});
