/** Indian time, whatever time zone the server's clock is set to. No database access. */

const IST_OFFSET_MS = 330 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

/** HH:MM on a 24 hour clock. */
export function indiaClock(date: Date): string {
  return new Date(date.getTime() + IST_OFFSET_MS).toISOString().slice(11, 16);
}

/** HH:MM AM/PM. */
export function indiaClock12(date: Date): string {
  return date.toLocaleTimeString('en-US', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit' });
}

/** Minutes since midnight. */
export function indiaMinutes(date: Date): number {
  const [hours, minutes] = indiaClock(date).split(':').map(Number);
  return hours * 60 + minutes;
}

/**
 * A date and time someone typed, such as "2026-12-21T17:00". It is the time at the factory, whatever
 * clock the server runs on. A time that names its own zone keeps it. Null when it is not a real time.
 */
export function typedTime(value: unknown): Date | null {
  if (typeof value !== 'string') return null;
  const typed = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?)(Z|[+-]\d{2}:\d{2})?$/.exec(value.trim());
  if (!typed) return null;
  const [, day, clock, zone] = typed;
  const at = new Date(`${day}T${clock}${zone ?? '+05:30'}`);
  if (Number.isNaN(at.getTime())) return null;
  // JavaScript turns 31 February into 3 March
  return new Date(`${day}T00:00:00Z`).toISOString().startsWith(day) ? at : null;
}

/** A stretch of work dates for the attendance trend, with the number of days it averages over. */
export type TrendPeriod = { label: string; from: string; to: string; days: number };

const isoDate = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const labelled = (ms: number, options: Intl.DateTimeFormatOptions) =>
  new Date(ms).toLocaleDateString('en-US', { timeZone: 'UTC', ...options });

/** The periods ending at `today` (a work date), oldest first. */
export function trendPeriods(range: 'day' | 'month' | 'year', today: string): TrendPeriod[] {
  const [year, month, day] = today.split('-').map(Number);
  if (range === 'day') {
    return Array.from({ length: 7 }, (_, i) => {
      const at = Date.UTC(year, month - 1, day - (6 - i));
      return { label: labelled(at, { month: 'short', day: 'numeric' }), from: isoDate(at), to: isoDate(at), days: 1 };
    });
  }
  if (range === 'month') {
    return Array.from({ length: 12 }, (_, i) => {
      const first = Date.UTC(year, month - 1 - (11 - i), 1);
      const last = Date.UTC(year, month - 1 - (11 - i) + 1, 0);
      return {
        label: labelled(first, { month: 'short', year: '2-digit' }),
        from: isoDate(first),
        to: isoDate(last),
        days: i === 11 ? day : new Date(last).getUTCDate(),
      };
    });
  }
  const elapsed = (Date.UTC(year, month - 1, day) - Date.UTC(year, 0, 1)) / DAY_MS + 1;
  return Array.from({ length: 5 }, (_, i) => {
    const y = year - (4 - i);
    return { label: String(y), from: `${y}-01-01`, to: `${y}-12-31`, days: i === 4 ? elapsed : 365 };
  });
}
