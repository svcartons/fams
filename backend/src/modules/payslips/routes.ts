/** GET /api/payslips?month=2027-01, and PUT /factory for the name and address printed on them. */
import { NextFunction, Request, Response, Router } from 'express';
import { requireAdmin } from '../../middleware/authMiddleware';
import { getIp } from '../../utils/helpers';
import { logger } from '../../utils/logger';
import { getSettingsMap } from '../../utils/settingsCache';
import { readFactory } from './rules';
import { linksFor, NotShared, shareLink, stopLink } from './links';
import { payslipsFor, saveFactory } from './service';

const router = Router();

// The same rule as the Salary page: admins, and supervisors unless the owner has hidden salaries
router.use(async (req: Request, res: Response, next: NextFunction) => {
  try {
    const role = (req as any).user?.role;
    if (role === 'admin' || (role === 'supervisor' && (await getSettingsMap(true)).perm_supervisor_salary_view !== 'false')) {
      res.setHeader('Cache-Control', 'no-store');
      return next();
    }
    res.status(403).json({ error: 'You do not have permission to see payslips.' });
  } catch (err) {
    next(err);
  }
});

router.get('/', async (req, res) => {
  const month = String(req.query.month ?? '');
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return res.status(400).json({ error: 'Pick a month' });
  try {
    const [data, links] = await Promise.all([payslipsFor(month), linksFor(month)]);
    res.json({ ...data, links });
  } catch (err) {
    logger.error('payslips failed', { message: (err as Error)?.message });
    res.status(500).json({ error: 'Could not load the payslips' });
  }
});

// Makes a link for one worker. Whoever may see the payslip may send it.
router.post('/share', async (req, res) => {
  const { employeeCode, month, language } = req.body ?? {};
  if (typeof employeeCode !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(String(month)) || !['en', 'hi'].includes(language)) return res.status(400).json({ error: 'Pick a worker and a month' });
  try {
    res.status(201).json(await shareLink(employeeCode, month, language, { name: (req as any).user.username, ipAddress: getIp(req) }));
  } catch (err) {
    if (err instanceof NotShared) return res.status(err.status).json({ error: err.message, ...(err.code && { code: err.code }) });
    logger.error('payslip link failed', { message: (err as Error)?.message });
    res.status(500).json({ error: 'Could not make the link' });
  }
});

// Whoever may send a payslip may take the link back
router.post('/share/stop', async (req, res) => {
  const { employeeCode, month } = req.body ?? {};
  if (typeof employeeCode !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(String(month))) return res.status(400).json({ error: 'Pick a worker and a month' });
  try {
    await stopLink(employeeCode, month, { name: (req as any).user.username, ipAddress: getIp(req) });
    res.json({ ok: true });
  } catch (err) {
    if (err instanceof NotShared) return res.status(err.status).json({ error: err.message });
    logger.error('payslip link not stopped', { message: (err as Error)?.message });
    res.status(500).json({ error: 'Could not stop the link. Try again.' });
  }
});

router.put('/factory', requireAdmin, async (req, res) => {
  const details = readFactory(req.body);
  if (!details) return res.status(400).json({ error: 'Enter the factory name (up to 80 letters) and an address up to 160 letters' });
  try {
    await saveFactory(details, { name: (req as any).user.username, ipAddress: getIp(req) });
    res.json(details);
  } catch (err) {
    logger.error('payslip details failed', { message: (err as Error)?.message });
    res.status(500).json({ error: 'Could not save' });
  }
});

export default router;
