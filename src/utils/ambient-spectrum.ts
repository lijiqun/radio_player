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
