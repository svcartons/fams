/** Marking many workers present for one day (power cut, camera down). No database access. */
import { shiftHours, shiftTimes } from './shiftTimes';

export const MAX_BULK_WORKERS = 500;
const MAX_REASON = 200;

/** A full shift for a worker: its length, all normal time. No shift counts as 9 to 5. */
export function fullShiftHours(shift?: { startTime?: string | null; endTime?: string | null } | null) {
  const hours = shiftHours(shiftTimes(shift));
  return { hours, regularHours: hours, overtimeHours: 0 };
}

const isRealDate = (s: string) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
};

export type BulkPresentRequest =
  | { ok: true; date: string; employeeCodes: string[]; reason: string }
  | { ok: false; error: string };

/** Checks a request. `today` is today's date in India time, YYYY-MM-DD. */
export function readBulkPresent(body: unknown, today: string): BulkPresentRequest {
  const b = (body ?? {}) as Record<string, unknown>;
  const date = typeof b.date === 'string' ? b.date : '';
  if (!isRealDate(date)) return { ok: false, error: 'Pick a valid date' };
  if (date > today) return { ok: false, error: 'You cannot mark a future date' };

  const codes = b.employeeCodes;
  if (!Array.isArray(codes) || codes.length === 0 || codes.some((c) => typeof c !== 'string' || !c.trim())) {
    return { ok: false, error: 'Pick at least one worker' };
  }
  const employeeCodes = [...new Set(codes.map((c: string) => c.trim()))];
  if (employeeCodes.length > MAX_BULK_WORKERS) return { ok: false, error: `Mark at most ${MAX_BULK_WORKERS} workers at once` };

  const reason = typeof b.reason === 'string' ? b.reason.trim() : '';
  if (!reason || reason.length > MAX_REASON) return { ok: false, error: `Give a reason (up to ${MAX_REASON} characters)` };

  return { ok: true, date, employeeCodes, reason };
}
