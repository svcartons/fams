import { Router, Request, Response } from 'express';
import prisma, { workerCode } from '../db';
import { getIp } from '../utils/helpers';
import { Prisma } from '@prisma/client';
import { assertWorkDateEditable } from '../utils/salaryPeriod';
import { checkCorrection, checkoutProblem, checkoutState, resolveForgottenFlag, withWorkerLock } from '../modules/punches';
import { mayApproveCorrections } from '../utils/correctionPermission';
import { requireUser } from '../middleware/authMiddleware';
import { writeAuditLog } from '../utils/audit';
import { typedTime } from '../utils/indiaTime';
import { logger } from '../utils/logger';

const router = Router();

type PendingCorrection = Prisma.ManualCorrectionGetPayload<{ include: { worker: true } }>;

/**
 * Approves a pending correction: puts its punch into attendance, or says why it does not fit.
 * Run it inside withWorkerLock with that `tx`, so that all of it is saved or none of it.
 */
async function applyCorrection(
  existing: PendingCorrection,
  req: Request,
  tx: Prisma.TransactionClient,
  checked?: Awaited<ReturnType<typeof checkCorrection>>,
) {
  const actor = (req as any).user;
  const eventTimestamp = existing.correctedTime || new Date();
  const place = checked ?? (await checkCorrection(existing.workerId, existing.eventType, eventTimestamp, tx));
  if (!place.ok) return { ok: false as const, error: place.error };

  await assertWorkDateEditable(place.workDate, tx);
  const appliedEvent = await tx.attendanceEvent.create({
    data: {
      workerId: existing.workerId,
      eventType: existing.eventType,
      method: 'manual',
      timestamp: eventTimestamp,
      occurredAt: eventTimestamp,
      receivedAt: new Date(),
      actorId: actor?.id,
      syncStatus: 'accepted',
      // hourlyRate is deprecated
      workDate: place.workDate,
      shiftStart: place.shiftStart,
      shiftEnd: place.shiftEnd,
    },
  });
  const correction = await tx.manualCorrection.update({
    where: { id: existing.id },
    data: {
      status: 'approved',
      approverId: actor?.id,
      decidedAt: new Date(),
      afterSnapshot: JSON.stringify({ correctedTime: eventTimestamp.toISOString(), eventType: existing.eventType }),
      appliedEventId: appliedEvent.id,
    },
    include: { worker: true },
  });

  if (existing.eventType === 'checked-out') await resolveForgottenFlag(existing.workerId, eventTimestamp, tx);

  await tx.auditLog.create({
    data: {
      actor: actor?.username || 'Unknown',
      action: 'Correction Approved',
      target: `${existing.worker.name} (${existing.worker.employeeCode})`,
      details: `Approved ${existing.eventType} manual correction (requested by ${existing.requestedBy}). Attendance recorded.`,
      ipAddress: getIp(req),
    },
  });

  return { ok: true as const, correction, at: eventTimestamp };
}

/** The answer names the worker. The rest of their record, with pay and face data, stays here. */
const shown = <T extends { worker: PendingCorrection['worker'] }>({ worker, ...rest }: T) => ({ ...rest, worker: { name: worker.name, employeeCode: worker.employeeCode, department: worker.department } });

/** Tells the live screens, once the correction is saved for good. */
function announce(correction: PendingCorrection, at: Date) {
  try {
    const { emitToCompany } = require('../socket');
    emitToCompany('worker_scanned', {
      id: correction.worker.employeeCode,
      name: correction.worker.name,
      department: correction.worker.department,
      role: correction.worker.role,
      status: correction.eventType,
      lastEvent: at.toISOString(),
      method: 'manual',
    });
  } catch (_) {}
}

// GET /api/corrections - get all corrections
router.get('/', async (_req: Request, res: Response) => {
  try {
    const corrections = await prisma.manualCorrection.findMany({
      orderBy: { createdAt: 'desc' },
      include: { worker: { select: { name: true, employeeCode: true } } },
    });
    res.json(corrections);
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch corrections' });
  }
});

