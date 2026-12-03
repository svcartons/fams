/** Today, and the punches needed to tell where a worker stands. */
import { calendarDate } from './workDate';

export async function getTodayWorkDate(): Promise<string> {
  return calendarDate(new Date());
}

/** Today's punches, and any shift that may still be open. */
export function statusEventsWhere(todayWorkDate: string, now: Date = new Date()) {
  return { OR: [{ workDate: todayWorkDate }, { timestamp: { gte: new Date(now.getTime() - 48 * 60 * 60 * 1000) } }] };
}
