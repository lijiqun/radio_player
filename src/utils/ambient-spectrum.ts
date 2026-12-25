import type { AmbientSettings, AmbientTrackId } from '../types/models';

export const DEFAULT_AMBIENT_SETTINGS: AmbientSettings = {
  rain: 0,
  wind: 0,
  fire: 0,
  vinyl: 0,
  master: 72,
  muted: false,
};

export const AMBIENT_PRESETS: ReadonlyArray<{
  id: string;
  name: string;
  values: Record<AmbientTrackId, number>;
}> = [
  { id: 'rain-code', name: '雨夜写码', values: { rain: 58, wind: 18, fire: 0, vinyl: 24 } },
  { id: 'fire-read', name: '壁炉阅读', values: { rain: 22, wind: 0, fire: 62, vinyl: 16 } },
  { id: 'vinyl-noon', name: '黑胶午后', values: { rain: 0, wind: 28, fire: 14, vinyl: 55 } },
];

export function clampPercent(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.min(100, Math.max(0, Math.round(n)));
}

export function isAmbientAudible(st: {
  enabled: boolean;
  muted: boolean;
  master: number;
  rain: number;
  wind: number;
  fire: number;
  vinyl: number;
}): boolean {
  if (!st.enabled || st.muted || clampPercent(st.master) <= 0) return false;
  return (
    clampPercent(st.rain) > 0 ||
    clampPercent(st.wind) > 0 ||
    clampPercent(st.fire) > 0 ||
    clampPercent(st.vinyl) > 0
  );
}

function unit(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return Math.min(1, Math.max(0, v));
}

export function computeSpectrumFrame(
  bins: Uint8Array,
  prev: { bass: number; mid: number; high: number }
): { bass: number; mid: number; high: number; bars: number[] } {
  const read = (i: number) => unit((bins[i] || 0) / 255);
  const rawBass = (read(0) + read(1) + read(2)) / 3;
  const rawMid = (read(4) + read(5) + read(6) + read(7)) / 4;
  const rawHigh = (read(10) + read(12) + read(14) + read(16)) / 4;

  const bass = unit(prev.bass * 0.65 + rawBass * 0.35);
  const mid = unit(prev.mid * 0.65 + rawMid * 0.35);
  const high = unit(prev.high * 0.65 + rawHigh * 0.35);

  const bars: number[] = [];
  for (let i = 0; i < 16; i++) {
    bars.push(read(i));
  }
  return { bass, mid, high, bars };
}
