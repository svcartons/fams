import { Router, Request, Response } from 'express';
import prisma, { settingKey } from '../db';
import { getIp } from '../utils/helpers';
import { getTodayWorkDate, validSnapshot } from '../modules/punches';
import { totalCut } from '../utils/advances';
import { decryptBiometric, encryptBiometric } from '../utils/biometricCrypto';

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

const repaidOf = (a: { repayments: { amount: number }[] }) => a.repayments.reduce((s, r) => s + Math.round(r.amount * 100), 0) / 100;
const owedOf = (a: { amount: number; repayments: { amount: number }[] }) => Math.round((a.amount - repaidOf(a)) * 100) / 100;

/** The latest answer, without its photo: a list of photos would be megabytes. */
const latestAnswer = {
  orderBy: { answeredAt: 'desc' as const },
  take: 1,
  select: { id: true, agreed: true, answeredAt: true },
};
const LANGUAGES = ['en', 'kn', 'hi', 'ta'];

const view = (a: any) => {
  const answer = a.agreements?.[0];
  return {
    id: a.id,
    employeeCode: a.worker.employeeCode,
    name: a.worker.name,
    date: a.date,
    amount: a.amount,
    monthlyDeduction: a.monthlyDeduction,
    takeFrom: a.takeFrom,
    note: a.note,
    repaid: repaidOf(a),
    owed: owedOf(a),
    answer: answer ? { agreed: answer.agreed, at: answer.answeredAt } : null,
  };
};

router.get('/', async (req: Request, res: Response) => {
  try {
    if (!isAdmin(req)) {
      const setting = await prisma.systemSetting.findUnique({ where: settingKey('perm_supervisor_salary_view') });
      if (setting?.value === 'false') return res.status(403).json({ error: 'Not authorized to view salary data' });
    }
    const rows = await prisma.advance.findMany({
      include: { worker: true, repayments: true, agreements: latestAnswer },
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

// POST /api/advances/:id/answer - what the worker said when shown the advance. Pay never reads it.
router.post('/:id/answer', async (req: Request, res: Response) => {
  try {
    if (!isAdmin(req)) return res.status(403).json({ error: 'Only administrators can ask a worker to agree' });
    const { agreed, totalOwed, cut, language, confidence, liveCheck, snapshot } = req.body || {};
    const image = validSnapshot(snapshot);
    if (typeof agreed !== 'boolean' || !LANGUAGES.includes(language)) return res.status(400).json({ error: 'The answer is not complete' });
    if (!image) return res.status(400).json({ error: 'The photo is missing. Please try again.' });

    const row = await prisma.advance.findUnique({
      where: { id: String(req.params.id) },
      include: { worker: { include: { advances: { include: { repayments: true } } } }, repayments: true, agreements: { where: { agreed: true }, select: { id: true } } },
    });
    if (!row) return res.status(404).json({ error: 'Advance not found' });
    if (row.agreements.length) return res.status(409).json({ error: 'The worker has already agreed to this advance' });
    if (owedOf(row) <= 0) return res.status(409).json({ error: 'This advance is already paid back' });
    // The record must hold what the worker was looking at
    const owed = row.worker.advances.reduce((s, a) => s + Math.round(owedOf(a) * 100), 0) / 100;
    const allCut = totalCut(row.worker.advances.map((a) => ({ monthlyDeduction: a.monthlyDeduction, owed: owedOf(a) })));
    // A page opened before this line existed sends no cut: then none was shown, and none is recorded
    const otherCut = cut !== undefined && (cut?.monthly !== allCut?.monthly || cut?.once !== allCut?.once);
    if (Number(totalOwed) !== owed || otherCut) return res.status(409).json({ error: 'The amounts have changed. Close this and ask again.' });

    const saved = await prisma.advanceAgreement.create({
      data: {
        advanceId: row.id,
        agreed,
        amount: row.amount,
        monthlyDeduction: row.monthlyDeduction,
        takeFrom: row.takeFrom,
        totalOwed: owed,
        cutMonthly: cut ? allCut?.monthly : null,
        cutOnce: cut ? allCut?.once : null,
        language,
        confidence: Number.isFinite(confidence) ? Math.min(100, Math.max(0, confidence)) : null,
        liveCheck: liveCheck === true,
        image: encryptBiometric(image),
        askedBy: actor(req),
      },
    });
    await prisma.auditLog.create({
      data: {
        actor: actor(req),
        action: agreed ? 'Advance Agreed' : 'Advance Refused',
        target: `${row.worker.name} (${row.worker.employeeCode})`,
        details: `${row.amount} given on ${row.date}, ${row.monthlyDeduction ? `${row.monthlyDeduction} a month` : 'all at once'}, from ${row.takeFrom === 'ot' ? 'overtime pay' : 'normal salary'}, ${owed} owed in all${cut && allCut ? `, all advances together ${allCut.monthly} a month and ${allCut.once} at once` : ''}. Shown in ${language}`,
        ipAddress: getIp(req),
      },
    });
    res.status(201).json({ agreed: saved.agreed, at: saved.answeredAt });
  } catch (err) {
    if ((err as { code?: string })?.code === 'P2002') return res.status(409).json({ error: 'The worker has already agreed to this advance' });
    console.error(err);
    res.status(500).json({ error: 'Failed to save the answer' });
  }
});

// GET /api/advances/:id/answer - the full record of the latest answer, with its photo
router.get('/:id/answer', async (req: Request, res: Response) => {
  try {
    if (!isAdmin(req)) return res.status(403).json({ error: 'Only administrators can see this' });
    const row = await prisma.advanceAgreement.findFirst({ where: { advanceId: String(req.params.id) }, orderBy: { answeredAt: 'desc' } });
    if (!row) return res.status(404).json({ error: 'No answer yet' });
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      agreed: row.agreed, at: row.answeredAt, amount: row.amount, monthlyDeduction: row.monthlyDeduction, takeFrom: row.takeFrom,
      totalOwed: row.totalOwed, cut: row.cutMonthly === null ? null : { monthly: row.cutMonthly, once: row.cutOnce ?? 0 }, language: row.language, liveCheck: row.liveCheck, askedBy: row.askedBy,
      image: row.image ? decryptBiometric(row.image) : null,
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to load the answer' });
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
