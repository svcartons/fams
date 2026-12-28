/** GET / the file, GET /status, POST /saved and /off. Admins only. */
import { Router } from 'express';
import { companyKey } from '../../core/tenant';
import { requireAdmin } from '../../middleware/authMiddleware';
import { writeAuditLog } from '../../utils/audit';
import { getIp } from '../../utils/helpers';
import { logger } from '../../utils/logger';
import { SAVED, TURNED_OFF } from './rules';
import { backupStatus, reportBackupFailure, writeBackup } from './service';

const router = Router();
router.use(requireAdmin);
router.use((_req, res, next) => {
  res.setHeader('Cache-Control', 'no-store');
  next();
});

const running = new Set<number>();

router.get('/', async (_req, res) => {
  const key = companyKey();
  if (running.has(key)) return res.status(429).json({ error: 'A backup is already being made. Try again in a minute.' });
  running.add(key);
  try {
    res.type('application/octet-stream');
    await writeBackup(res);
  } catch (err) {
    logger.error('backup failed', { company: key, message: (err as Error)?.message });
    await reportBackupFailure().catch(() => {});
    if (!res.headersSent) res.status(500).json({ error: 'Could not make the backup' });
    else res.destroy(); // the app sees a broken download, not a short file
  } finally {
    running.delete(key);
  }
});

router.get('/status', async (_req, res) => {
  try {
    res.json(await backupStatus());
  } catch {
    res.status(500).json({ error: 'Could not check backups' });
  }
});

const note = (action: string, details: string) => async (req: any, res: any) => {
  try {
    await writeAuditLog({ actor: req.user.username, action, target: 'Backup', details, ipAddress: getIp(req) });
    res.json(await backupStatus());
  } catch {
    res.status(500).json({ error: 'Could not save' });
  }
};
router.post('/saved', note(SAVED, 'Saved on a company computer'));
router.post('/off', note(TURNED_OFF, 'Daily backup turned off'));
router.post('/failed', async (_req, res) => {
  try {
    await reportBackupFailure();
    res.json(await backupStatus());
  } catch {
    res.status(503).json({ error: 'Could not record backup failure' });
  }
});

export default router;
