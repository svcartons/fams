/** The daily cycle of a shift, in Indian time. No database access. */

const IST_OFFSET_MS = 330 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;
/** A check-in this long before a shift starts, or less, belongs to that shift's day. */
const EARLY_MS = 6 * HOUR_MS;
/** A day can be checked out until this long after its shift started: 3 hours before the next one. */
const CHECKOUT_MS = 21 * HOUR_MS;

export type ShiftTimes = { startTime: string; endTime: string };

/** Used for a worker with no shift assigned. */
export const DEFAULT_SHIFT: ShiftTimes = { startTime: '09:00', endTime: '17:00' };

const CLOCK = /^([01]\d|2[0-3]):[0-5]\d$/;

export function shiftTimes(shift?: { startTime?: string | null; endTime?: string | null } | null): ShiftTimes {
  const { startTime, endTime } = shift ?? {};
  return startTime && endTime && CLOCK.test(startTime) && CLOCK.test(endTime) ? { startTime, endTime } : DEFAULT_SHIFT;
}

/** The times a punch was made under; punches saved without them use `fallback`. */
export function eventShiftTimes(
  e: { shiftStart?: string | null; shiftEnd?: string | null },
  fallback?: ShiftTimes | null,
): ShiftTimes {
  return e.shiftStart && e.shiftEnd ? shiftTimes({ startTime: e.shiftStart, endTime: e.shiftEnd }) : shiftTimes(fallback);
}

export function shiftStartAt(workDate: string, times: ShiftTimes): Date {
  return new Date(`${workDate}T${times.startTime}:00+05:30`);
}

export function shiftEndAt(workDate: string, times: ShiftTimes): Date {
  const end = new Date(`${workDate}T${times.endTime}:00+05:30`);
  if (times.endTime <= times.startTime) end.setTime(end.getTime() + 24 * HOUR_MS);
  return end;
}

export function shiftHours(times: ShiftTimes): number {
  return (shiftEndAt('2000-01-01', times).getTime() - shiftStartAt('2000-01-01', times).getTime()) / HOUR_MS;
}

/** From this moment a scan could also be an early arrival for the next day's shift. */
export function nextEarlyAt(workDate: string, times: ShiftTimes): Date {
  return new Date(shiftStartAt(workDate, times).getTime() + 24 * HOUR_MS - EARLY_MS);
}

export function checkoutDeadline(workDate: string, times: ShiftTimes): Date {
  return new Date(shiftStartAt(workDate, times).getTime() + CHECKOUT_MS);
}

/** The date of the shift a check-in at `at` belongs to. */
export function shiftDateFor(at: Date, times: ShiftTimes): string {
  const [hours, minutes] = times.startTime.split(':').map(Number);
  const shifted = at.getTime() + IST_OFFSET_MS - (hours * 60 + minutes) * 60000 + EARLY_MS;
  return new Date(shifted).toISOString().slice(0, 10);
}
