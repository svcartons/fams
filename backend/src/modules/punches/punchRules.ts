/** What a punch means. No database access. */
import { AttendanceEventLite, computeWorkDate, statusFromTodayEvents } from './workDate';

export const AUTO_PUNCH_COOLDOWN_MS = 3 * 60 * 1000;
/** A scan this long after check-in or less is still part of that shift. */
export const MAX_SHIFT_MS = 16 * 60 * 60 * 1000;
export const REJOIN_GAP_MS = 2 * 60 * 60 * 1000;
export const LONG_SHIFT_MS = 14 * 60 * 60 * 1000;
export const LONG_LUNCH_MS = 2 * 60 * 60 * 1000;

export type PunchType = 'checked-in' | 'checked-out' | 'tea-break' | 'lunch-break';

export type OpenShift = {
  workDate: string;
  startedAt: Date;
  last: AttendanceEventLite;
  lunchStartedAt: Date | null;
  lunches: number;
};

/** The shift still running at `at`. `events` are one worker's, oldest first, none after `at`. */
export function openShift(events: AttendanceEventLite[], at: Date): OpenShift | null {
  let shift: OpenShift | null = null;
  for (const e of events) {
    if (e.eventType === 'checked-out') {
      shift = null;
    } else if (e.eventType === 'checked-in' && (!shift || e.timestamp.getTime() - shift.startedAt.getTime() > MAX_SHIFT_MS)) {
      shift = { workDate: e.workDate || computeWorkDate(e.timestamp, true), startedAt: e.timestamp, last: e, lunchStartedAt: null, lunches: 0 };
    } else if (shift) {
      shift.last = e;
      if (e.eventType === 'checked-in') shift.lunchStartedAt = null;
      if (e.eventType === 'lunch-break') {
        shift.lunchStartedAt = e.timestamp;
        shift.lunches += 1;
      }
    }
  }
  return shift && at.getTime() - shift.startedAt.getTime() <= MAX_SHIFT_MS ? shift : null;
}

export type PunchDecision =
  | { ok: true; eventType: PunchType; workDate: string; flags: string[]; lunch: 'started' | 'ended' | null }
  | { ok: false; error: string };

type ShiftHours = { startTime: string; endTime: string } | null;

/** A night worker who checked out after midnight and is soon back stays on the date the shift started. */
function rejoinedDate(events: AttendanceEventLite[], at: Date, workDate: string, hours: ShiftHours): string | null {
  const out = events[events.length - 1];
  if (!hours || hours.endTime >= hours.startTime || out?.eventType !== 'checked-out') return null;
  if (!out.workDate || out.workDate >= workDate || at.getTime() - out.timestamp.getTime() > REJOIN_GAP_MS) return null;
  const closed = openShift(events.slice(0, -1), out.timestamp);
  return closed && at.getTime() - closed.startedAt.getTime() <= MAX_SHIFT_MS ? out.workDate : null;
}

/** What a punch means, which work day it belongs to and why a supervisor should look at it. */
export function decidePunch(input: {
  requested: PunchType | 'auto';
  events: AttendanceEventLite[];
  at: Date;
  workDate: string;
  shift: ShiftHours;
}): PunchDecision {
  const { requested, events, at } = input;
  const open = openShift(events, at);
  const away = !!open && (!!open.lunchStartedAt || open.last.eventType === 'tea-break');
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

  const rejoined = !open && eventType === 'checked-in' ? rejoinedDate(events, at, input.workDate, input.shift) : null;
  return { ok: true, eventType, workDate: open?.workDate ?? rejoined ?? input.workDate, flags, lunch };
}

export type DayStatus = ReturnType<typeof statusFromTodayEvents>;

/** Where a worker stands now: a shift still open wins, even if it began before midnight. */
export function currentStatus(events: AttendanceEventLite[], now: Date, todayWorkDate: string): DayStatus {
  const open = openShift(events, now);
  if (!open) return statusFromTodayEvents(events.filter((e) => e.workDate === todayWorkDate));
  if (open.lunchStartedAt) return 'lunch-break';
  return open.last.eventType === 'tea-break' ? 'tea-break' : 'checked-in';
}

/** The opening check-in of every shift that was not checked out in time. One worker's events, oldest first. */
export function forgottenShifts<E extends AttendanceEventLite>(events: E[], now: Date): E[] {
  const forgotten: E[] = [];
  let opening: E | null = null;
  const expired = (at: Date) => !!opening && at.getTime() - opening.timestamp.getTime() > MAX_SHIFT_MS;
  for (const e of events) {
    if (e.eventType === 'checked-out') {
      opening = null;
    } else if (e.eventType === 'checked-in' && (!opening || expired(e.timestamp))) {
      if (opening) forgotten.push(opening);
      opening = e;
    }
  }
  if (opening && expired(now)) forgotten.push(opening);
  return forgotten;
}

/** When the shift that began on `workDate` is due to end, in Indian time. */
export function shiftEndAt(workDate: string, shift: { startTime: string; endTime: string }): Date {
  const end = new Date(`${workDate}T${shift.endTime}:00+05:30`);
  if (shift.endTime < shift.startTime) end.setTime(end.getTime() + 24 * 60 * 60 * 1000);
  return end;
}

/** Whether a manual punch fits between the others, and which work day it belongs to. `events` are oldest first. */
export function placeCorrection(
  events: AttendanceEventLite[],
  add: { eventType: string; timestamp: Date },
  workDate: string,
): { ok: true; workDate: string } | { ok: false; error: string } {
  const at = add.timestamp;
  const open = openShift(events.filter((e) => e.timestamp <= at), at);
  const next = events.find((e) => e.timestamp > at);
  const away = !!open && (!!open.lunchStartedAt || open.last.eventType === 'tea-break');
  const refuse = (error: string) => ({ ok: false as const, error });

  if (add.eventType === 'checked-in') {
    if (open && !away) return refuse('Worker is already checked in at that time');
    if (next?.eventType === 'checked-in') return refuse('There is already a check-in right after that time');
  } else if (!open) {
    return refuse('There is no check-in before that time');
  } else if (add.eventType === 'checked-out' && next?.eventType === 'checked-out') {
    return refuse('There is already a check-out right after that time');
  }
  return { ok: true, workDate: open?.workDate ?? workDate };
}
