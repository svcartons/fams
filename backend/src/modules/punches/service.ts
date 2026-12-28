/** Recording punches, live and from the offline queue. */
import type { AttendanceEvent, Prisma, Shift } from '@prisma/client';
import prisma, { companyId, deviceEvent, ownerDatabase, workerCode } from '../../db';
import { findFinalizedExportCovering, parsePeriodLabelBounds } from '../../utils/salaryPeriod';
import { getSettingsMap } from '../../utils/settingsCache';
import { offOn } from '../../utils/dayOff';
import { sendWebhookNotification } from '../../utils/notifications';
import { afterReply } from '../../utils/afterReply';
import { writeAuditLog } from '../../utils/audit';
import { computeDayWork } from '../../utils/attendanceCalc';
import { checkoutDeadline, eventShiftTimes, shiftDateFor, shiftEndAt } from '../../utils/shiftTimes';
import { buildPayrollSettings, dayRules } from '../../utils/payrollRules';
import { AUTO_PUNCH_COOLDOWN_MS, canStillArrive, currentStatus, decidePunch, liveWorkDate, openShift, placeCorrection, shiftForNewDay, type PunchDecision, type PunchType } from './punchRules';
import { calendarDate } from './workDate';
import { getTodayWorkDate, statusEventFields, statusEventsWhere } from './rollover';
import { mergeReview, oldPunchFlags, reviewFields, withoutReason } from './rules';
import { savePunchPhoto } from './photos';

export type PunchActor = { id?: string; username?: string; role: string; ipAddress: string };

export type SyncResult = {
  index: number;
  clientEventId?: string;
  employeeCode: string;
  /** rejected: the server will never take it. failed: something went wrong, send it again. */
  status: 'merged' | 'skipped' | 'rejected' | 'failed';
  reason?: string;
};

/** How far back a worker's punches are read to decide what the next one means. */
const HISTORY_MS = 48 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Runs `fn` while no other punch for this worker is being decided. Do all of its work through `tx`:
 * a query outside it is saved even when this fails, and takes four trips to the database, not one.
 */
export function withWorkerLock<T>(workerId: string, fn: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
  return prisma.$transaction(
    async (tx) => {
      await lockWorker(tx, workerId);
      return fn(tx);
    },
    LOCK_LIMITS,
  );
}

const LOCK_LIMITS = { maxWait: 10_000, timeout: 20_000 };

