/** Rules for leave and paid holidays. No database access. Money is worked out in whole paise. */
import { isRealDate } from '../../utils/holidays';

/** The longest leave recorded in one go. */
export const MAX_RANGE_DAYS = 62;
export const MAX_ALLOWANCE = 366;

export type DayOff = { size: number; paid: number };

const paise = (rupees: number) => Math.round(rupees * 100);

/**
 * What to add to the day's wage for a paid holiday or paid leave. Coming in never earns less than
 * staying at home, and a day is never paid twice: work already paid is taken off what is added.
 */
export function offPay(day: { basePay: number; dailyWage: number; paidHoliday: boolean; leave?: DayOff | null }): { holidayPay: number; leavePay: number } {
  const worked = paise(day.basePay);
  const wage = paise(day.dailyWage);
  if (day.paidHoliday) return { holidayPay: Math.max(0, wage - worked) / 100, leavePay: 0 };
  const leave = day.leave;
  if (!leave?.paid) return { holidayPay: 0, leavePay: 0 };
  const forLeave = Math.round(wage * leave.paid);
  // Half a day's leave is paid beside the other half's work, up to one full day
  const due = leave.size < 1 ? Math.min(wage, worked + forLeave) : forLeave;
  return { holidayPay: 0, leavePay: Math.max(0, due - worked) / 100 };
}

/** How much of a day off is paid when `left` days of paid leave remain. */
export const paidPart = (size: number, left: number): number => (left >= size ? size : left >= 0.5 ? 0.5 : 0);

export const addDays = (date: string, n: number): string =>
  new Date(Date.parse(`${date}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

export type SkippedDay = { date: string; why: 'weekly-off' | 'holiday' };

/** The days from `from` to `to` that need leave: weekly offs and paid holidays do not use any. */
export function leaveDates(from: string, to: string, weeklyOffDays: number[], paidHolidays: string[]): { dates: string[]; skipped: SkippedDay[] } {
  const dates: string[] = [];
  const skipped: SkippedDay[] = [];
  for (let date = from; date <= to; date = addDays(date, 1)) {
    if (paidHolidays.includes(date)) skipped.push({ date, why: 'holiday' });
    else if (weeklyOffDays.includes(new Date(`${date}T00:00:00Z`).getUTCDay())) skipped.push({ date, why: 'weekly-off' });
    else dates.push(date);
  }
  return { dates, skipped };
}

/** Paid days used in a year. A leave day that later became a paid holiday costs nothing. */
export const daysUsed = (days: { date: string; paid: number }[], year: string, paidHolidays: string[]): number =>
  days.reduce((sum, d) => sum + (d.date.startsWith(`${year}-`) && !paidHolidays.includes(d.date) ? d.paid : 0), 0);

export type LeaveRequest = { employeeCode: string; from: string; to: string; size: number; paid: boolean; note: string | null; preview: boolean };

export function readLeave(body: unknown, today: string): { ok: true; value: LeaveRequest } | { ok: false; error: string } {
  const b = (body ?? {}) as Record<string, unknown>;
  const bad = (error: string) => ({ ok: false as const, error });
  if (typeof b.employeeCode !== 'string' || !b.employeeCode.trim()) return bad('Pick a worker');
  if (!isRealDate(b.from)) return bad('Pick the first day');
  const to = b.half === true ? b.from : b.to;
  if (!isRealDate(to)) return bad('Pick the last day');
  if (to < b.from) return bad('The last day is before the first day');
  if (addDays(b.from, MAX_RANGE_DAYS) <= to) return bad(`Record at most ${MAX_RANGE_DAYS} days at once`);
  if (b.from < addDays(today, -366) || to > addDays(today, 366)) return bad('Pick dates within a year of today');
  if (typeof b.paid !== 'boolean') return bad('Say whether the leave is paid');
  const note = typeof b.note === 'string' ? b.note.trim() : '';
  if (note.length > 200) return bad('Keep the note under 200 characters');
  return { ok: true, value: { employeeCode: b.employeeCode.trim(), from: b.from, to, size: b.half === true ? 0.5 : 1, paid: b.paid, note: note || null, preview: b.preview === true } };
}
