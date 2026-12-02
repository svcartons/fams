/** Kiosk matching and scan timing rules. */
export const MIN_MATCH_THRESHOLD = 0.3;
export const MAX_MATCH_THRESHOLD = 0.6;
export const EMPTY_SCANS_TO_RELEASE = 2;
const DEFAULT_MATCH_THRESHOLD = 0.55;
const DOZE_SCAN_MS = 2000;
const DETECTION_ALLOWANCE_MS = 3000;

/** Maximum face distance accepted as a match. Lower is stricter. */
export function clampThreshold(raw?: string): number {
  const n = parseFloat(raw || '') || DEFAULT_MATCH_THRESHOLD;
  return Math.min(MAX_MATCH_THRESHOLD, Math.max(MIN_MATCH_THRESHOLD, n));
}

/** How far apart two matching scans may be and still confirm each other. */
export function confirmWindowMs(intervalMs: number): number {
  return intervalMs + DETECTION_ALLOWANCE_MS;
}

export function nextScanDelayMs(intervalMs: number, dozing: boolean): number {
  return dozing ? Math.max(intervalMs, DOZE_SCAN_MS) : intervalMs;
}
