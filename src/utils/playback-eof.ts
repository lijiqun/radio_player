export const EOF_NEAR_WINDOW_SEC = 2.0;
export const EOF_MIN_DURATION_SEC = 10;
export const EOF_POS_EPSILON_SEC = 0.15;

export function isNearTrackEnd(
  currentTime: number,
  duration: number,
  windowSec = EOF_NEAR_WINDOW_SEC
): boolean {
  return (
    Number.isFinite(duration) &&
    duration >= EOF_MIN_DURATION_SEC &&
    Number.isFinite(currentTime) &&
    currentTime >= duration - windowSec
  );
}

export function hasEofStalled(
  prevPos: number,
  curPos: number,
  elapsedMs: number,
  thresholdMs: number
): boolean {
  return elapsedMs >= thresholdMs && Math.abs(curPos - prevPos) < EOF_POS_EPSILON_SEC;
}
