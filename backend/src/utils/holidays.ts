/** The holiday calendar, kept in the `holiday_calendar` setting. No database access. */

export type Holiday = { date: string; name: string; paid: boolean };

export const isRealDate = (s: unknown): s is string => {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
};

/**
 * The saved calendar, by date, or null when it cannot be read. Dates saved before holidays had names
 * are plain text; they stay unpaid until the owner says otherwise, so nobody's pay changes by itself.
 */
export function readHolidays(raw: string | undefined): Holiday[] | null {
  if (!raw) return [];
  try {
    const saved: unknown = JSON.parse(raw);
    if (!Array.isArray(saved)) return null;
    const byDate = new Map<string, Holiday>();
    for (const h of saved) {
      const holiday = typeof h === 'string' ? { date: h, name: 'Holiday', paid: false } : h;
      if (!isRealDate(holiday?.date)) return null;
      byDate.set(holiday.date, { date: holiday.date, name: String(holiday.name || 'Holiday'), paid: holiday.paid === true });
    }
    return [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));
  } catch {
    return null;
  }
}
