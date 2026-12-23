/** Who is expected on which day. No React and no API imports, so this is unit-tested. */
import type { FestivalAnswer, FestivalPlan } from './api';

export type Expecting = 'yes' | 'maybe' | 'no';
type Person = { answer: FestivalAnswer | null; returned: boolean };

/** 'maybe' is a worker who has not answered. After the closure, checking in settles it. */
export function expected(w: Person, date: string, today: string, plan: Pick<FestivalPlan, 'closedFrom' | 'closedTo'>): Expecting {
  if (today > plan.closedTo && w.returned) return 'yes';
  if (!w.answer) return 'maybe';
  const { going, lastDay, backDay } = w.answer;
  if (!going) return 'yes';
  if (date < plan.closedFrom) return lastDay && date <= lastDay ? 'yes' : 'no';
  // Someone late back is not counted on again until they give a new day
  return backDay && backDay >= today && date >= backDay ? 'yes' : 'no';
}

export function count(workers: Person[], date: string, today: string, plan: FestivalPlan): Record<Expecting, number> {
  const c = { yes: 0, maybe: 0, no: 0 };
  for (const w of workers) c[expected(w, date, today, plan)] += 1;
  return c;
}

/** Too few workers even if everyone who has not answered comes. */
export const isShort = (c: Record<Expecting, number>, needed: number) => c.yes + c.maybe < needed;

/** Went away, is not back, and the day they gave has passed (or they gave none). */
export function isLate(w: Person, today: string, plan: Pick<FestivalPlan, 'closedTo'>): boolean {
  if (!w.answer?.going || w.returned || today <= plan.closedTo) return false;
  return !w.answer.backDay || w.answer.backDay < today;
}

export const daysLate = (backDay: string, today: string) => Math.round((Date.parse(today) - Date.parse(backDay)) / 86_400_000);
