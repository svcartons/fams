/** Recording punches, live and from the offline queue. */
import prisma from '../../db';
import { getSettingsMap } from '../../utils/settingsCache';
import { sendWebhookNotification } from '../../utils/notifications';
import { writeAuditLog } from '../../utils/audit';
import { AUTO_PUNCH_COOLDOWN_MS, resolveAutoPunch } from './punchRules';
import { getTodayWorkDate, getWorkDateForTimestamp } from './rollover';
import { statusFromTodayEvents } from './workDate';
import { reviewFields } from './rules';
import { savePunchPhoto } from './photos';

export type PunchActor = { id?: string; username?: string; role: string; ipAddress: string };

export type SyncResult = {
  index: number;
  clientEventId?: string;
  employeeCode: string;
  status: 'merged' | 'skipped' | 'failed';
  reason?: string;
};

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

function emitWorkerScanned(worker: any, event: any, status: string) {
  try {
    const { getIO } = require('../../socket');
    getIO().emit('worker_scanned', {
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
  const worker = await prisma.worker.findUnique({ where: { employeeCode } });
  if (!worker) return null;
  const todayWorkDate = await getTodayWorkDate();
  return prisma.attendanceEvent.findMany({
    where: { workerId: worker.id, workDate: todayWorkDate },
    orderBy: { timestamp: 'asc' },
  });
}

/** Today's status per worker (resets each work day). */
export async function liveStatus(now: Date = new Date()) {
  const todayWorkDate = await getTodayWorkDate();

  const workers = await prisma.worker.findMany({
    where: { isActive: true },
    include: {
      attendanceEvents: {
        where: { workDate: todayWorkDate },
        orderBy: { timestamp: 'asc' },
      },
    },
  });

  return workers.map((w: any) => {
    const todayEvents = w.attendanceEvents;
    const status = statusFromTodayEvents(todayEvents);
    const latest = todayEvents[todayEvents.length - 1];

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

    return {
      id: w.employeeCode,
      name: w.name,
      department: w.department,
      role: w.role,
      status,
      lastEvent: latest ? new Date(latest.timestamp).toISOString() : null,
      method: latest?.method ?? '-',
      duration,
      durationMins,
      avatarPhoto: w.avatarPhoto,
      workDate: todayWorkDate,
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
  if (isTerminal && method === 'manual') {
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
  if (occurredAt.getTime() > Date.now() + 5 * 60 * 1000) {
    return { status: 400, body: { error: 'Attendance events cannot be more than 5 minutes in the future' } };
  }
  const normalizedConfidence = confidence == null ? null : Number(confidence);
  if (normalizedConfidence != null && (!Number.isFinite(normalizedConfidence) || normalizedConfidence < 0 || normalizedConfidence > 100)) {
    return { status: 400, body: { error: 'confidence must be a number between 0 and 100' } };
  }

  if (clientEventId) {
    const existingEvent = await prisma.attendanceEvent.findUnique({ where: { clientEventId } });
    if (existingEvent) return { status: 200, body: { ...existingEvent, syncStatus: 'duplicate' } };
  }

  try {
    let workDate = await getWorkDateForTimestamp(occurredAt);
    const worker = await prisma.worker.findUnique({
      where: { employeeCode },
      include: {
        shift: true,
        attendanceEvents: {
          where: { workDate, timestamp: { lte: occurredAt } },
          orderBy: { timestamp: 'desc' },
          take: 1,
        },
      },
    });
    if (!worker) return { status: 404, body: { error: 'Worker not found' } };

    const latestOnDay = worker.attendanceEvents[0] ?? null;

    let finalEventType = eventType;
    if (eventType === 'auto') {
      const recent = await findRecentPunch(worker.id, occurredAt);
      if (recent) return { status: 200, body: { ...recent, syncStatus: 'duplicate' } };

      const previous = await prisma.attendanceEvent.findFirst({
        where: { workerId: worker.id, timestamp: { lte: occurredAt } },
        orderBy: { timestamp: 'desc' },
      });
      ({ eventType: finalEventType, workDate } = resolveAutoPunch({
        latestOnDay, previous, at: occurredAt, workDate, shift: worker.shift,
      }));
    }

    if (latestOnDay && latestOnDay.eventType === finalEventType) {
      return { status: 400, body: { error: `Worker is already ${finalEventType} today` } };
    }

    const event = await prisma.attendanceEvent.create({
      data: {
        workerId: worker.id,
        eventType: finalEventType,
        method: method ?? 'face',
        confidence: normalizedConfidence,
        timestamp: occurredAt,
        occurredAt,
        receivedAt: new Date(),
        workDate,
        actorId: isTerminal ? null : actor.id,
        clientEventId,
        syncStatus: 'accepted',
        ...(isTerminal ? reviewFields(input) : {}),
      },
      include: { worker: true },
    });

    if (isTerminal) {
      await savePunchPhoto({
        workerId: worker.id, eventId: event.id, kind: 'punch', snapshot: input.snapshot, takenAt: occurredAt, deviceIp: actor.ipAddress,
      });
    }

    await writeAuditLog({
      actor: actorName,
      action: method === 'manual' ? 'Manual Event' : 'Face Recognition',
      target: `${worker.name} (${worker.employeeCode})`,
      details: `${finalEventType} via ${method ?? 'face'}${confidence ? ` (confidence: ${confidence}%)` : ''} [${workDate}]`,
      ipAddress: actor.ipAddress,
    });

    emitWorkerScanned(worker, event, finalEventType);

    const settings = await getSettingsMap();
    if (finalEventType === 'checked-out' && settings.notif_overtime_alert === 'true') {
      const todayEvents = await prisma.attendanceEvent.findMany({
        where: { workerId: worker.id, workDate },
        orderBy: { timestamp: 'asc' },
      });
      let workedMs = 0;
      let checkIn: Date | null = null;
      for (const ev of todayEvents) {
        if (ev.eventType === 'checked-in') checkIn = ev.timestamp;
        if (ev.eventType === 'checked-out' && checkIn) {
          workedMs += ev.timestamp.getTime() - checkIn.getTime();
          checkIn = null;
        }
      }
      const otHours = Number(settings.overtimeThreshold || 9);
      if (workedMs / 3600000 > otHours) {
        sendWebhookNotification(
          'notif_overtime_alert',
          `⏱️ **Overtime**\nWorker \`${worker.name}\` (${employeeCode}) worked ${(workedMs / 3600000).toFixed(1)}h (threshold ${otHours}h).`,
        ).catch(() => {});
      }
    }

    return { status: 201, body: { ...event, syncStatus: 'accepted' } };
  } catch (err) {
    return { status: 500, body: { error: 'Failed to log event' } };
  }
}

export async function syncPunches(events: any[], actor: PunchActor) {
  const actorName = actor.username || 'Kiosk Terminal';

  const sorted = events
    .map((event, index) => ({ event, index }))
    .sort((a, b) => new Date(a.event.timestamp).getTime() - new Date(b.event.timestamp).getTime());

  const results: SyncResult[] = [];
  let merged = 0, skipped = 0, failed = 0;

  for (let i = 0; i < sorted.length; i++) {
    const originalIndex = sorted[i].index;
    const e = sorted[i].event;
    const { employeeCode, eventType, method, confidence, timestamp, clientEventId, deviceSequence } = e;

    if (!employeeCode || !eventType || !clientEventId) {
      results.push({ index: originalIndex, clientEventId, employeeCode: employeeCode ?? '?', status: 'failed', reason: 'Missing employeeCode, eventType, or clientEventId' });
      failed++;
      continue;
    }

    const validEvents = ['checked-in', 'tea-break', 'lunch-break', 'checked-out', 'auto'];
    if (!validEvents.includes(eventType)) {
      results.push({ index: originalIndex, clientEventId, employeeCode, status: 'failed', reason: `Invalid eventType: ${eventType}` });
      failed++;
      continue;
    }

    const eventTimestamp = timestamp ? new Date(timestamp) : new Date();
    if (isNaN(eventTimestamp.getTime())) {
      results.push({ index: originalIndex, clientEventId, employeeCode, status: 'failed', reason: 'Invalid timestamp format' });
      failed++;
      continue;
    }
    if (eventTimestamp.getTime() > Date.now() + 5 * 60 * 1000) {
      results.push({ index: originalIndex, clientEventId, employeeCode, status: 'failed', reason: 'Event timestamp is too far in the future' });
      failed++;
      continue;
    }
    const normalizedConfidence = confidence == null ? null : Number(confidence);
    if (normalizedConfidence != null && (!Number.isFinite(normalizedConfidence) || normalizedConfidence < 0 || normalizedConfidence > 100)) {
      results.push({ index: originalIndex, clientEventId, employeeCode, status: 'failed', reason: 'confidence must be between 0 and 100' });
      failed++;
      continue;
    }

    const duplicate = await prisma.attendanceEvent.findUnique({ where: { clientEventId } });
    if (duplicate) {
      results.push({ index: originalIndex, clientEventId, employeeCode, status: 'skipped', reason: 'Duplicate clientEventId' });
      skipped++;
      continue;
    }

    try {
      let eventWorkDate = await getWorkDateForTimestamp(eventTimestamp);

      const worker = await prisma.worker.findUnique({
        where: { employeeCode },
        include: {
          shift: true,
          attendanceEvents: {
            where: {
              workDate: eventWorkDate,
              timestamp: { lte: eventTimestamp },
            },
            orderBy: { timestamp: 'desc' },
            take: 1,
          },
        },
      });

      if (!worker) {
        results.push({ index: originalIndex, clientEventId, employeeCode, status: 'failed', reason: 'Worker not found' });
        failed++;
        continue;
      }

      const latestSameDay = worker.attendanceEvents[0] ?? null;

      let finalEventType = eventType;
      if (eventType === 'auto') {
        if (await findRecentPunch(worker.id, eventTimestamp)) {
          results.push({ index: originalIndex, clientEventId, employeeCode, status: 'skipped', reason: 'Punched within the last 3 minutes' });
          skipped++;
          continue;
        }
        const previous = await prisma.attendanceEvent.findFirst({
          where: { workerId: worker.id, timestamp: { lte: eventTimestamp } },
          orderBy: { timestamp: 'desc' },
        });
        ({ eventType: finalEventType, workDate: eventWorkDate } = resolveAutoPunch({
          latestOnDay: latestSameDay, previous, at: eventTimestamp, workDate: eventWorkDate, shift: worker.shift,
        }));
      }

      if (latestSameDay && latestSameDay.eventType === finalEventType) {
        const diffMs = Math.abs(eventTimestamp.getTime() - new Date(latestSameDay.timestamp).getTime());
        if (diffMs < 2 * 60 * 1000) {
          results.push({ index: originalIndex, clientEventId, employeeCode, status: 'skipped', reason: `Already ${finalEventType} (duplicate within 2 min)` });
          skipped++;
          continue;
        }
      }

      const created = await prisma.attendanceEvent.create({
        data: {
          workerId: worker.id,
          eventType: finalEventType,
          method: method ?? 'face',
          confidence: normalizedConfidence,
          timestamp: eventTimestamp,
          occurredAt: eventTimestamp,
          receivedAt: new Date(),
          workDate: eventWorkDate,
          clientEventId,
          deviceSequence: deviceSequence == null ? null : Number(deviceSequence),
          syncStatus: 'accepted',
          ...reviewFields(e),
        },
      });

      await savePunchPhoto({
        workerId: worker.id, eventId: created.id, kind: 'punch', snapshot: e.snapshot, takenAt: eventTimestamp, deviceIp: actor.ipAddress,
      });

      emitWorkerScanned(worker, created, finalEventType);

      results.push({ index: originalIndex, clientEventId, employeeCode, status: 'merged' });
      merged++;
    } catch (err: any) {
      console.error(`[Bulk Sync] Error processing event ${i}:`, err.message);
      if (err?.code === 'P2002') {
        results.push({ index: originalIndex, clientEventId, employeeCode, status: 'skipped', reason: 'Duplicate clientEventId' });
        skipped++;
        continue;
      }
      results.push({ index: originalIndex, clientEventId, employeeCode, status: 'failed', reason: err.message });
      failed++;
    }
  }

  await prisma.auditLog.create({
    data: {
      actor: actorName,
      action: 'Bulk Attendance Sync',
      target: 'Kiosk',
      details: `Synced ${events.length} offline events: ${merged} merged, ${skipped} skipped, ${failed} failed.`,
      ipAddress: actor.ipAddress,
    },
  });

  try {
    const { getIO } = require('../../socket');
    getIO().emit('bulk_sync_complete', { merged, skipped, failed });
  } catch (_) {}

  return { merged, skipped, failed, total: events.length, results };
}
