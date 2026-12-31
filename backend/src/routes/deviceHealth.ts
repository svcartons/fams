/** Browser kiosk heartbeats use the existing terminal record; no new table is needed. */
import { Router, type Request, type Response } from 'express';
import prisma, { companyId } from '../db';
import { authenticateToken } from '../middleware/authMiddleware';

const router = Router();
const DEVICE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

router.post('/', authenticateToken, async (req: Request, res: Response) => {
  if ((req as any).user?.role !== 'terminal') return res.status(403).json({ error: 'Only a paired kiosk can report device health' });
  const { deviceId, name, pendingQueueSize, syncProblem } = req.body ?? {};
  if (typeof deviceId !== 'string' || !DEVICE_ID.test(deviceId) ||
      !Number.isSafeInteger(pendingQueueSize) || pendingQueueSize < 0 || pendingQueueSize > 100_000 ||
      typeof syncProblem !== 'boolean' ||
      (name !== undefined && (typeof name !== 'string' || name.length > 80))) {
    return res.status(400).json({ error: 'Invalid device health report' });
  }
  const safeName = typeof name === 'string' ? name.trim().replace(/[\x00-\x1f\x7f]/g, '').slice(0, 80) : '';
  const displayName = safeName || `Entrance tablet ${deviceId.slice(0, 6)}`;
  try {
    const existing = await prisma.mobileTerminal.findUnique({ where: { companyId_id: { companyId: companyId(), id: deviceId } }, select: { deviceModel: true } });
    if (existing?.deviceModel !== undefined && existing.deviceModel !== 'Browser kiosk') return res.status(409).json({ error: 'Device ID belongs to another terminal' });
    if (!existing && await prisma.mobileTerminal.count({ where: { companyId: companyId(), deviceModel: 'Browser kiosk' } }) >= 100) {
      return res.status(429).json({ error: 'Too many registered kiosk devices' });
    }
    const row = await prisma.mobileTerminal.upsert({
      where: { companyId_id: { companyId: companyId(), id: deviceId } },
      create: { id: deviceId, name: displayName, deviceModel: 'Browser kiosk',
        pairingCode: `web:${deviceId}`, status: 'active', pendingQueueSize,
        networkQuality: syncProblem ? 'sync_error' : 'online', lastSeenAt: new Date() },
      update: { name: displayName, pendingQueueSize,
        networkQuality: syncProblem ? 'sync_error' : 'online', lastSeenAt: new Date() },
      select: { id: true },
    });
    return res.json({ id: row.id, ok: true });
  } catch (error) {
    console.error('[Device Health]', error);
    return res.status(503).json({ error: 'Could not save device health' });
  }
});

router.get('/', authenticateToken, async (req: Request, res: Response) => {
  if (!['admin', 'supervisor'].includes((req as any).user?.role)) return res.status(403).json({ error: 'Access denied' });
  try {
    const devices = await prisma.mobileTerminal.findMany({
      where: { companyId: companyId(), deviceModel: 'Browser kiosk' },
      select: { id: true, name: true, lastSeenAt: true, pendingQueueSize: true, networkQuality: true },
      orderBy: { name: 'asc' },
    });
    return res.json({ devices, checkedAt: new Date() });
  } catch (error) {
    console.error('[Device Health]', error);
    return res.status(503).json({ error: 'Could not read device health' });
  }
});

export default router;
