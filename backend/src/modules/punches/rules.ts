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

export const OLD_PUNCH_ONLINE_MS = 60 * 60 * 1000;
export const OLD_PUNCH_OFFLINE_MS = 72 * 60 * 60 * 1000;

/** A kiosk punch timed long before it arrived usually means the tablet clock is wrong. */
export function oldPunchFlags(at: Date, receivedAt: Date, offline: boolean): string[] {
  return receivedAt.getTime() - at.getTime() > (offline ? OLD_PUNCH_OFFLINE_MS : OLD_PUNCH_ONLINE_MS) ? ['old_time'] : [];
}

/** The review columns with further reasons added; any added reason puts the punch in front of a supervisor. */
export function mergeReview(fields: Partial<ReturnType<typeof reviewFields>>, extra: string[]) {
  const reasons = [...(fields.reviewReasons ? fields.reviewReasons.split(',') : []), ...extra];
  return {
    reviewStatus: fields.reviewStatus === 'pending' || extra.length ? 'pending' : 'none',
    reviewReasons: reasons.length ? reasons.join(',') : null,
    livenessAttempts: fields.livenessAttempts ?? null,
  };
}

/** The review columns once a reason no longer applies. */
export function withoutReason(reviewReasons: string | null, reason: string) {
  const left = (reviewReasons?.split(',') ?? []).filter((r) => r !== reason);
  return {
    reviewReasons: left.length ? left.join(',') : null,
    // "Live check off" is a note and never keeps a punch waiting
    reviewStatus: left.some((r) => r !== 'liveness_off') ? ('pending' as const) : ('accepted' as const),
  };
}

/** Why a check-out added from the review card cannot close that check-in, or null when it can. */
export function checkoutProblem(checkIn: Date, deadline: Date, at: Date, now: Date): string | null {
  if (Number.isNaN(at.getTime())) return 'Enter a valid time.';
  if (at <= checkIn) return 'The check-out must be after the check-in.';
  if (at > now) return 'The check-out cannot be in the future.';
  if (at > deadline) return 'That is too late for this shift: it ends within 3 hours of the next one.';
  return null;
}