const lockWorker = (tx: Prisma.TransactionClient, workerId: string) =>
  tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${workerId}))`;

type NewPunch = {
  requested: PunchType | 'auto';
  at: Date;
  method: string;
  confidence: number | null;
  actorId: string | null | undefined;
  clientEventId: string | null;
  deviceSequence?: number | null;
  /** Review columns from the kiosk's evidence; empty for punches made on the dashboard */
  review: Partial<ReturnType<typeof reviewFields>>;
  extraFlags: string[];
};

/**
 * Decides what a punch means and stores it. The worker must be locked in `tx`.
 * The database is far from the server, so everything needed is read in one query.
 */
async function storePunch(tx: Prisma.TransactionClient, worker: { id: string; isActive: boolean; shift: Shift | null }, p: NewPunch, preloaded?: { found: AttendanceEvent[]; retired: boolean; closedPeriods: string[] }) {
  const at = p.at.getTime();
  const nearby = { timestamp: { gte: new Date(at - HISTORY_MS), lte: new Date(at + DAY_MS) } };
  const found = preloaded?.found ?? await tx.attendanceEvent.findMany({
    where: p.clientEventId
      ? { OR: [{ workerId: worker.id, ...nearby }, { clientEventId: p.clientEventId }] }
      : { workerId: worker.id, ...nearby },
    orderBy: { timestamp: 'asc' },
  });

  const sent = p.clientEventId ? found.find((e) => e.clientEventId === p.clientEventId) : undefined;
  if (sent && sent.workerId !== worker.id) {
    return { kind: 'refused' as const, status: 409, error: 'Punch ID belongs to a different worker' };
  }
  if (sent) return { kind: 'duplicate' as const, event: sent };
  if (p.clientEventId && (preloaded?.retired ?? !!(await tx.punchHistory.findFirst({
    where: { clientEventId: p.clientEventId, operation: 'DELETE' }, select: { id: true },
  })))) return { kind: 'refused' as const, status: 400, error: 'This punch was removed after review. Contact a supervisor.' };
  // Never 403: the kiosk reads that as a revoked token
  if (!worker.isActive) return { kind: 'refused' as const, status: 409, error: 'Worker is deactivated' };
  if (p.requested === 'auto' || p.requested === 'lunch-break') {
    const recent = found.filter((e) => Math.abs(e.timestamp.getTime() - at) < AUTO_PUNCH_COOLDOWN_MS).pop();
    if (recent) return { kind: 'duplicate' as const, event: recent };
  }

  const events = found.filter((e) => e.timestamp.getTime() <= at);
  const decision: PunchDecision = decidePunch({ requested: p.requested, events, at: p.at, shift: worker.shift });
  if (!decision.ok) return { kind: 'refused' as const, status: 400, error: decision.error };

  if (!preloaded) await tx.$executeRaw`SELECT pg_advisory_xact_lock_shared(71861, ${companyId()}::int)`;
  const closed = preloaded
    ? preloaded.closedPeriods.some(period => {
      const bounds = parsePeriodLabelBounds(period);
      return bounds && decision.workDate >= bounds.from && decision.workDate <= bounds.to;
    })
    : !!(await findFinalizedExportCovering(decision.workDate, tx));
  const event = await tx.attendanceEvent.create({
    data: {
      workerId: worker.id,
      eventType: decision.eventType,
      method: p.method,
      confidence: p.confidence,
      timestamp: p.at,
      occurredAt: p.at,
      receivedAt: new Date(),
      workDate: decision.workDate,
      shiftStart: decision.shiftStart,
      shiftEnd: decision.shiftEnd,
      actorId: p.actorId,
      clientEventId: p.clientEventId,
      deviceSequence: p.deviceSequence,
      syncStatus: 'accepted',
      ...mergeReview(p.review, [...decision.flags, ...(closed ? ['month_closed'] : []), ...(found.length > events.length ? ['out_of_order'] : []), ...p.extraFlags]),
    },
  });
  return { kind: 'created' as const, event, decision };
}

type FastPunchRow = { worker: any; events: any[]; retired: boolean; closed_periods: string[] };

/** PostgreSQL timestamp columns have no zone; JSON conversion must keep their UTC meaning. */
const utcTimestamp = (value: string) => new Date(/[zZ]|[+-]\d\d:\d\d$/.test(value) ? value : `${value}Z`);

/** One read takes the worker lock and gathers every fact needed by the decision. */
async function readPunchState(tx: Prisma.TransactionClient, employeeCode: string, at: Date, clientEventId: string | null) {
  const [row] = await tx.$queryRaw<FastPunchRow[]>`
    SELECT worker, events, retired, closed_periods FROM read_locked_punch_state(${companyId()}::integer,
      ${employeeCode}, ${at}::timestamp, ${clientEventId})`;
  if (!row) return null;
  const found = row.events.map((e) => ({ ...e, timestamp: utcTimestamp(e.timestamp), occurredAt: e.occurredAt ? utcTimestamp(e.occurredAt) : null,
    receivedAt: utcTimestamp(e.receivedAt) })) as AttendanceEvent[];
  const worker = row.worker;
  if (worker.shift?.createdAt) worker.shift.createdAt = utcTimestamp(worker.shift.createdAt);
  return { worker: worker as { id: string; employeeCode: string; name: string; department: string; role: string; isActive: boolean; shift: Shift | null }, found, retired: row.retired, closedPeriods: row.closed_periods };
}

/** A punch the server will not take is written down, so a supervisor can add it by hand if it was real. */
function logRefusal(actor: PunchActor, employeeCode: string, reason: string, occurredAt: unknown) {
  return writeAuditLog({
    actor: actor.username || 'Kiosk Terminal',
    action: 'PUNCH_REFUSED',
    target: employeeCode,
    details: JSON.stringify({ reason, occurredAt }),
    ipAddress: actor.ipAddress,
  });
}

const currentShiftOf = async (workerId: string, db: Prisma.TransactionClient) =>
  (await db.worker.findUnique({ where: { id: workerId }, include: { shift: true } }))?.shift;

/** Where a manual correction goes among the worker's punches, or why it does not fit. */
export async function checkCorrection(workerId: string, eventType: string, at: Date, db: Prisma.TransactionClient = prisma) {
  const events = await db.attendanceEvent.findMany({
    where: { workerId, timestamp: { gte: new Date(at.getTime() - HISTORY_MS), lte: new Date(at.getTime() + DAY_MS) } },
    orderBy: { timestamp: 'asc' },
  });
  const current = await currentShiftOf(workerId, db);
  const nearest = async (side: 'lt' | 'gt') => {
    const reach = new Date(at.getTime() + (side === 'lt' ? -14 : 14) * DAY_MS);
    const found = await db.attendanceEvent.findFirst({
      where: {
        workerId,
        eventType: 'checked-in',
        shiftStart: { not: null },
        timestamp: side === 'lt' ? { lt: at, gte: reach } : { gt: at, lte: reach },
      },
      orderBy: { timestamp: side === 'lt' ? 'desc' : 'asc' },
    });
    return found ? eventShiftTimes(found, current) : undefined;
  };
  const newDay = shiftForNewDay(at, current, await nearest('lt'), await nearest('gt'));
  return placeCorrection(events, { eventType, timestamp: at }, current, newDay);
}

type CheckIn = {
  workerId: string;
  workDate: string | null;
  timestamp: Date;
  shiftStart: string | null;
  shiftEnd: string | null;
};

/** What a check-in still lacks: whether it has a check-out, one awaiting approval, and when its shift ends. */
export async function checkoutState(checkIn: CheckIn, db: Prisma.TransactionClient = prisma) {
  const times = eventShiftTimes(checkIn, await currentShiftOf(checkIn.workerId, db));
  const workDate = checkIn.workDate ?? shiftDateFor(checkIn.timestamp, times);
  const deadline = checkoutDeadline(workDate, times);
  const closed = await db.attendanceEvent.findFirst({
    where: {
      workerId: checkIn.workerId,
      workDate: checkIn.workDate,
      eventType: 'checked-out',
      timestamp: { gt: checkIn.timestamp },
    },
    select: { id: true },
  });
  const pending = await db.manualCorrection.findFirst({
    where: {
      workerId: checkIn.workerId,
      eventType: 'checked-out',
      status: 'pending',
      correctedTime: { gt: checkIn.timestamp, lte: deadline },
    },
    select: { id: true },
  });
  return { missing: !closed, pending: !!pending, shiftEndsAt: shiftEndAt(workDate, times), deadline };
}

/** A check-out has been added at `at`: the shift it closes is no longer forgotten. */
export async function resolveForgottenFlag(workerId: string, at: Date, db: Prisma.TransactionClient = prisma): Promise<void> {
  const events = await db.attendanceEvent.findMany({
    where: { workerId, timestamp: { gte: new Date(at.getTime() - HISTORY_MS), lt: at } },
    orderBy: { timestamp: 'asc' },
  });
  const open = openShift(events, at, await currentShiftOf(workerId, db));
  const opening = events.find((e) => e.timestamp.getTime() === open?.startedAt.getTime());
  if (!opening || !opening.reviewReasons?.split(',').includes('no_checkout')) return;
  await db.attendanceEvent.update({ where: { id: opening.id }, data: withoutReason(opening.reviewReasons, 'no_checkout') });
}

function emitWorkerScanned(worker: any, event: any, status: string) {
  try {
    const { emitToCompany } = require('../../socket');
    emitToCompany('worker_scanned', {
      id: worker.employeeCode,
      name: worker.name,
      department: worker.department,
      role: worker.role,
      status,
      lastEvent: new Date(event.timestamp).toISOString(),
      method: event.method,
    });
  } catch (wsErr) {
    console.error('[WebSocket Emit Error]', wsErr);
  }
}

export function recentEvents(limit: number) {
  return prisma.attendanceEvent.findMany({
    take: limit,
    orderBy: { timestamp: 'desc' },
    include: { worker: true },
  });
}

/** Today's punches of one worker, or null when the worker is unknown. */
export async function workerToday(employeeCode: string) {
  const worker = await prisma.worker.findUnique({ where: workerCode(employeeCode) });
  if (!worker) return null;
  const todayWorkDate = await getTodayWorkDate();
  return prisma.attendanceEvent.findMany({
    where: { workerId: worker.id, workDate: todayWorkDate },
    orderBy: { timestamp: 'asc' },
  });
}

/** Every active worker, with only what the live screens show. The photo and face data are left out: none of them shows those. */
export const liveWorkers = (now: Date) => prisma.worker.findMany({
  where: { isActive: true },
  select: {
    employeeCode: true,
    name: true,
    department: true,
    role: true,
    shiftId: true,
    shift: true,
    attendanceEvents: {
      select: statusEventFields,
      where: statusEventsWhere(calendarDate(now), now),
      orderBy: { timestamp: 'asc' },
    },
  },
});

/** Today's status per worker (resets each work day). Pass `workers` when they are already loaded. */
export async function liveStatus(now: Date = new Date(), loaded?: Awaited<ReturnType<typeof liveWorkers>>) {
  const todayWorkDate = calendarDate(now);
  const settings = await getSettingsMap();
  const [workers, off] = await Promise.all([loaded ?? liveWorkers(now), offOn(todayWorkDate, settings)]);
  const payroll = buildPayrollSettings(settings);

  return workers.map((w: any) => {
    const status = currentStatus(w.attendanceEvents, now, todayWorkDate, w.shift);
    // The worker's own work day: a night that began yesterday evening is still theirs after midnight
    const workDate = liveWorkDate(w.attendanceEvents, now, todayWorkDate, w.shift);
    const dayEvents = w.attendanceEvents.filter((e: any) => e.workDate === workDate);
    // An earlier day's finished punches are not this day's last event
    const shown = status === 'absent' || status === 'checked-out' ? dayEvents : w.attendanceEvents;
    const latest = shown[shown.length - 1];

    let duration = '-';
    let durationMins = 0;

    if (latest && ['checked-in', 'tea-break', 'lunch-break'].includes(status)) {
      const diffMs = now.getTime() - new Date(latest.timestamp).getTime();
      const mins = Math.floor(diffMs / 60000);
      const hrs = Math.floor(mins / 60);
      const remMins = mins % 60;
      duration = hrs > 0 ? `${hrs}h ${remMins}m` : `${mins}m`;
      durationMins = mins;
    } else if (status === 'checked-out') {
      duration = 'Out';
    }
    const today = computeDayWork(dayEvents, dayRules(payroll, w.shift), now);
    const dayOff = status === 'absent' ? off(w.employeeCode) : null;

    return {
      id: w.employeeCode,
      name: w.name,
      department: w.department,
      role: w.role,
      status,
      /** Not in, but not expected either: a holiday, or a full day's leave */
      off: dayOff,
      notInYet: status === 'absent' && !dayOff && canStillArrive(workDate, now, w.shift),
      lastEvent: latest ? new Date(latest.timestamp).toISOString() : null,
      method: latest?.method ?? '-',
      duration,
      durationMins,
      workDate,
      late: today.late,
      lateMinutes: today.lateMinutes,
      leftEarly: today.leftEarly,
      earlyMinutes: today.earlyMinutes,
    };
  });
}

export async function logPunch(input: any, actor: PunchActor): Promise<{ status: number; body: object }> {
  const { employeeCode, eventType, method, confidence } = input;
  if (!employeeCode || !eventType) {
    return { status: 400, body: { error: 'Missing employeeCode or eventType' } };
  }

  const validEvents = ['checked-in', 'tea-break', 'lunch-break', 'checked-out', 'auto'];
  if (!validEvents.includes(eventType)) {
    return { status: 400, body: { error: `Invalid eventType. Must be one of: ${validEvents.join(', ')}` } };
  }

  const isTerminal = actor.role === 'terminal';
  if (isTerminal && method && method !== 'face') {
    return { status: 403, body: { error: 'Terminals cannot create manual attendance events' } };
  }
  if (!isTerminal && !['admin', 'hr', 'supervisor'].includes(actor.role)) {
    return { status: 403, body: { error: 'Attendance event creation is not permitted for this account' } };
  }
  const actorName = actor.username || 'System';
  const clientEventId = typeof input.clientEventId === 'string' ? input.clientEventId : null;
  const occurredAt = input.occurredAt ? new Date(input.occurredAt) : new Date();
  if (Number.isNaN(occurredAt.getTime())) {
    return { status: 400, body: { error: 'Invalid occurredAt timestamp' } };
  }
  const refuse = async (status: number, error: string) => {
    await logRefusal(actor, String(employeeCode), error, occurredAt.toISOString());
    return { status, body: { error } };
  };
  const normalizedConfidence = confidence == null ? null : Number(confidence);
  if (normalizedConfidence != null && (!Number.isFinite(normalizedConfidence) || normalizedConfidence < 0 || normalizedConfidence > 100)) {
    return { status: 400, body: { error: 'confidence must be a number between 0 and 100' } };
  }

  if (occurredAt.getTime() > Date.now() + 5 * 60 * 1000) {
    return refuse(400, 'Attendance events cannot be more than 5 minutes in the future').catch(() => ({ status: 500, body: { error: 'Failed to log event' } }));
  }

  try {
    const punch: NewPunch = {
      requested: eventType,
      at: occurredAt,
      method: method ?? 'face',
      confidence: normalizedConfidence,
      actorId: isTerminal ? null : actor.id,
      clientEventId,
      review: isTerminal ? reviewFields(input) : {},
      extraFlags: isTerminal ? oldPunchFlags(occurredAt, new Date(), false) : [],
    };
    const saved = await ownerDatabase.$transaction(async (tx) => {
      const state = await readPunchState(tx, employeeCode, occurredAt, clientEventId);
      if (!state) return null;
      return { worker: state.worker, stored: await storePunch(tx, state.worker, punch, state) };
    }, LOCK_LIMITS);
    if (!saved) return await refuse(404, 'Worker not found');
    const { worker, stored } = saved;
    if (stored.kind === 'refused') return await refuse(stored.status, stored.error);
    const { shift: _shift, ...person } = worker;
    if (stored.kind === 'duplicate') return { status: 200, body: { ...stored.event, worker: person, syncStatus: 'duplicate' } };
    const { event, decision } = stored;
    const finalEventType = decision.eventType;
    const workDate = decision.workDate;

    // The punch is saved: the kiosk is told now, and the rest follows
    if (isTerminal) {
      afterReply('punch photo', () => savePunchPhoto({
        workerId: worker.id, eventId: event.id, kind: 'punch', snapshot: input.snapshot, takenAt: occurredAt, deviceIp: actor.ipAddress,
      }));
    }
    afterReply('punch audit', () => writeAuditLog({
      actor: actorName,
      action: method === 'manual' ? 'Manual Event' : 'Face Recognition',
      target: `${worker.name} (${worker.employeeCode})`,
      details: `${finalEventType} via ${method ?? 'face'}${confidence ? ` (confidence: ${confidence}%)` : ''} [${workDate}]`,
      ipAddress: actor.ipAddress,
    }));
    emitWorkerScanned(worker, event, finalEventType);
    if (finalEventType === 'checked-out') afterReply('overtime alert', async () => {
      const settings = await getSettingsMap();
      if (settings.notif_overtime_alert !== 'true') return;
      const todayEvents = await prisma.attendanceEvent.findMany({
        where: { workerId: worker.id, workDate },
        orderBy: { timestamp: 'asc' },
      });
      const payroll = buildPayrollSettings(settings);
      const worked = computeDayWork(todayEvents, dayRules(payroll, worker.shift)).workedHours;
      if (worked > payroll.overtimeThreshold) {
        sendWebhookNotification(
          'notif_overtime_alert',
          `⏱️ **Overtime**\nWorker \`${worker.name}\` (${employeeCode}) worked ${worked.toFixed(1)}h (threshold ${payroll.overtimeThreshold}h).`,
        ).catch(() => {});
      }
    });

    return { status: 201, body: { ...event, worker: person, syncStatus: 'accepted', lunch: decision.lunch } };
  } catch (err: any) {
    if (String(err?.message).includes('PAYROLL_FINALIZED')) return refuse(409, 'Payroll is closed for this shift. Ask a supervisor to reconcile the punch.');
    if (String(err?.message).includes('Retired punch ID')) return refuse(400, 'This punch was removed after review. Contact a supervisor.');
    // The same device event under another worker's name
    if (err?.code === 'P2002' && clientEventId) {
      const existing = await prisma.attendanceEvent.findUnique({ where: deviceEvent(clientEventId), include: { worker: { select: { employeeCode: true } } } }).catch(() => null);
      if (existing && existing.worker.employeeCode !== employeeCode) return refuse(409, 'Punch ID belongs to a different worker');
      if (existing) return { status: 200, body: { ...existing, syncStatus: 'duplicate' } };
    }
    console.error('[Punch]', err?.message);
    return { status: 500, body: { error: 'Failed to log event' } };
  }
}

