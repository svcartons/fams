import { Router, Request, Response } from 'express';
import prisma, { workerCode } from '../db';
import { getIp } from '../utils/helpers';
import { authenticateToken } from '../middleware/authMiddleware';
import { CONSENT_NEEDED, SHOWN, describe, mayScanFace, readCheck, saveCheck } from '../modules/workerChecks';
import { sendWebhookNotification } from '../utils/notifications';
import { calendarDate, currentStatus, deleteWorkerPhotos, getTodayWorkDate, statusEventsWhere } from '../modules/punches';
import { maySeeSalaries, maySeeWorkers, shownWorker, staffMay } from '../utils/staffPermission';
import { encryptPhoto } from '../utils/facePhotos';
import { assertWorkDateEditable } from '../utils/salaryPeriod';
import { readSalaryPeriod } from '../utils/frozenSalary';
import {
  normalizeIncomingFacePayload,
  parseFaceDescriptors,
  serializeFaceDescriptors,
} from '../utils/faceDescriptor';

const router = Router();

/**
 * Admins always; others only while Settings says supervisors may enroll workers.
 * The setting must say so: with no answer saved, only an admin may change a worker.
 */
async function canManageWorkers(req: Request, res: Response, refusal: string): Promise<boolean> {
  if (!(await staffMay((req as any).user?.role, 'perm_supervisor_enroll_workers'))) {
    res.status(403).json({ error: refusal });
    return false;
  }
  return true;
}

/** The same answer for the list, one worker and their month. */
async function canSeeWorkers(req: Request, res: Response): Promise<boolean> {
  if (await maySeeWorkers((req as any).user?.role)) return true;
  res.status(403).json({ error: 'Worker directory access restricted by administrator' });
  return false;
}

// GET /api/workers/faces - get all registered face descriptors
router.get('/faces', authenticateToken, async (req: Request, res: Response) => {
  const authUser = (req as any).user;
  if (!['admin', 'terminal'].includes(authUser?.role)) {
    return res.status(403).json({ error: 'Face sync is only available to registered terminals' });
  }

  try {
    const workers = await prisma.worker.findMany({
      where: { 
        faceDescriptor: { not: null },
        isActive: true // Only active workers for kiosk
      },
      select: { employeeCode: true, name: true, faceDescriptor: true }
    });
    
    const faces = workers.map((w) => {
      const descriptors = parseFaceDescriptors(w.faceDescriptor);
      if (descriptors.length === 0) return null;
      return {
        workerId: w.employeeCode, 
        employeeCode: w.employeeCode,
        name: w.name,
        descriptor: descriptors[0],
        descriptors,
      };
    }).filter(Boolean);

    res.json(faces);
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch face data' });
  }
});

// GET /api/workers - list all workers with filtering
router.get('/', authenticateToken, async (req: Request, res: Response) => {
  const { search, department } = req.query;
  try {
    if (!(await canSeeWorkers(req, res))) return;
    const pay = await maySeeSalaries((req as any).user?.role);

    const workers = await prisma.worker.findMany({
      where: {
        AND: [
          { isActive: true }, // Only show active workers in directory
          department ? { department: String(department) } : {},
          search ? {
            OR: [
              { name: { contains: String(search) } },
              { employeeCode: { contains: String(search) } },
              { email: { contains: String(search) } },
              { role: { contains: String(search) } },
            ]
          } : {}
        ]
      },
      include: { shift: true, user: { select: { username: true, role: true } }, check: { select: SHOWN } },
      orderBy: { employeeCode: 'asc' },
    });
    res.json(workers.map((w) => shownWorker(w, pay)));
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch workers' });
  }
});

