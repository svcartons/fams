/** Punch review: what is waiting for a supervisor, and accepting or rejecting it. */
import prisma, { companyId } from '../../db';
import { writeAuditLog } from '../../utils/audit';
import { decryptBiometric } from '../../utils/biometricCrypto';
import { findFinalizedExportCovering, parsePeriodLabelBounds } from '../../utils/salaryPeriod';
import { checkoutState, calendarDate } from '../punches';

const REFUSED_DAYS = 7;

export async function getQueue() {
  const events = await prisma.attendanceEvent.findMany({
    where: { reviewStatus: 'pending' },
    include: { worker: true, snapshot: { select: { id: true, deviceIp: true } } },
    orderBy: { timestamp: 'desc' },
    take: 200,
  });
  const refused = await prisma.punchSnapshot.findMany({
    where: { kind: 'refused', takenAt: { gte: new Date(Date.now() - REFUSED_DAYS * 86400000) } },
    select: { id: true, workerId: true, takenAt: true },
    orderBy: { takenAt: 'desc' },
    take: 100,
  });
  const workers = await prisma.worker.findMany({
    where: { id: { in: refused.map((r) => r.workerId) } },
    select: { id: true, name: true, employeeCode: true },
  });
  const byId = new Map(workers.map((w) => [w.id, w]));
  const states = await Promise.all(
    events.map((e) => (e.reviewReasons?.split(',').includes('no_checkout') ? checkoutState(e) : null)),
  );
  const finalized = await prisma.payrollExport.findMany({
    where: { status: 'finalized', finalizedAt: { not: null } },
    select: { period: true },
  });
  const closedBounds = finalized.map((row) => parsePeriodLabelBounds(row.period)).filter((bounds) => bounds !== null);
  return {
    pending: events.map((e, i) => ({
      monthClosed: closedBounds.some((bounds) => {
        const date = e.workDate ?? calendarDate(e.timestamp);
        return date >= bounds.from && date <= bounds.to;
      }),
      missingCheckout: states[i]?.missing ?? false,
      checkoutPending: states[i]?.pending ?? false,
      shiftEndsAt: states[i]?.shiftEndsAt ?? null,
      eventId: e.id,
      workerId: e.workerId,
      workerName: e.worker.name,
      employeeCode: e.worker.employeeCode,
      eventType: e.eventType,
      timestamp: e.timestamp,
      device: e.snapshot?.deviceIp ?? null,
      reasons: e.reviewReasons?.split(',') ?? [],
      snapshotId: e.snapshot?.id ?? null,
    })),
    refused: refused.map((r) => ({
      snapshotId: r.id,
      employeeCode: byId.get(r.workerId)?.employeeCode ?? null,
      workerName: byId.get(r.workerId)?.name ?? null,
      takenAt: r.takenAt,
    })),
  };
}

export const getPendingCount = () => prisma.attendanceEvent.count({ where: { reviewStatus: 'pending' } });

export async function getPhoto(id: string): Promise<string | null> {
  const row = await prisma.punchSnapshot.findUnique({ where: { id } });
  return row ? decryptBiometric(row.image) : null;
}

export async function getReferencePhoto(workerId: string): Promise<string | null> {
  const worker = await prisma.worker.findUnique({ where: { id: workerId }, select: { avatarPhoto: true } });
  return worker?.avatarPhoto ?? null;
}

export type Decision = 'done' | 'not_found' | 'not_pending' | 'needs_checkout' | 'finalized';
type Actor = { name: string; ipAddress: string };

async function findPending(eventId: string) {
  const event = await prisma.attendanceEvent.findUnique({ where: { id: eventId }, include: { worker: true } });
  if (!event) return 'not_found' as const;
  return event.reviewStatus === 'pending' ? event : ('not_pending' as const);
}

export async function acceptPunch(eventId: string, actor: Actor): Promise<Decision> {
  const event = await findPending(eventId);
  if (typeof event === 'string') return event;
  const reasons = event.reviewReasons?.split(',') ?? [];
  const closed = await findFinalizedExportCovering(event.workDate ?? calendarDate(event.timestamp));
  if (reasons.includes('no_checkout') && !closed && (await checkoutState(event)).missing) {
    // Accept settles the other reasons only; "Live check off" is a note, not a reason
    if (!reasons.some((r) => r !== 'no_checkout' && r !== 'liveness_off')) return 'needs_checkout';
    const left = reasons.filter((r) => r === 'no_checkout' || r === 'liveness_off');
    await prisma.attendanceEvent.update({ where: { id: eventId }, data: { reviewReasons: left.join(',') } });
  } else {
    await prisma.attendanceEvent.update({ where: { id: eventId }, data: { reviewStatus: 'accepted' } });
  }
  await writeAuditLog({
    actor: actor.name,
    action: 'REVIEW_ACCEPT',
    target: event.worker.employeeCode,
    details: `accepted punch at ${event.timestamp.toISOString()}`,
    ipAddress: actor.ipAddress,
  });
  return 'done';
}

/** Deletes the punch but keeps its photo as evidence. */
export async function rejectPunch(eventId: string, reason: string, actor: Actor): Promise<Decision> {
  return prisma.$transaction(async (tx): Promise<Decision> => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock_shared(71861, ${companyId()}::int)`;
    const event = await tx.attendanceEvent.findUnique({ where: { id: eventId }, include: { worker: true } });
    if (!event) return 'not_found';
    if (event.reviewStatus !== 'pending') return 'not_pending';
    const closed = await findFinalizedExportCovering(event.workDate ?? calendarDate(event.timestamp), tx);
    if (closed && (!event.reviewReasons?.split(',').includes('month_closed') || !closed.finalizedAt || event.receivedAt < closed.finalizedAt)) return 'finalized';
    await tx.punchSnapshot.updateMany({ where: { eventId }, data: { kind: 'rejected', eventId: null } });
    await tx.attendanceEvent.delete({ where: { id: eventId, reviewStatus: 'pending' } });
    // Keep the original punch evidence without copying biometrics into the audit log.
    await writeAuditLog({
      actor: actor.name,
      action: 'REVIEW_REJECT',
      target: event.worker.employeeCode,
      details: JSON.stringify({
        employeeCode: event.worker.employeeCode, timestamp: event.timestamp.toISOString(), reason,
        eventId, clientEventId: event.clientEventId, workerId: event.workerId, eventType: event.eventType,
        workDate: event.workDate, method: event.method, receivedAt: event.receivedAt,
        shiftStart: event.shiftStart, shiftEnd: event.shiftEnd, reviewReasons: event.reviewReasons,
      }),
      ipAddress: actor.ipAddress,
    }, tx);
    return 'done';
  });
}
