/** What a punch means. No database access. */
import { ShiftTimes, checkoutDeadline, eventShiftTimes, nextEarlyAt, shiftDateFor, shiftEndAt, shiftStartAt, shiftTimes } from '../../utils/shiftTimes';
import { AttendanceEventLite, calendarDate, statusFromTodayEvents } from './workDate';

export const AUTO_PUNCH_COOLDOWN_MS = 3 * 60 * 1000;
export const LONG_SHIFT_MS = 16 * 60 * 60 * 1000;
export const LONG_LUNCH_MS = 2 * 60 * 60 * 1000;

export type PunchType = 'checked-in' | 'checked-out' | 'tea-break' | 'lunch-break';

type Hours = ShiftTimes | null | undefined;

export type OpenShift = {
  workDate: string;
  /** The shift times the day was opened under */
  times: ShiftTimes;
  startedAt: Date;
  /** The last moment it can still be checked out */
  deadline: Date;
  last: AttendanceEventLite;
  lunchStartedAt: Date | null;
  lunches: number;
};

function openedBy(e: AttendanceEventLite, shift: Hours): OpenShift {
  const times = eventShiftTimes(e, shift);
  const workDate = e.workDate || shiftDateFor(e.timestamp, times);
  return { workDate, times, startedAt: e.timestamp, deadline: checkoutDeadline(workDate, times), last: e, lunchStartedAt: null, lunches: 0 };
}

/**
 * The shift still running at `at`. `events` are one worker's, oldest first, none after `at`.
 * `shift` is the worker's current one, for punches saved without their times.
 */
export function openShift(events: AttendanceEventLite[], at: Date, shift?: Hours): OpenShift | null {
  let open: OpenShift | null = null;
  for (const e of events) {
    if (e.eventType === 'checked-out') {
      open = null;
    } else if (e.eventType === 'checked-in' && (!open || e.timestamp > open.deadline)) {
      open = openedBy(e, shift);
    } else if (open) {
      open.last = e;
      if (e.eventType === 'checked-in') open.lunchStartedAt = null;
      if (e.eventType === 'lunch-break') {
        open.lunchStartedAt = e.timestamp;
        open.lunches += 1;
      }
    }
  }
  return open && at <= open.deadline ? open : null;
}

const isAway = (open: OpenShift | null) => !!open && (!!open.lunchStartedAt || open.last.eventType === 'tea-break');

/** The work date and shift times a punch is stored with. */
function dayOf(open: OpenShift | null, at: Date, shift: Hours) {
  const times = open?.times ?? shiftTimes(shift);
  return { workDate: open?.workDate ?? shiftDateFor(at, times), shiftStart: times.startTime, shiftEnd: times.endTime };
}

export type PunchDecision =
  | { ok: true; eventType: PunchType; workDate: string; shiftStart: string; shiftEnd: string; flags: string[]; lunch: 'started' | 'ended' | null }
  | { ok: false; error: string };

/** What a punch means, which work day it belongs to and why a supervisor should look at it. */
export function decidePunch(input: {
  requested: PunchType | 'auto';
  events: AttendanceEventLite[];
  at: Date;
  shift: Hours;
}): PunchDecision {
  const { requested, events, at } = input;
  const open = openShift(events, at, input.shift);
  const away = isAway(open);
  const refuse = (error: string): PunchDecision => ({ ok: false, error });

  if (requested === 'lunch-break' && !open) return refuse('Check in before starting lunch');
  if (requested === 'checked-in' && open && !away) return refuse('Worker is already checked-in');
  if (requested === 'checked-out' && !open && events[events.length - 1]?.eventType === 'checked-out') {
    return refuse('Worker is already checked-out');
  }
  if (requested === 'tea-break' && open?.last.eventType === 'tea-break') return refuse('Worker is already tea-break');

  let eventType: PunchType;
  if (requested === 'auto') eventType = open && !away ? 'checked-out' : 'checked-in';
  else if (requested === 'lunch-break' && open?.lunchStartedAt) eventType = 'checked-in';
  else eventType = requested;

  const flags: string[] = [];
  let lunch: 'started' | 'ended' | null = null;
  if (eventType === 'lunch-break') {
    lunch = 'started';
    if (open!.lunches >= 1) flags.push('second_lunch');
  } else if (eventType === 'checked-in' && open?.lunchStartedAt) {
    lunch = 'ended';
    if (at.getTime() - open.lunchStartedAt.getTime() > LONG_LUNCH_MS) flags.push('long_lunch');
  } else if (eventType === 'checked-out' && open && at.getTime() - open.startedAt.getTime() > LONG_SHIFT_MS) {
    flags.push('long_shift');
  }
  // After coming back, a scan this late may really be the next day's arrival (the evening one a mistake)
  if (eventType === 'checked-out' && open && at >= nextEarlyAt(open.workDate, open.times)
    && events.some((e) => e.eventType === 'checked-out' && e.workDate === open.workDate)) {
    flags.push('unclear_checkout');
  }

  return { ok: true, eventType, ...dayOf(open, at, input.shift), flags, lunch };
}

