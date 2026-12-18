/** A day's punches split into normal time (inside the shift) and overtime. No database access. */
import { ShiftTimes, checkoutDeadline, eventShiftTimes, shiftDateFor, shiftEndAt, shiftStartAt } from './shiftTimes';

export type DayAttendanceStatus = 'complete' | 'incomplete' | 'absent';

export type DayWorkResult = {
  workedHours: number;
  regularHours: number;
  overtimeHours: number;
  status: DayAttendanceStatus;
  hasCheckIn: boolean;
  /** Checked in after the shift start plus the grace minutes */
  late: boolean;
  lateMinutes: number;
  /** Last check-out came before the shift end minus the early-leave minutes */
  leftEarly: boolean;
  earlyMinutes: number;
};

export type DayRules = {
  /** Leave lunch beyond the paid minutes out of pay. Tea breaks are always paid. */
  deductBreaks: boolean;
  /** Lunch inside shift hours that is paid anyway, once per day */
  paidLunchMs: number;
  /** The worker's current shift, for punches saved without their times */
  shift?: ShiftTimes | null;
  /** A check-in this soon after the shift start counts from the start */
  lateGraceMs?: number;
  /** A final check-out this soon before the shift end counts to the end */
  earlyLeaveGraceMs?: number;
};

export type DayEvent = {
  eventType: string;
  timestamp: Date;
  workDate?: string | null;
  shiftStart?: string | null;
  shiftEnd?: string | null;
};

/** The shift a day is measured against: the one its first check-in was made under. */
export function dayShiftTimes(dayEvents: DayEvent[], fallback?: ShiftTimes | null): ShiftTimes {
  return eventShiftTimes(dayEvents.find((e) => e.eventType === 'checked-in') ?? {}, fallback);
}

const round = (hours: number) => parseFloat(hours.toFixed(2));

/** Hours and attendance status for one work day. With `now`, a day still running counts up to that moment. */
export function computeDayWork(dayEvents: DayEvent[], rules: DayRules, now?: Date): DayWorkResult {
  const first = dayEvents.find((e) => e.eventType === 'checked-in');
  if (!first) {
    return { workedHours: 0, regularHours: 0, overtimeHours: 0, status: 'absent', hasCheckIn: false, late: false, lateMinutes: 0, leftEarly: false, earlyMinutes: 0 };
  }
  const times = dayShiftTimes(dayEvents, rules.shift);
  const workDate = first.workDate || shiftDateFor(new Date(first.timestamp), times);
  const from = shiftStartAt(workDate, times).getTime();
  const to = shiftEndAt(workDate, times).getTime();
  const inShift = (a: number, b: number) => Math.max(0, Math.min(b, to) - Math.max(a, from));

  // Grace: the day's first check-in a little after the start counts from the start,
  // and its last check-out a little before the end counts to the end
  const lateGrace = rules.lateGraceMs ?? 0;
  const earlyGrace = rules.earlyLeaveGraceMs ?? 0;
  const firstIn = new Date(first.timestamp).getTime();
  const last = dayEvents[dayEvents.length - 1];
  const lastOut = last.eventType === 'checked-out' ? new Date(last.timestamp).getTime() : null;
  const lateMs = firstIn - from;
  const earlyMs = lastOut === null ? 0 : to - lastOut;
  const timeOf = (e: DayEvent): number => {
    const at = new Date(e.timestamp).getTime();
    if (e === first && lateMs > 0 && lateMs <= lateGrace) return from;
    if (e === last && lastOut !== null && earlyMs > 0 && earlyMs <= earlyGrace) return to;
    return at;
  };

  let workedMs = 0;
  let regularMs = 0;
  let lunchInShiftMs = 0;
  let paidFrom: number | null = null;
  let lunchFrom: number | null = null;
  const close = (at: number) => {
    if (paidFrom !== null && at > paidFrom) {
      workedMs += at - paidFrom;
      regularMs += inShift(paidFrom, at);
    }
    paidFrom = null;
  };
  for (const e of dayEvents) {
    const at = timeOf(e);
    if (e.eventType === 'checked-in') {
      if (lunchFrom !== null && rules.deductBreaks) lunchInShiftMs += inShift(lunchFrom, at);
      lunchFrom = null;
      if (paidFrom === null) paidFrom = at;
    } else if (e.eventType === 'checked-out') {
      close(at);
      lunchFrom = null;
    } else if (e.eventType === 'lunch-break') {
      lunchFrom = at;
      if (rules.deductBreaks) close(at);
    }
  }
  if (now && now <= checkoutDeadline(workDate, times)) close(now.getTime());
  // Never back from lunch: the time before it counts, the lunch does not
  else if (lunchFrom !== null) close(lunchFrom);

  const paidLunch = Math.min(lunchInShiftMs, rules.paidLunchMs);
  const regularHours = round((regularMs + paidLunch) / 3600000);
  const overtimeHours = round((workedMs - regularMs) / 3600000);
  return {
    workedHours: round(regularHours + overtimeHours),
    regularHours,
    overtimeHours,
    status: dayEvents.some((e) => e.eventType === 'checked-out') ? 'complete' : 'incomplete',
    hasCheckIn: true,
    late: lateMs > lateGrace,
    lateMinutes: lateMs > lateGrace ? Math.round(lateMs / 60000) : 0,
    leftEarly: lastOut !== null && earlyMs > earlyGrace,
    earlyMinutes: lastOut !== null && earlyMs > earlyGrace ? Math.round(earlyMs / 60000) : 0,
  };
}

/** Split a day entered as one total: up to the shift length is normal time. */
export function splitRegularAndOvertime(workedHours: number, shiftHours: number): { regularHours: number; overtimeHours: number } {
  const worked = Math.max(0, workedHours);
  return { regularHours: round(Math.min(worked, shiftHours)), overtimeHours: round(Math.max(0, worked - shiftHours)) };
}
