/** Kiosk matching and scan timing rules. */
export const MIN_MATCH_THRESHOLD = 0.3;
export const MAX_MATCH_THRESHOLD = 0.6;
export const EMPTY_SCANS_TO_RELEASE = 2;
const DEFAULT_MATCH_THRESHOLD = 0.55;
export const DOUBLE_TAP_MS = 400;
export const DOUBLE_TAP_PX = 60;
const DEFAULT_SCREEN_OFF_MIN = 5;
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

export type Tap = { t: number; x: number; y: number };

/** Two taps close together in time and place wake a sleeping kiosk. */
export function isDoubleTap(prev: Tap | null, next: Tap): boolean {
  if (!prev) return false;
  const gap = next.t - prev.t;
  return gap >= 0 && gap <= DOUBLE_TAP_MS && Math.hypot(next.x - prev.x, next.y - prev.y) <= DOUBLE_TAP_PX;
}

/** How long a sleeping kiosk keeps the display on, from the minutes setting. */
export function screenOffDelayMs(raw?: string): number {
  const n = parseFloat(raw ?? '');
  const minutes = Number.isFinite(n) ? Math.max(0, n) : DEFAULT_SCREEN_OFF_MIN;
  return minutes * 60_000;
}

export type KioskStatus =
  | 'pairing'
  | 'loading'
  | 'scanning'
  | 'processing'
  | 'challenge'
  | 'sleeping'
  | 'empty_roster'
  | 'success'
  | 'question'
  | 'offline'
  | 'duplicate'
  | 'multiface'
  | 'scan_failed'
  | 'error';

/** States where the kiosk is in use and keeps the display on. */
export const AWAKE_STATES: KioskStatus[] = ['scanning', 'challenge', 'processing', 'success', 'question', 'offline', 'duplicate', 'multiface', 'scan_failed'];
/** States that need a live camera. */
export const CAMERA_STATES: KioskStatus[] = ['scanning', 'challenge', 'processing', 'multiface', 'scan_failed'];

export function isAuthFailure(err: unknown): boolean {
  const status = (err as { status?: number })?.status;
  return status === 401 || status === 403;
}

/** The server's final answer: sending the same punch again cannot change it. */
export function isRefusal(err: unknown): boolean {
  const status = (err as { status?: number })?.status;
  return status === 400 || status === 404 || status === 409 || status === 422;
}

export type Pending = { employeeCode: string; count: number; at: number };

/** Two matching scans of the same worker within the confirm window confirm a punch. */
export function nextConfirm(
  pending: Pending | null,
  label: string,
  now: number,
  intervalMs: number
): { pending: Pending; confirmed: boolean } {
  if (pending && pending.employeeCode === label && now - pending.at < confirmWindowMs(intervalMs)) {
    const next = { employeeCode: label, count: pending.count + 1, at: now };
    return { pending: next, confirmed: next.count >= 2 };
  }
  return { pending: { employeeCode: label, count: 1, at: now }, confirmed: false };
}