// GET /api/corrections/count - how many wait for approval, for the menu's badge
router.get('/count', async (_req: Request, res: Response) => {
  try {
    res.json({ pending: await prisma.manualCorrection.count({ where: { status: 'pending' } }) });
  } catch (err) {
    res.status(500).json({ error: 'Failed to count corrections' });
  }
});

// POST /api/corrections - submit a correction request
router.post('/', requireUser, async (req: Request, res: Response) => {
  const { employeeCode, reason, eventType, originalTime, correctedTime, closesEventId, applyNow } = req.body;
  const actor = (req as any).user;
  if (!employeeCode || !reason || !eventType) {
    return res.status(400).json({ error: 'Missing required fields' });
  }
  const correctedAt = typedTime(correctedTime);
  const originalAt = originalTime ? typedTime(originalTime) : null;
  if (!correctedAt || (originalTime && !originalAt)) {
    return res.status(400).json({ error: 'Enter a real date and time. Check the year too.' });
  }
  if (actor?.role === 'terminal') return res.status(403).json({ error: 'Terminals cannot submit corrections' });
  try {
    const worker = await prisma.worker.findUnique({ where: workerCode(employeeCode) });
    if (!worker) return res.status(404).json({ error: 'Worker not found' });

    const create = (db: Prisma.TransactionClient = prisma) => db.manualCorrection.create({
      data: {
        workerId: worker.id,
        requestedBy: actor.username,
        requesterId: actor.id,
        reason,
        eventType,
        originalTime: originalAt,
        correctedTime: correctedAt,
        status: 'pending',
        requestedAt: new Date(),
        originalSnapshot: JSON.stringify({ originalTime: originalTime || null, eventType }),
      },
      include: { worker: true },
    });

    const logRequest = (db?: Prisma.TransactionClient) => writeAuditLog({
      actor: actor.username,
      action: 'Correction Requested',
      target: `${worker.name} (${worker.employeeCode})`,
      details: `Requested ${eventType} correction: ${reason}`,
      ipAddress: getIp(req),
    }, db);

    if (!closesEventId) {
      const correction = await create();
      await logRequest();
      return res.status(201).json(shown(correction));
    }

    // From the review card: nothing is written unless the check-out fits that check-in
    if (applyNow && !(await mayApproveCorrections(actor.role))) {
      return res.status(403).json({ error: 'You cannot approve corrections; send it for approval instead.' });
    }
    const checkIn = await prisma.attendanceEvent.findUnique({ where: { id: String(closesEventId) } });
    if (eventType !== 'checked-out' || checkIn?.workerId !== worker.id || checkIn.eventType !== 'checked-in') {
      return res.status(400).json({ error: 'That check-in was not found' });
    }
    const at = correctedAt;

    // The lock stops two saves of the same card both going through
    const result = await withWorkerLock(worker.id, async (tx) => {
      const state = await checkoutState(checkIn, tx);
      if (!state.missing) return { status: 409, body: { error: 'This check-out has already been added' } };
      if (state.pending) return { status: 409, body: { error: 'A check-out is already waiting for approval' } };
      const problem = checkoutProblem(checkIn.timestamp, state.deadline, at, new Date());
      if (problem) return { status: 400, body: { error: problem } };
      const place = await checkCorrection(worker.id, eventType, at, tx);
      if (!place.ok) return { status: 400, body: { error: place.error } };

      if (applyNow) await assertWorkDateEditable(place.workDate, tx);
      const correction = await create(tx);
      await logRequest(tx);
      if (!applyNow) return { status: 201, body: shown(correction) };
      const applied = await applyCorrection(correction, req, tx, place);
      return applied.ok ? { status: 201, body: shown(applied.correction), applied } : { status: 400, body: { error: applied.error } };
    });
    if ('applied' in result && result.applied) announce(result.applied.correction, result.applied.at);
    res.status(result.status).json(result.body);
  } catch (err) {
    if (err instanceof Error && 'code' in err && err.code === 'PAYROLL_FINALIZED') {
      return res.status(409).json({ code: err.code, error: err.message });
    }
    logger.error('correction not submitted', { message: (err as Error)?.message });
    res.status(500).json({ error: 'Failed to submit correction' });
  }
});

