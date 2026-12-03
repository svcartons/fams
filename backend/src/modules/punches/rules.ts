/** Punch review rules: what gets flagged and which photos are accepted. No database access. */

/** A match this close to the kiosk's limit is worth a second look. */
export const BORDERLINE_MARGIN = 0.05;
export const MAX_SNAPSHOT_CHARS = 200_000;
export const ALERT_WINDOW_MS = 10 * 60 * 1000;

export type ReviewInput = {
  livenessAttempts?: unknown;
  matchDistance?: unknown;
  threshold?: unknown;
  livenessEnabled?: unknown;
};

const numberIn = (v: unknown, min: number, max: number): number | null =>
  typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max ? v : null;

const attemptsOf = (v: unknown): number | null => {
  const n = numberIn(v, 1, 1000);
  return n === null ? null : Math.floor(n);
};

/** Reasons that put a punch in front of a supervisor. */
export function reviewReasons(i: ReviewInput): string[] {
  const reasons: string[] = [];
  if ((attemptsOf(i.livenessAttempts) ?? 1) > 1) reasons.push('retried');
  const distance = numberIn(i.matchDistance, 0, 2);
  const threshold = numberIn(i.threshold, 0, 1);
  if (distance !== null && threshold !== null && distance > threshold - BORDERLINE_MARGIN) reasons.push('borderline');
  return reasons;
}

/** The review columns of an attendance event. "Live check off" is noted but never flags. */
export function reviewFields(i: ReviewInput) {
  const flagged = reviewReasons(i);
  const all = i.livenessEnabled === false ? [...flagged, 'liveness_off'] : flagged;
  return {
    reviewStatus: flagged.length ? 'pending' : 'none',
    reviewReasons: all.length ? all.join(',') : null,
    livenessAttempts: attemptsOf(i.livenessAttempts),
  };
}

export function validSnapshot(s: unknown): string | null {
  return typeof s === 'string' && s.startsWith('data:image/jpeg;base64,') && s.length <= MAX_SNAPSHOT_CHARS ? s : null;
}

/** At most one alert per key in each window. */
export class AlertLimiter {
  private last = new Map<string, number>();

  allow(key: string, now: number = Date.now()): boolean {
    const previous = this.last.get(key);
    if (previous !== undefined && now - previous < ALERT_WINDOW_MS) return false;
    this.last.set(key, now);
    return true;
  }
}
