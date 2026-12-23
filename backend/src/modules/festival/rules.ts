/** Festival plan dates and answers. All dates are India dates, YYYY-MM-DD. No database access. */
const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_CLOSED_DAYS = 31;
const KIOSK_CHOICES = 18;
/** How long after the closure a return can be planned, and the plan is shown. */
export const RETURN_WINDOW_DAYS = 45;

export type PlanDates = { askFrom: string; closedFrom: string; closedTo: string };
export type OffDays = { weeklyOffDays: number[]; holidays: string[] };
export type Answer = { going: boolean; lastDay: string | null; backDay: string | null };
type Checked<T> = { ok: true; value: T } | { ok: false; error: string };
const no = (error: string) => ({ ok: false as const, error });

export const addDays = (date: string, n: number) => new Date(Date.parse(`${date}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);

const isDate = (s: unknown): s is string => {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const t = Date.parse(`${s}T00:00:00Z`);
  return !Number.isNaN(t) && new Date(t).toISOString().startsWith(s);
};

/** Days from `from` to `to`, both included, that are neither a weekly off nor a holiday. */
export function workingDays(from: string, to: string, off: OffDays): string[] {
  const days: string[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) {
    if (!off.weeklyOffDays.includes(new Date(`${d}T00:00:00Z`).getUTCDay()) && !off.holidays.includes(d)) days.push(d);
  }
  return days;
}

export function readPlan(body: unknown, today: string): Checked<PlanDates & { name: string; needed: number }> {
  const b = (body ?? {}) as Record<string, unknown>;
  const name = typeof b.name === 'string' ? b.name.trim() : '';
  if (!name || name.length > 40) return no('Give the festival a name, up to 40 letters');
  const { closedFrom, closedTo } = b;
  if (!isDate(closedFrom) || !isDate(closedTo)) return no('Pick the days the factory is closed');
  if (closedFrom <= today) return no('The first closed day must be after today');
  if (closedTo < closedFrom) return no('The last closed day cannot be before the first');
  if (closedTo > addDays(closedFrom, MAX_CLOSED_DAYS - 1)) return no(`The factory can be closed for up to ${MAX_CLOSED_DAYS} days in a plan`);
  const askFrom = b.askFrom === undefined || b.askFrom === '' ? today : b.askFrom;
  if (!isDate(askFrom) || askFrom >= closedFrom) return no('Start asking before the factory closes');
  const needed = readNeeded(b.needed);
  if (needed === null) return no('Enter how many workers you need each day');
  return { ok: true, value: { name, askFrom, closedFrom, closedTo, needed } };
}

export function readNeeded(value: unknown): number | null {
  const n = Number(value);
  return value !== '' && Number.isInteger(n) && n >= 1 && n <= 10_000 ? n : null;
}

/** The kiosk asks until the day before the factory closes. */
export const isAsking = (plan: PlanDates, today: string) => today >= plan.askFrom && today < plan.closedFrom;

/** The days a worker can pick at the kiosk. */
export function kioskChoices(plan: PlanDates, today: string, off: OffDays) {
  const before = workingDays(today, addDays(plan.closedFrom, -1), off);
  return {
    // They have just checked in, so today always counts even when it is a weekly off
    lastDays: (before.includes(today) ? before : [today, ...before]).slice(-KIOSK_CHOICES),
    backDays: workingDays(addDays(plan.closedTo, 1), addDays(plan.closedTo, RETURN_WINDOW_DAYS), off).slice(0, KIOSK_CHOICES),
  };
}

/** The days on the owner's screen: from today, or a few days before the closure, to well after it. */
export function planDays(plan: PlanDates, today: string, off: OffDays) {
  const start = [today, addDays(plan.closedFrom, -10)].sort()[1];
  const from = today >= plan.closedFrom ? today : start;
  const rest = { ...off, holidays: off.holidays.filter((h) => h < plan.closedFrom || h > plan.closedTo) };
  return workingDays(from, addDays(plan.closedTo, 21), rest).map((date) => ({ date, closed: date >= plan.closedFrom && date <= plan.closedTo }));
}

/**
 * Checks an answer. The owner may also set one after the festival, when only the return day still
 * matters; `before` is what was there, so correcting a return day keeps the worker's last day.
 */
export function readAnswer(body: unknown, plan: PlanDates, today: string, before?: Answer | null): Checked<Answer> {
  const b = (body ?? {}) as Record<string, unknown>;
  if (typeof b.going !== 'boolean') return no('Choose going or staying');
  if (!b.going) return { ok: true, value: { going: false, lastDay: null, backDay: null } };
  const lastPossible = addDays(plan.closedFrom, -1);
  const lastDay = b.lastDay ?? before?.lastDay ?? lastPossible;
  if (!isDate(lastDay) || lastDay > lastPossible) return no('The last day must be before the factory closes');
  if (lastDay < today && lastDay !== before?.lastDay && today < plan.closedFrom) return no('The last day has already passed');
  const backDay = b.backDay ?? null;
  if (backDay !== null) {
    if (!isDate(backDay) || backDay <= plan.closedTo) return no('The return day must be after the factory opens again');
    if (backDay > addDays(plan.closedTo, RETURN_WINDOW_DAYS)) return no('That return day is too far away');
    if (backDay < today) return no('The return day has already passed');
  }
  return { ok: true, value: { going: true, lastDay, backDay } };
}
