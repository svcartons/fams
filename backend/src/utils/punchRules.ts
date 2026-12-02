import prisma from '../db';
import { AttendanceEventLite, resolveAutoEventType } from './workDate';

export const AUTO_PUNCH_COOLDOWN_MS = 3 * 60 * 1000;
const NIGHT_SHIFT_MAX_MS = 16 * 60 * 60 * 1000;

/** Any punch for this worker less than the cooldown before or after `at`. */
export function findRecentPunch(workerId: string, at: Date) {
  return prisma.attendanceEvent.findFirst({
    where: {
      workerId,
      timestamp: {
        gt: new Date(at.getTime() - AUTO_PUNCH_COOLDOWN_MS),
        lt: new Date(at.getTime() + AUTO_PUNCH_COOLDOWN_MS),
      },
    },
    orderBy: { timestamp: 'desc' },
    include: { worker: true },
  });
}

function dayBefore(workDate: string): string {
  const d = new Date(`${workDate}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

/**
 * Decide what an automatic punch means and which work day it belongs to.
 * An overnight-shift worker with an open check-in from the previous work day
 * is checking out of that day, not starting a new one.
 */
export function resolveAutoPunch(input: {
  latestOnDay: AttendanceEventLite | null;
  previous: AttendanceEventLite | null;
  at: Date;
  workDate: string;
  shift: { startTime: string; endTime: string } | null;
}): { eventType: 'checked-in' | 'checked-out'; workDate: string } {
  const { latestOnDay, previous, at, workDate, shift } = input;
  if (
    !latestOnDay &&
    shift &&
    shift.endTime < shift.startTime &&
    previous?.eventType === 'checked-in' &&
    previous.workDate === dayBefore(workDate) &&
    at.getTime() - previous.timestamp.getTime() < NIGHT_SHIFT_MAX_MS
  ) {
    return { eventType: 'checked-out', workDate: previous.workDate };
  }
  return { eventType: resolveAutoEventType(latestOnDay, workDate), workDate };
}
