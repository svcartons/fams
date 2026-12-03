/** Calendar dates (Indian time) and what a day's punches add up to. No database access. */

const IST_OFFSET_MS = 330 * 60 * 1000;

/** The Indian calendar date, YYYY-MM-DD. Punches get their work date from the worker's shift. */
export function calendarDate(date: Date): string {
  return new Date(date.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);
}

export type AttendanceEventLite = {
  eventType: string;
  workDate: string | null;
  timestamp: Date;
  shiftStart?: string | null;
  shiftEnd?: string | null;
};

/** Status for live dashboard from today's events only. */
export function statusFromTodayEvents(
  todayEvents: AttendanceEventLite[],
): 'checked-in' | 'tea-break' | 'lunch-break' | 'checked-out' | 'absent' {
  if (!todayEvents.length) return 'absent';
  const latest = todayEvents[todayEvents.length - 1];
  const t = latest.eventType;
  if (['checked-in', 'tea-break', 'lunch-break', 'checked-out'].includes(t)) {
    return t as 'checked-in' | 'tea-break' | 'lunch-break' | 'checked-out';
  }
  return 'absent';
}