// PATCH /api/corrections/:id/approve — ADMIN ONLY
router.patch('/:id/approve', async (req: Request, res: Response) => {
  try {
    const userRole = (req as any).user?.role;
    const username = (req as any).user?.username || 'Unknown';

    // Enforce: Only admins or authorized supervisors can approve corrections
    if (!(await mayApproveCorrections(userRole))) {
      return res.status(403).json({ error: 'Only administrators are authorized to approve corrections.' });
    }

    const existing = await prisma.manualCorrection.findUnique({ 
      where: { id: String(req.params.id) },
      include: { worker: true }
    });
    if (!existing) return res.status(404).json({ error: 'Correction not found' });
    if (existing.status !== 'pending') {
      return res.status(400).json({ error: `Correction is already ${existing.status}` });
    }

    const applied = await withWorkerLock(existing.workerId, async (tx) => {
      // Approved or rejected by someone else since it was read above
      const now = await tx.manualCorrection.findUnique({ where: { id: existing.id }, select: { status: true } });
      if (now?.status !== 'pending') return { ok: false as const, error: `Correction is already ${now?.status ?? 'removed'}` };
      return applyCorrection(existing, req, tx);
    });
    if (!applied.ok) return res.status(400).json({ error: applied.error });
    announce(applied.correction, applied.at);

    res.json(shown(applied.correction));
  } catch (err) {
    if (err instanceof Error && 'code' in err && err.code === 'PAYROLL_FINALIZED') {
      return res.status(409).json({ code: err.code, error: err.message });
    }
    console.error(err);
    res.status(500).json({ error: 'Failed to approve correction' });
  }
});

// PATCH /api/corrections/:id/reject — ADMIN ONLY
router.patch('/:id/reject', async (req: Request, res: Response) => {
  try {
    const userRole = (req as any).user?.role;
    const username = (req as any).user?.username || 'Unknown';

    // Enforce: Only admins or authorized supervisors can reject corrections
    if (!(await mayApproveCorrections(userRole))) {
      return res.status(403).json({ error: 'Only administrators are authorized to reject corrections.' });
    }

    // BUG-19: check existence; BUG-20: guard non-pending
    const existing = await prisma.manualCorrection.findUnique({ 
      where: { id: String(req.params.id) },
      include: { worker: true }
    });
    if (!existing) return res.status(404).json({ error: 'Correction not found' });
    if (existing.status !== 'pending') {
      return res.status(400).json({ error: `Correction is already ${existing.status}` });
    }

    const correction = await withWorkerLock(existing.workerId, async tx => {
      const decision = await tx.manualCorrection.updateMany({
        where: { id: existing.id, status: 'pending' },
        data: { status: 'rejected', approverId: (req as any).user?.id, decidedAt: new Date() },
      });
      if (decision.count !== 1) return null;
      await writeAuditLog({
        actor: username, action: 'Correction Rejected',
        target: `${existing.worker.name} (${existing.worker.employeeCode})`,
        details: `Rejected manual correction: ${existing.reason} (requested by ${existing.requestedBy})`,
        ipAddress: getIp(req),
      }, tx);
      return tx.manualCorrection.findUnique({ where: { id: existing.id }, include: { worker: true } });
    });
    if (!correction) return res.status(409).json({ error: 'This correction is no longer pending' });
    res.json(shown(correction));
  } catch (err) {
    res.status(500).json({ error: 'Failed to reject correction' });
  }
});

export default router;
