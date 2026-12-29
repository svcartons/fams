/** POST /api/pay-items and DELETE /api/pay-items/:id. They are read as part of the salary report. */
import { NextFunction, Request, Response, Router } from 'express';
import { getIp } from '../../utils/helpers';
import { logger } from '../../utils/logger';
import { getSettingsMap } from '../../utils/settingsCache';
import { calendarDate } from '../punches';
import { readPayItem } from './rules';
import { addPayItem, Refused, removePayItem } from './service';

const router = Router();

// Admins, and supervisors the admin has given it to. Someone who may not see salaries may not change them.
router.use(async (req: Request, res: Response, next: NextFunction) => {
  try {
    const role = (req as any).user?.role;
    if (role === 'admin') return next();
    const settings = role === 'supervisor' ? await getSettingsMap(true) : null;
    if (settings?.perm_supervisor_pay_items === 'true' && settings.perm_supervisor_salary_view !== 'false') return next();
    res.status(403).json({ error: 'You do not have permission to add bonuses or deductions.' });
  } catch (err) {
    next(err);
  }
});

const handle = (fn: (req: Request, res: Response) => Promise<unknown>) => async (req: Request, res: Response) => {
  try {
    await fn(req, res);
  } catch (err: any) {
    if (err instanceof Refused) return res.status(err.status).json({ error: err.message, ...(err.code && { code: err.code }) });
    if (String(err?.message).includes('PAYROLL_FINALIZED')) return res.status(409).json({ error: 'The pay for this month is closed. Reopen it on the Salary page first.', code: 'PAYROLL_FINALIZED' });
    if (err?.code === 'P2002') return res.status(409).json({ error: 'Reload the page and try again' });
    logger.error('pay item failed', { message: err?.message });
    res.status(500).json({ error: 'Could not save. Nothing was changed.' });
  }
};
const actorOf = (req: Request) => ({ name: (req as any).user?.username || 'Unknown', ipAddress: getIp(req) });

router.post('/', handle(async (req, res) => {
  const read = readPayItem(req.body, calendarDate(new Date()).slice(0, 7));
  if (!read.ok) return res.status(400).json({ error: read.error });
  await addPayItem(read.value, actorOf(req));
  res.status(201).json({ ok: true });
}));

router.delete('/:id', handle(async (req, res) => {
  await removePayItem(String(req.params.id), actorOf(req));
  res.json({ ok: true });
}));

export default router;
