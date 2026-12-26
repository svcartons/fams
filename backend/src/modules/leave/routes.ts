/** HTTP for /api/leave. Holidays and the yearly days are for admins; supervisors may record leave if allowed. */
import { Router, Request, Response, NextFunction } from 'express';
import prisma from '../../db';
import { requireAdmin } from '../../middleware/authMiddleware';
import { getIp } from '../../utils/helpers';
import { isRealDate, readHolidays } from '../../utils/holidays';
import { buildPayrollSettings } from '../../utils/payrollRules';
import { finalizedPeriods } from '../../utils/salaryPeriod';
import { getSettingsMap } from '../../utils/settingsCache';
import { calendarDate } from '../punches';
import { addDays, daysUsed, MAX_ALLOWANCE, readLeave } from './rules';
import { addHolidays, ALLOWANCE, recordLeave, Refused, removeHoliday, removeLeave, saveAllowance, saveHoliday } from './service';

const router = Router();
const today = () => calendarDate(new Date());
const actorOf = (req: Request) => ({ name: (req as any).user?.username || 'Unknown', ipAddress: getIp(req) });

const handle = (failure: string, fn: (req: Request, res: Response) => Promise<unknown>) => async (req: Request, res: Response) => {
  try {
    await fn(req, res);
  } catch (err: any) {
    if (err instanceof Refused) return res.status(err.status).json({ error: err.message, ...(err.code && { code: err.code }) });
    if (err?.code === 'P2002') return res.status(409).json({ error: 'Leave is already recorded for one of these days. Reload the page.' });
    console.error('[Leave]', err);
    res.status(500).json({ error: failure });
  }
};

router.use(async (req: Request, res: Response, next: NextFunction) => {
  try {
    const role = (req as any).user?.role;
    if (role === 'admin' || (await getSettingsMap(true)).perm_supervisor_leave === 'true') return next();
    res.status(403).json({ error: 'You do not have permission to record leave.' });
  } catch (err) {
    next(err);
  }
});

// GET /api/leave?year=2027 - the year's holidays and leave, and what each worker has left
router.get('/', handle('Could not load leave', async (req, res) => {
  const now = today();
  const year = /^\d{4}$/.test(String(req.query.year)) ? String(req.query.year) : now.slice(0, 4);
  const [settings, workers, days, closed] = await Promise.all([
    getSettingsMap(),
    prisma.worker.findMany({ where: { isActive: true }, select: { employeeCode: true, name: true, department: true }, orderBy: { name: 'asc' } }),
    prisma.leaveDay.findMany({
      where: { date: { gte: `${year}-01-01`, lte: `${year}-12-31` } },
      include: { worker: { select: { employeeCode: true, name: true } } },
      orderBy: { date: 'asc' },
    }),
    finalizedPeriods(),
  ]);
  const { paidHolidays, weeklyOffDays } = buildPayrollSettings(settings);
  const calendar = readHolidays(settings.holiday_calendar);
  if (!calendar) throw new Refused('The saved holidays cannot be read. Please report this problem.', 500);
  const allowance = Number(settings[ALLOWANCE]) || 0;
  res.json({
    today: now,
    year,
    allowance,
    weeklyOffDays,
    holidays: calendar.filter((h) => h.date.startsWith(year)),
    closed: closed.map(({ from, to }) => ({ from, to })),
    workers: workers.map((w) => {
      const used = daysUsed(days.filter((d) => d.worker.employeeCode === w.employeeCode), year, paidHolidays);
      return { ...w, used, left: Math.max(0, allowance - used) };
    }),
    leave: days.map((d) => ({ id: d.id, employeeCode: d.worker.employeeCode, name: d.worker.name, date: d.date, size: d.size, paid: d.paid, note: d.note, by: d.createdBy })),
  });
}));

// POST /api/leave - record leave; with preview: true, only say what it would do
router.post('/', handle('Could not save the leave', async (req, res) => {
  const read = readLeave(req.body, today());
  if (!read.ok) return res.status(400).json({ error: read.error });
  res.status(read.value.preview ? 200 : 201).json(await recordLeave(read.value, actorOf(req)));
}));

// POST /api/leave/remove
router.post('/remove', handle('Could not remove the leave', async (req, res) => {
  const ids = req.body?.ids;
  if (!Array.isArray(ids) || !ids.length || ids.length > 100 || ids.some((id) => typeof id !== 'string')) {
    return res.status(400).json({ error: 'Pick the leave to remove' });
  }
  res.json(await removeLeave(ids, actorOf(req)));
}));

const readName = (body: any) => {
  const name = typeof body?.name === 'string' ? body.name.trim() : '';
  return name && name.length <= 60 ? name : null;
};
const inRange = (date: unknown): date is string => isRealDate(date) && date >= addDays(today(), -366) && date <= addDays(today(), 731);
const BAD_DATE = 'Pick a date from the last year or the next two';
const BAD_NAME = 'Give the holiday a name (up to 60 characters)';
const BAD_PAID = 'Say whether the holiday is paid';

// POST /api/leave/holidays { dates, name, paid } - add several days at once; ones already there are left alone
router.post('/holidays', requireAdmin, handle('Could not add the holidays', async (req, res) => {
  const { dates, paid } = req.body ?? {};
  const name = readName(req.body);
  if (!Array.isArray(dates) || !dates.length || dates.length > 60 || !dates.every(inRange)) return res.status(400).json({ error: BAD_DATE });
  if (!name) return res.status(400).json({ error: BAD_NAME });
  if (typeof paid !== 'boolean') return res.status(400).json({ error: BAD_PAID });
  res.json({ added: await addHolidays(dates, name, paid, actorOf(req)) });
}));

// PUT /api/leave/holidays/2027-01-26 { name, paid } - add a holiday or change it
router.put('/holidays/:date', requireAdmin, handle('Could not save the holiday', async (req, res) => {
  const date = req.params.date;
  if (!inRange(date)) return res.status(400).json({ error: BAD_DATE });
  const name = readName(req.body);
  if (!name) return res.status(400).json({ error: BAD_NAME });
  if (typeof req.body?.paid !== 'boolean') return res.status(400).json({ error: BAD_PAID });
  await saveHoliday({ date, name, paid: req.body.paid }, actorOf(req));
  res.json({ ok: true });
}));

router.delete('/holidays/:date', requireAdmin, handle('Could not remove the holiday', async (req, res) => {
  if (!isRealDate(req.params.date)) return res.status(400).json({ error: 'Pick a date' });
  await removeHoliday(req.params.date, actorOf(req));
  res.json({ ok: true });
}));

// PUT /api/leave/allowance { days } - paid leave days each worker gets a year
router.put('/allowance', requireAdmin, handle('Could not save the paid leave days', async (req, res) => {
  const days = req.body?.days;
  if (typeof days !== 'number' || days < 0 || days > MAX_ALLOWANCE || !Number.isInteger(days * 2)) return res.status(400).json({ error: 'Enter days as a whole or half number, such as 12 or 7.5' });
  await saveAllowance(days, actorOf(req));
  res.json({ ok: true });
}));

export default router;
