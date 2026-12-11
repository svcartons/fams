import { Router, Request, Response } from 'express';
import prisma, { settingKey } from '../db';
import { getIp } from '../utils/helpers';
import { getTodayWorkDate } from '../modules/punches';

const router = Router();

const isAdmin = (req: Request) => (req as any).user?.role === 'admin';
const actor = (req: Request) => (req as any).user?.username || 'Admin';

/** A real calendar day, so 30 February is refused. */
const isDate = (s: string) => {
  const t = Date.parse(`${s}T00:00:00Z`);
  return /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(t) && new Date(t).toISOString().startsWith(s);
};

const asMoney = (v: unknown) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 && n <= 10_000_000 ? Math.round(n * 100) / 100 : null;
};

const view = (a: any) => {
  const repaid = a.repayments.reduce((s: number, r: { amount: number }) => s + Math.round(r.amount * 100), 0) / 100;
  return {
    id: a.id,
    employeeCode: a.worker.employeeCode,
    name: a.worker.name,
    date: a.date,
    amount: a.amount,
    monthlyDeduction: a.monthlyDeduction,
    takeFrom: a.takeFrom,
    note: a.note,
    repaid,
    owed: Math.round((a.amount - repaid) * 100) / 100,
  };
};

router.get('/', async (req: Request, res: Response) => {
  try {
    if (!isAdmin(req)) {
      const setting = await prisma.systemSetting.findUnique({ where: settingKey('perm_supervisor_salary_view') });
      if (setting?.value === 'false') return res.status(403).json({ error: 'Not authorized to view salary data' });
    }
    const rows = await prisma.advance.findMany({
      include: { worker: true, repayments: true },
      orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
    });
    res.json(rows.map(view));
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to load advances' });
  }
});

router.post('/', async (req: Request, res: Response) => {
  try {
    if (!isAdmin(req)) return res.status(403).json({ error: 'Only administrators can add advances' });
    const { employeeCode, amount, monthlyDeduction, takeFrom = 'salary', date, note } = req.body || {};

    const total = asMoney(amount);
    if (!total) return res.status(400).json({ error: 'Enter an amount above zero' });
    const noInstalment = monthlyDeduction === undefined || monthlyDeduction === null || monthlyDeduction === '';
    const instalment = noInstalment ? null : asMoney(monthlyDeduction);
    if (!noInstalment && !instalment) {
      return res.status(400).json({ error: 'Amount per month must be above zero, or left blank' });
    }
    if (takeFrom !== 'salary' && takeFrom !== 'ot') {
      return res.status(400).json({ error: 'Choose normal salary or overtime pay' });
    }
    const day = date ? String(date) : await getTodayWorkDate();
    if (!isDate(day)) return res.status(400).json({ error: 'Enter a valid date' });

    const worker = await prisma.worker.findFirst({ where: { employeeCode: String(employeeCode || '') } });
    if (!worker) return res.status(404).json({ error: 'Worker not found' });

    const row = await prisma.advance.create({
      data: {
        workerId: worker.id,
        date: day,
        amount: total,
        monthlyDeduction: instalment,
        takeFrom,
        note: note ? String(note).trim().slice(0, 200) : null,
        createdBy: actor(req),
      },
      include: { worker: true, repayments: true },
    });
    await prisma.auditLog.create({
      data: {
        actor: actor(req),
        action: 'Advance Added',
        target: `${worker.name} (${worker.employeeCode})`,
        details: `${total} on ${day}, ${instalment ? `${instalment} a month` : 'all at once'}, from ${takeFrom === 'ot' ? 'overtime pay' : 'normal salary'}`,
        ipAddress: getIp(req),
      },
    });
    res.status(201).json(view(row));
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to add the advance' });
  }
});

router.delete('/:id', async (req: Request, res: Response) => {
  try {
    if (!isAdmin(req)) return res.status(403).json({ error: 'Only administrators can remove advances' });
    const row = await prisma.advance.findUnique({
      where: { id: String(req.params.id) },
      include: { worker: true, repayments: true },
    });
    if (!row) return res.status(404).json({ error: 'Advance not found' });
    if (row.repayments.length) {
      return res.status(409).json({
        error: 'Part of this advance is already taken back. Unfinalize those months first.',
      });
    }
    await prisma.advance.delete({ where: { id: row.id } });
    await prisma.auditLog.create({
      data: {
        actor: actor(req),
        action: 'Advance Removed',
        target: `${row.worker.name} (${row.worker.employeeCode})`,
        details: `${row.amount} given on ${row.date}`,
        ipAddress: getIp(req),
      },
    });
    res.json({ message: 'Advance removed' });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to remove the advance' });
  }
});

export default router;
