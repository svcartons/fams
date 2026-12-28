import { Router, Request, Response, NextFunction } from 'express';
import { getIp } from '../../utils/helpers';
import { mayApproveCorrections } from '../../utils/correctionPermission';
import { acceptPunch, getPendingCount, getPhoto, getQueue, getReferencePhoto, rejectPunch, type Decision } from './service';

const router = Router();

const handle = (fn: (req: Request, res: Response) => Promise<unknown>) => (req: Request, res: Response, _next: NextFunction) => {
  fn(req, res).catch((err) => {
    console.error('[Punch Review]', err);
    res.status(500).json({ error: 'Punch review failed' });
  });
};

const actorOf = (req: Request) => ({ name: (req as any).user?.username || 'Unknown', ipAddress: getIp(req) });

function sendDecision(res: Response, decision: Decision) {
  if (decision === 'finalized') return res.status(409).json({ error: 'Payroll is finalized for this shift', code: 'PAYROLL_FINALIZED' });
  if (decision === 'not_found') return res.status(404).json({ error: 'Punch not found' });
  if (decision === 'not_pending') return res.status(409).json({ error: 'This punch is not waiting for review' });
  if (decision === 'needs_checkout') return res.status(409).json({ error: 'Add the check-out first' });
  try {
    const { emitToCompany } = require('../../socket');
    emitToCompany('bulk_sync_complete', { merged: 0, skipped: 0, failed: 0 }); // dashboards re-fetch
  } catch (_) {}
  return res.json({ ok: true });
}

router.get('/', handle(async (req, res) =>
  res.json({ ...(await getQueue()), canApply: await mayApproveCorrections((req as any).user?.role) })));

router.get('/count', handle(async (_req, res) => res.json({ pending: await getPendingCount() })));

router.get('/snapshot/:id', handle(async (req, res) => {
  const image = await getPhoto(String(req.params.id));
  if (!image) return res.status(404).json({ error: 'Photo not found' });
  res.json({ image });
}));

router.get('/reference/:workerId', handle(async (req, res) => {
  res.json({ image: await getReferencePhoto(String(req.params.workerId)) });
}));

router.post('/:eventId/accept', handle(async (req, res) => sendDecision(res, await acceptPunch(String(req.params.eventId), actorOf(req)))));

router.post('/:eventId/reject', handle(async (req, res) => {
  const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim().slice(0, 500) : '';
  if (!reason) return res.status(400).json({ error: 'A reason is required to reject a punch' });
  sendDecision(res, await rejectPunch(String(req.params.eventId), reason, actorOf(req)));
}));

export default router;
