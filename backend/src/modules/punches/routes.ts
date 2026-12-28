/** HTTP for /api/attendance: parse the request, call the service, send the response. */
import { Router, Request, Response } from 'express';
import { getIp } from '../../utils/helpers';
import { authenticateToken } from '../../middleware/authMiddleware';
import { factoryNetworkOnly } from './network';
import { recordRefusedPunch } from './refusals';
import { liveStatus, logPunch, recentEvents, syncPunches, workerToday, type PunchActor } from './service';

const router = Router();


function actorOf(req: Request): PunchActor {
  const user = (req as any).user;
  return { id: user?.id, username: user?.username, role: user?.role, ipAddress: getIp(req) };
}

// GET /api/attendance - get all recent events (with worker info)
router.get('/', authenticateToken, async (req: Request, res: Response) => {
  const limit = parseInt(req.query.limit as string) || 50;
  try {
    res.json(await recentEvents(limit));
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch attendance events' });
  }
});

// GET /api/attendance/live - today's status per worker (resets each work day)
router.get('/live', authenticateToken, async (_req: Request, res: Response) => {
  try {
    res.json(await liveStatus());
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch live status' });
  }
});

// POST /api/attendance - log a new attendance event
router.post('/', authenticateToken, factoryNetworkOnly, async (req: Request, res: Response) => {
  const result = await logPunch(req.body, actorOf(req));
  res.status(result.status).json(result.body);
});

// GET /api/attendance/worker/:employeeCode/today - today's log for a specific worker
router.get('/worker/:employeeCode/today', authenticateToken, async (req: Request, res: Response) => {
  try {
    const events = await workerToday(String(req.params.employeeCode));
    if (!events) return res.status(404).json({ error: 'Worker not found' });
    res.json(events);
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch worker attendance' });
  }
});

// POST /api/attendance/liveness-failed - the kiosk gave up on a live check
router.post('/liveness-failed', authenticateToken, async (req: Request, res: Response) => {
  const authUser = (req as any).user;
  if (authUser?.role !== 'terminal') {
    return res.status(403).json({ error: 'Only registered attendance terminals may report live checks' });
  }
  const { employeeCode, reason, snapshot } = req.body;
  if (typeof employeeCode !== 'string' || !employeeCode || typeof reason !== 'string' || !reason) {
    return res.status(400).json({ error: 'Missing employeeCode or reason' });
  }
  const at = req.body.occurredAt ? new Date(req.body.occurredAt) : new Date();
  try {
    const found = await recordRefusedPunch({
      employeeCode,
      reason: reason.slice(0, 40),
      snapshot,
      occurredAt: Number.isNaN(at.getTime()) || at.getTime() > Date.now() + 5 * 60 * 1000 ? new Date() : at,
      actor: authUser.username || 'Kiosk Terminal',
      ipAddress: getIp(req),
    });
    if (!found) return res.status(404).json({ error: 'Worker not found' });
    res.json({ ok: true });
  } catch (err) {
    console.error('[Liveness Failed]', err);
    res.status(500).json({ error: 'Failed to record the live check' });
  }
});

router.post('/bulk-sync', authenticateToken, factoryNetworkOnly, async (req: Request, res: Response) => {
  const authUser = (req as any).user;
  if (authUser?.role !== 'terminal') {
    return res.status(403).json({ error: 'Only registered attendance terminals may bulk sync events' });
  }

  const { events } = req.body;
  if (!Array.isArray(events) || events.length === 0) {
    return res.status(400).json({ error: 'events must be a non-empty array' });
  }
  if (events.length > 500) {
    return res.status(400).json({ error: 'Bulk sync limit is 500 events per request' });
  }

  res.status(200).json(await syncPunches(events, actorOf(req)));
});

export default router;
