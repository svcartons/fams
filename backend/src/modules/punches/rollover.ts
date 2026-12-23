/** Today, and the punches needed to tell where a worker stands. */
import { calendarDate } from './workDate';

export async function getTodayWorkDate(): Promise<string> {
  return calendarDate(new Date());
}

/** What a status is worked out from. Nothing else is worth fetching for every worker. */
export const statusEventFields = { eventType: true, workDate: true, timestamp: true, shiftStart: true, shiftEnd: true, method: true } as const;

/** Today's punches, and any shift that may still be open. */
export function statusEventsWhere(todayWorkDate: string, now: Date = new Date()) {
  return { OR: [{ workDate: todayWorkDate }, { timestamp: { gte: new Date(now.getTime() - 48 * 60 * 60 * 1000) } }] };
}