// GET /api/workers/:id/summary?month=YYYY-MM
router.get('/:id/summary', authenticateToken, async (req: Request, res: Response) => {
  try {
    if (!(await canSeeWorkers(req, res))) return;
    const pay = await maySeeSalaries((req as any).user?.role);
    const employeeCode = req.params.id as string;
    const monthStr = req.query.month as string;
    const [y, m] = monthStr
      ? monthStr.split('-').map(Number)
      : (await getTodayWorkDate()).split('-').map(Number);

    const worker = await prisma.worker.findUnique({ where: workerCode(employeeCode), include: { shift: true } });
    if (!worker) return res.status(404).json({ error: 'Worker not found' });

    const daysInMonth = new Date(y, m, 0).getDate();
    const from = `${y}-${String(m).padStart(2, '0')}-01`;
    const to = `${y}-${String(m).padStart(2, '0')}-${String(daysInMonth).padStart(2, '0')}`;
    const todayWorkDate = await getTodayWorkDate();

    const { report, finalized, warning } = await readSalaryPeriod({ from, to, label: `${y}-${String(m).padStart(2, '0')}` });
    const row = report.records.find((r) => r.employeeCode === employeeCode);

    const events = await prisma.attendanceEvent.findMany({
      where: { workerId: worker.id, ...statusEventsWhere(todayWorkDate) },
      orderBy: { timestamp: 'asc' },
    });
    const liveStatus = currentStatus(events, new Date(), todayWorkDate, worker.shift);

    res.json({
      employeeCode: worker.employeeCode,
      name: worker.name,
      month: `${y}-${String(m).padStart(2, '0')}`,
      daysPresent: row?.daysPresent ?? 0,
      daysIncomplete: row?.incompleteDays ?? 0,
      daysAbsent: Math.max(0, daysInMonth - (row?.daysPresent ?? 0) - (row?.incompleteDays ?? 0)),
      ...(pay && { monthlySalary: row?.salary ?? 0 }),
      finalized: !!finalized,
      warning,
      totalRegularHours: row?.totalRegularHours ?? 0,
      totalOvertimeHours: row?.overtimeHours ?? 0,
      liveStatus,
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to fetch worker summary' });
  }
});

// GET /api/workers/:id - get single worker with latest status
router.get('/:id', authenticateToken, async (req: Request, res: Response) => {
  try {
    if (!(await canSeeWorkers(req, res))) return;
    const worker = await prisma.worker.findUnique({
      where: workerCode(req.params.id as string),
      include: {
        shift: true,
        attendanceEvents: {
          orderBy: { timestamp: 'desc' },
          take: 1,
        },
      },
    });
    if (!worker) return res.status(404).json({ error: 'Worker not found' });
    res.json(shownWorker(worker, await maySeeSalaries((req as any).user?.role)));
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch worker' });
  }
});

// POST /api/workers - create new worker
router.post('/', authenticateToken, async (req: Request, res: Response) => {
  if (!(await canManageWorkers(req, res, 'Worker enrollment restricted to administrators.'))) return;

  // Accept either employeeCode or workerId for maximum compatibility
  let employeeCode = req.body.employeeCode || req.body.workerId;
  const { name, email, phone, department, role, shiftId, dailyWage, overtimeRate, faceDescriptor } = req.body;
  
  // Detailed validation
  if (!employeeCode || !name || !department) {
    return res.status(400).json({ error: 'Missing required fields' });
  }
  // A new worker has no consent on record yet; the face is saved afterwards, on its own
  if (faceDescriptor) return res.status(409).json(CONSENT_NEEDED);

  try {
    const worker = await prisma.worker.create({
      data: {
        employeeCode,
        name,
        email,
        phone,
        department,
        role: role || 'worker',
        shiftId: (shiftId && shiftId.trim() !== '') ? shiftId : null,
        dailyWage: Number(dailyWage) || 0,
        overtimeRate: Number(overtimeRate) || 0,
      },
    });

    const actor = (req as any).user?.username || 'Supervisor';
    await prisma.auditLog.create({
      data: {
        actor,
        action: 'Worker Added',
        target: `${name} (${employeeCode})`,
        details: `New worker registered in ${department} as ${role}`,
        ipAddress: getIp(req),
      },
    });

    res.status(201).json(shownWorker(worker, await maySeeSalaries((req as any).user?.role)));
  } catch (err: any) {
    if (err.code === 'P2002') {
      return res.status(409).json({ error: 'Employee Code already exists' });
    }
    res.status(500).json({ error: 'Failed to create worker' });
  }
});

// PUT /api/workers/:id - update worker info
router.put('/:id', authenticateToken, async (req: Request, res: Response) => {
  const { name, email, phone, department, role, hourlyRate, shiftId, dailyWage, overtimeRate } = req.body;
  if (!(await canManageWorkers(req, res, 'Worker changes restricted to administrators.'))) return;
  try {
    const existing = await prisma.worker.findUnique({
      where: workerCode(req.params.id as string)
    });

    if (!existing) return res.status(404).json({ error: 'Worker not found' });

    // Pay is the owner's call: the edit form resends wages, so only a changed value counts
    const changes = (sent: unknown, saved: unknown) =>
      sent !== undefined && sent !== null && sent !== '' && Number(sent) !== Number(saved ?? 0);
    const ex = existing as any;
    if ((req as any).user?.role !== 'admin' &&
        (changes(dailyWage, ex.dailyWage) || changes(overtimeRate, ex.overtimeRate) || changes(hourlyRate, ex.hourlyRate))) {
      return res.status(403).json({ error: 'Only administrators can change wages.' });
    }

    // Wage changes affect current work date pay — block if that day is in a finalized period
    if (dailyWage !== undefined || overtimeRate !== undefined) {
      try {
        await assertWorkDateEditable(await getTodayWorkDate());
      } catch (err: any) {
        if (err?.status === 409 || err?.code === 'PAYROLL_FINALIZED') {
          return res.status(409).json({ error: err.message, code: 'PAYROLL_FINALIZED' });
        }
        throw err;
      }
    }

    const worker = await prisma.worker.update({
      where: workerCode(req.params.id as string),
      data: { 
        name: name !== undefined ? name : undefined,
        email: email !== undefined ? email : undefined,
        phone: phone !== undefined ? phone : undefined,
        department: department !== undefined ? department : undefined,
        role: role !== undefined ? role : undefined,
        dailyWage: dailyWage !== undefined ? Number(dailyWage) : undefined,
        overtimeRate: overtimeRate !== undefined ? Number(overtimeRate) : undefined,
        shiftId: shiftId !== undefined ? (shiftId.trim() !== '' ? shiftId : null) : undefined
      },
    });

    // Audit Log
    // The form sends an empty box as '', which matches nothing saved (null)
    const differs = (sent: unknown, saved: unknown) => sent !== undefined && (sent || null) !== (saved || null);
    let details = [];
    if (name && name !== existing.name) details.push(`name to ${name}`);
    if (differs(email, existing.email)) details.push(`email to ${email}`);
    if (differs(phone, existing.phone)) details.push(`phone to ${phone}`);
    if (department && department !== existing.department) details.push(`department to ${department}`);
    if (role && role !== existing.role) details.push(`role to ${role}`);
    if (dailyWage !== undefined && Number(dailyWage) !== existing.dailyWage) details.push(`daily wage to ₹${dailyWage}`);
    if (overtimeRate !== undefined && Number(overtimeRate) !== existing.overtimeRate) details.push(`overtime rate to ₹${overtimeRate}/hr`);
    if (differs(shiftId, existing.shiftId)) details.push(`shift assignment changed`);

    if (details.length > 0) {
      await prisma.auditLog.create({
        data: {
          actor: (req as any).user?.username || 'Supervisor',
          action: 'Worker Updated',
          target: `${worker.name} (${worker.employeeCode})`,
          details: `Updated ${details.join(', ')}`,
          ipAddress: getIp(req),
        },
      });
    }

    res.json(shownWorker(worker, await maySeeSalaries((req as any).user?.role)));
  } catch (err) {
    console.error('Update error:', err);
    res.status(500).json({ error: 'Failed to update worker' });
  }
});

// DELETE /api/workers/:id
router.delete('/:id', authenticateToken, async (req: Request, res: Response) => {
  const id = req.params.id as string;
  try {
    if (!(await staffMay((req as any).user?.role, 'perm_supervisor_worker_delete'))) {
      return res.status(403).json({ error: 'Not authorized to delete workers' });
    }

    const worker = await prisma.worker.findUnique({ where: workerCode(String(id)) });
    if (!worker) return res.status(404).json({ error: 'Worker not found' });

    // BUG FIX: Use Soft Delete to preserve historical records for reports
    // Biometric signatures are scrubbed immediately to ensure legal GDPR/BIPA compliance
    await prisma.worker.update({ 
      where: workerCode(String(id)),
      data: { 
        isActive: false,
        // Removing them twice keeps the first date
        leftOn: worker.leftOn ?? calendarDate(new Date()),
        faceDescriptor: null,
        avatarPhoto: null
      }
    });
    await deleteWorkerPhotos(worker.id);
    // Leave that has not begun is not paid to someone who has left
    await prisma.leaveDay.deleteMany({ where: { workerId: worker.id, date: { gt: calendarDate(new Date()) } } });
    
    await prisma.auditLog.create({
      data: {
        actor: (req as any).user?.username || 'Supervisor',
        action: 'Worker Deleted',
        target: `${worker.name} (${worker.employeeCode})`,
        details: 'Worker deactivated (soft deleted) to preserve history',
        ipAddress: getIp(req),
      },
    });

    res.json({ message: 'Worker deleted successfully' });
  } catch (err) {
    console.error('Delete error:', err);
    res.status(500).json({ error: 'Failed to delete worker' });
  }
});

// PUT /api/workers/:id/check - consent to face scanning, 18 or older, ID card seen
router.put('/:id/check', authenticateToken, async (req: Request, res: Response) => {
  if (!(await canManageWorkers(req, res, 'Worker changes restricted to administrators.'))) return;
  const input = readCheck(req.body, calendarDate(new Date()));
  if (!input.ok) return res.status(400).json({ error: input.error });
  try {
    const worker = await prisma.worker.findUnique({ where: workerCode(String(req.params.id)) });
    if (!worker || !worker.isActive) return res.status(404).json({ error: 'Worker not found' });
    const by = (req as any).user?.username || 'Supervisor';
    const check = await saveCheck(worker.id, input.value, by);
    await prisma.auditLog.create({
      data: { actor: by, action: 'Worker Checks Recorded', target: `${worker.name} (${worker.employeeCode})`, details: describe(input.value), ipAddress: getIp(req) },
    });
    res.json(check);
  } catch (err) {
    console.error('Worker check error:', err);
    res.status(500).json({ error: 'Failed to save the checks' });
  }
});

// PATCH /api/workers/:id/face - update worker face descriptor(s) and photo
router.patch('/:id/face', authenticateToken, async (req: Request, res: Response) => {
  const { faceDescriptor, avatarPhoto } = req.body;
  if (!(await canManageWorkers(req, res, 'Worker changes restricted to administrators.'))) return;
  try {
    let descriptors: number[][];
    try {
      descriptors = normalizeIncomingFacePayload(faceDescriptor);
    } catch {
      return res.status(400).json({ error: 'Missing or invalid faceDescriptor' });
    }

    const existing = await prisma.worker.findUnique({
      where: workerCode(req.params.id as string)
    });
    if (!existing) return res.status(404).json({ error: 'Worker not found' });
    if (!(await mayScanFace(existing.id))) return res.status(409).json(CONSENT_NEEDED);

    await prisma.worker.update({
      where: workerCode(String(req.params.id)),
      data: {
        faceDescriptor: serializeFaceDescriptors(descriptors),
        avatarPhoto: avatarPhoto ? encryptPhoto(avatarPhoto) : null
      },
    });

    await prisma.auditLog.create({
      data: {
        actor: (req as any).user?.username || 'Supervisor',
        action: 'Face Registered',
        target: `${existing.name} (${existing.employeeCode})`,
        details: `Facial recognition updated (${descriptors.length} sample${descriptors.length === 1 ? '' : 's'})`,
        ipAddress: getIp(req),
      },
    });

    const by = (req as any).user?.username || 'Supervisor';
    sendWebhookNotification('notif_enrollment', `👤 **Face Registered**\n• Name: \`${existing.name}\`\n• Code: \`${existing.employeeCode}\`\n• By: \`${by}\``).catch(() => {});

    res.json({ message: 'Face descriptor and photo updated successfully', samples: descriptors.length });
  } catch (err) {
    console.error('Face update error:', err);
    res.status(500).json({ error: 'Failed to update face descriptor' });
  }
});

export default router;