export type DayStatus = ReturnType<typeof statusFromTodayEvents>;

/**
 * The work day a worker's live status is read from: the shift still open; otherwise their last shift,
 * until their next one could begin (so a night that ended at 06:00 still shows as checked out at noon);
 * otherwise today. `events` are one worker's, oldest first.
 */
export function liveWorkDate(events: AttendanceEventLite[], now: Date, todayWorkDate: string, shift?: Hours): string {
  const open = openShift(events, now, shift);
  if (open) return open.workDate;
  const last = events[events.length - 1];
  if (last?.workDate && now < nextEarlyAt(last.workDate, eventShiftTimes(last, shift))) return last.workDate;
  return todayWorkDate;
}

/** Where a worker stands now: a shift still open wins, even if it began before midnight. */
export function currentStatus(events: AttendanceEventLite[], now: Date, todayWorkDate: string, shift?: Hours): DayStatus {
  const open = openShift(events, now, shift);
  if (!open) {
    const workDate = liveWorkDate(events, now, todayWorkDate, shift);
    return statusFromTodayEvents(events.filter((e) => e.workDate === workDate));
  }
  if (open.lunchStartedAt) return 'lunch-break';
  return open.last.eventType === 'tea-break' ? 'tea-break' : 'checked-in';
}

/** Still checked in after the shift ended: a missed check-out, while it can still be made. */
export function pastShiftEnd(events: AttendanceEventLite[], now: Date, shift?: Hours): boolean {
  const open = openShift(events, now, shift);
  return !!open && now > shiftEndAt(open.workDate, open.times);
}

/** Whether a worker with no punch on `workDate` can still come in: their shift that day is not over. */
export function canStillArrive(workDate: string, now: Date, shift?: Hours): boolean {
  return now <= shiftEndAt(workDate, shiftTimes(shift));
}

/** The opening check-in of every shift that was not checked out in time. One worker's events, oldest first. */
export function forgottenShifts<E extends AttendanceEventLite>(events: E[], now: Date, shift?: Hours): E[] {
  const forgotten: E[] = [];
  let opening: { event: E; deadline: Date } | null = null;
  for (const e of events) {
    if (opening && e.timestamp > opening.deadline && (e.eventType === 'checked-in' || e.eventType === 'checked-out')) {
      forgotten.push(opening.event);
      opening = null;
    }
    if (e.eventType === 'checked-out') opening = null;
    else if (e.eventType === 'checked-in' && !opening) opening = { event: e, deadline: openedBy(e, shift).deadline };
  }
  if (opening && now > opening.deadline) forgotten.push(opening.event);
  return forgotten;
}

const minutesApart = (at: Date, times: ShiftTimes) => {
  const gap = Math.abs(at.getTime() - shiftStartAt(calendarDate(at), times).getTime()) / 60000;
  return Math.min(gap, 24 * 60 - gap);
};

/**
 * The shift for a check-in added by hand on a day with no punches. `before` and `after` are the shifts of the
 * worker's nearest recorded check-ins: if they agree the day lies between them, otherwise the one whose start
 * is closest to the added time wins.
 */
export function shiftForNewDay(at: Date, current: Hours, before?: ShiftTimes, after?: ShiftTimes): ShiftTimes {
  if (before && after && before.startTime === after.startTime && before.endTime === after.endTime) return before;
  return [before, after, shiftTimes(current)]
    .filter((s): s is ShiftTimes => !!s)
    .reduce((best, s) => (minutesApart(at, s) < minutesApart(at, best) ? s : best));
}

/** Whether a manual punch fits between the others, and which work day it belongs to. `events` are oldest first. */
export function placeCorrection(
  events: AttendanceEventLite[],
  add: { eventType: string; timestamp: Date },
  shift?: Hours,
  newDayShift: Hours = shift,
): { ok: true; workDate: string; shiftStart: string; shiftEnd: string } | { ok: false; error: string } {
  const at = add.timestamp;
  const open = openShift(events.filter((e) => e.timestamp <= at), at, shift);
  const next = events.find((e) => e.timestamp > at);
  const day = dayOf(open, at, newDayShift);
  const deadline = open?.deadline ?? checkoutDeadline(day.workDate, shiftTimes(newDayShift));
  const nextSameDay = next && next.timestamp <= deadline ? next.eventType : null;
  const refuse = (error: string) => ({ ok: false as const, error });

  if (add.eventType === 'checked-in') {
    if (open && !isAway(open)) return refuse('Worker is already checked in at that time');
    if (nextSameDay === 'checked-in') return refuse('There is already a check-in right after that time');
  } else if (!open) {
    return refuse('There is no check-in before that time');
  } else if (add.eventType === 'checked-out' && nextSameDay === 'checked-out') {
    return refuse('There is already a check-out right after that time');
  }
  return { ok: true, ...day };
}
