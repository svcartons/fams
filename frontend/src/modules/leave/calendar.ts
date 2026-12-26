/** Dates and wording for the leave screen. No screen code, so it is unit-tested. */
import type { LeaveData, LeaveDay, LeavePreview } from '../../api/client';

const DAY_MS = 86_400_000;
export const addDays = (date: string, n: number) => new Date(Date.parse(`${date}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
export const weekday = (date: string) => new Date(`${date}T00:00:00Z`).getUTCDay();
export const fmt = (date: string, options: Intl.DateTimeFormatOptions = { weekday: 'short', day: 'numeric', month: 'short' }) =>
  new Date(`${date}T00:00:00Z`).toLocaleDateString('en-IN', { timeZone: 'UTC', ...options });
export const dayCount = (n: number) => `${n} day${n === 1 ? '' : 's'}`;

/** A month as weeks from Monday, with empty places before the 1st. */
export function monthCells(month: string): (string | null)[] {
  const first = `${month}-01`;
  const blanks = (weekday(first) + 6) % 7;
  const days: string[] = [];
  for (let d = first; d.startsWith(month); d = addDays(d, 1)) days.push(d);
  return [...Array<null>(blanks).fill(null), ...days];
}

export const shiftMonth = (month: string, by: number) => {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1 + by, 1)).toISOString().slice(0, 7);
};

export const isClosed = (date: string, closed: LeaveData['closed']) => closed.some((c) => date >= c.from && date <= c.to);

/** The same worker's leave on the days around this one, with only weekly offs and holidays between them. */
export function leaveRun(day: LeaveDay, data: Pick<LeaveData, 'leave' | 'weeklyOffDays' | 'holidays'>): LeaveDay[] {
  const mine = new Map(data.leave.filter((l) => l.employeeCode === day.employeeCode).map((l) => [l.date, l]));
  const off = (d: string) => data.weeklyOffDays.includes(weekday(d)) || data.holidays.some((h) => h.paid && h.date === d);
  const walk = (step: number) => {
    const found: LeaveDay[] = [];
    let d = addDays(day.date, step);
    for (let i = 0; i < 366 && (mine.has(d) || off(d)); i++, d = addDays(d, step)) if (mine.has(d)) found.push(mine.get(d)!);
    return found;
  };
  return [...walk(-1).reverse(), day, ...walk(1)];
}

/** What a day of leave means for pay, in words. */
export const leaveLabel = (l: Pick<LeaveDay, 'size' | 'paid'>) =>
  `${l.size === 1 ? 'Full day' : 'Half day'}, ${l.paid === 0 ? 'unpaid' : l.paid < l.size ? 'half paid' : 'paid'}`;

/** What saving would do, before it is saved. */
export function previewText(p: LeavePreview, wantsPaid: boolean): string {
  const parts = [p.unpaid === 0 ? `${dayCount(p.days)} of paid leave.` : p.paid === 0 ? `${dayCount(p.days)} of unpaid leave.` : `${dayCount(p.paid)} paid and ${dayCount(p.unpaid)} unpaid.`];
  if (wantsPaid && p.unpaid > 0) parts.push(p.paid === 0 ? 'This worker has no paid leave left this year.' : 'There is not enough paid leave left for the rest.');
  if (p.skipped.length) parts.push(`${dayCount(p.skipped.length)} not counted: weekly off or paid holiday.`);
  if (p.paid > 0) parts.push(`${dayCount(p.left)} of paid leave left after this.`);
  return parts.join(' ');
}

/** Holidays with the same date every year. Others move, so the owner enters them. */
export const NATIONAL = [
  { on: '01-26', name: 'Republic Day' },
  { on: '05-01', name: 'May Day' },
  { on: '08-15', name: 'Independence Day' },
  { on: '10-02', name: 'Gandhi Jayanti' },
];