export function findRecentPunch(workerId: string, at: Date, tx: Prisma.TransactionClient) {
  return tx.attendanceEvent.findFirst({
    where: { workerId, timestamp: { gt: new Date(at.getTime() - AUTO_PUNCH_COOLDOWN_MS), lt: new Date(at.getTime() + AUTO_PUNCH_COOLDOWN_MS) } },
    select: { id: true },
  });
}

export async function syncPunches(events: any[], actor: PunchActor) {
  const actorName = actor.username || 'Kiosk Terminal';

  const sorted = events
    .map((event, index) => ({ event, index }))
    .sort((a, b) => new Date(a.event.timestamp).getTime() - new Date(b.event.timestamp).getTime());

  const results: SyncResult[] = [];

  for (let i = 0; i < sorted.length; i++) {
    const originalIndex = sorted[i].index;
    const e = sorted[i].event;
    const { employeeCode, eventType, method, confidence, timestamp, clientEventId, deviceSequence } = e;
    const done = (status: SyncResult['status'], reason?: string) => {
      results.push({ index: originalIndex, clientEventId, employeeCode: employeeCode ?? '?', status, ...(reason ? { reason } : {}) });
    };

    try {
      const reject = async (reason: string) => {
        await logRefusal(actor, String(employeeCode ?? '?'), reason, timestamp ?? null);
        done('rejected', reason);
      };

      if (!employeeCode || !eventType || !clientEventId) {
        await reject('Missing employeeCode, eventType, or clientEventId');
        continue;
      }
      const validEvents = ['checked-in', 'tea-break', 'lunch-break', 'checked-out', 'auto'];
      if (!validEvents.includes(eventType)) {
        await reject(`Invalid eventType: ${eventType}`);
        continue;
      }

      if (method && method !== 'face') {
        await reject('Unsupported kiosk method');
        continue;
      }
      const prior = await prisma.attendanceEvent.findUnique({
        where: deviceEvent(clientEventId), select: { worker: { select: { employeeCode: true } } },
      });
      if (prior && prior.worker.employeeCode !== employeeCode) {
        await reject('Punch ID belongs to a different worker');
        continue;
      }
      if (prior) {
        done('skipped', 'Duplicate clientEventId');
        continue;
      }

      const eventTimestamp = timestamp ? new Date(timestamp) : new Date();
      if (isNaN(eventTimestamp.getTime())) {
        await reject('Invalid timestamp format');
        continue;
      }
      if (eventTimestamp.getTime() > Date.now() + 5 * 60 * 1000) {
        await reject('Event timestamp is too far in the future');
        continue;
      }
      const normalizedConfidence = confidence == null ? null : Number(confidence);
      if (normalizedConfidence != null && (!Number.isFinite(normalizedConfidence) || normalizedConfidence < 0 || normalizedConfidence > 100)) {
        await reject('confidence must be between 0 and 100');
        continue;
      }

      const worker = await prisma.worker.findUnique({ where: workerCode(employeeCode), include: { shift: true } });
      if (!worker) {
        await reject('Worker not found');
        continue;
      }
      if (!worker.isActive) {
        await reject('Worker is deactivated');
        continue;
      }

      const stored = await withWorkerLock(worker.id, (tx) => storePunch(tx, worker, {
        requested: eventType,
        at: eventTimestamp,
        method: method ?? 'face',
        confidence: normalizedConfidence,
        actorId: null,
        clientEventId,
        deviceSequence: deviceSequence == null ? null : Number(deviceSequence),
        review: reviewFields(e),
        extraFlags: oldPunchFlags(eventTimestamp, new Date(), true),
      }));
      if (stored.kind === 'duplicate') {
        done('skipped', 'Punched within the last 3 minutes');
        continue;
      }
      if (stored.kind === 'refused') {
        await reject(stored.error);
        continue;
      }

      await savePunchPhoto({
        workerId: worker.id, eventId: stored.event.id, kind: 'punch', snapshot: e.snapshot, takenAt: eventTimestamp, deviceIp: actor.ipAddress,
      });

      emitWorkerScanned(worker, stored.event, stored.decision.eventType);

      done('merged');
    } catch (err: any) {
      console.error(`[Bulk Sync] Error processing event ${i}:`, err.message);
      // A unique constraint failure alone does not prove delivery. Reconcile on retry.
      done('failed', 'Could not confirm punch. Retry with the same ID.');
    }
  }

  const count = (status: SyncResult['status']) => results.filter((r) => r.status === status).length;
  const totals = { merged: count('merged'), skipped: count('skipped'), rejected: count('rejected'), failed: count('failed') };

  await prisma.auditLog.create({
    data: {
      actor: actorName,
      action: 'Bulk Attendance Sync',
      target: 'Kiosk',
      details: `Synced ${events.length} offline events: ${totals.merged} merged, ${totals.skipped} skipped, ${totals.rejected} rejected, ${totals.failed} failed.`,
      ipAddress: actor.ipAddress,
    },
  });

  try {
    const { emitToCompany } = require('../../socket');
    emitToCompany('bulk_sync_complete', totals);
  } catch (_) {}

  return { ...totals, total: events.length, results };
}
