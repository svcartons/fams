/** Working days in a pay period, for attendance summaries. No database access. */

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Days from `from` to `to` (YYYY-MM-DD, inclusive) that are neither a weekly off nor a holiday.
 * Days after `today` (India time) are not counted yet, so a month in progress is compared fairly.
 * `weeklyOffDays` uses 0 for Sunday.
 */
export function countWorkingDays(from: string, to: string, weeklyOffDays: number[], holidays: string[], today: string): number {
  const last = to < today ? to : today;
  if (last < from) return 0;
  const offs = new Set(weeklyOffDays);
  const holidaySet = new Set(holidays);
  let count = 0;
  const end = Date.parse(`${last}T00:00:00Z`);
  for (let t = Date.parse(`${from}T00:00:00Z`); t <= end; t += DAY_MS) {
    const d = new Date(t);
    if (offs.has(d.getUTCDay()) || holidaySet.has(d.toISOString().slice(0, 10))) continue;
    count += 1;
  }
  return count;
}
