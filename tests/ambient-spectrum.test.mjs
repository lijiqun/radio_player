import assert from 'node:assert/strict';
import test from 'node:test';
import {
  AMBIENT_PRESETS,
  clampPercent,
  computeSpectrumFrame,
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

test('computeSpectrumFrame smooths energy and outputs 16 clamped bars', () => {
  const zeros = new Uint8Array(32);
  const f0 = computeSpectrumFrame(zeros, { bass: 0.5, mid: 0.4, high: 0.3 });
  assert.equal(f0.bars.length, 16);
  assert.ok(Math.abs(f0.bass - 0.325) < 1e-6);
  assert.ok(Math.abs(f0.mid - 0.26) < 1e-6);
  assert.ok(Math.abs(f0.high - 0.195) < 1e-6);
  assert.ok(f0.bars.every((b) => b === 0));

  const peaks = new Uint8Array(32).fill(255);
  const f1 = computeSpectrumFrame(peaks, { bass: 0, mid: 0, high: 0 });
  assert.ok(Math.abs(f1.bass - 0.35) < 1e-6);
  assert.ok(Math.abs(f1.mid - 0.35) < 1e-6);
  assert.ok(Math.abs(f1.high - 0.35) < 1e-6);
  assert.ok(f1.bars.every((b) => b === 1));
});
