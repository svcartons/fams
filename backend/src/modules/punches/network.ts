/** "Only allow these networks": a tablet on any other internet connection cannot check anyone in. */
import { NextFunction, Request, Response } from 'express';
import prisma from '../../db';
import { companyKey } from '../../core/tenant';
import { writeAuditLog } from '../../utils/audit';
import { getIp } from '../../utils/helpers';
import { networkAllowed } from '../../utils/networks';
import { getSettingsMap } from '../../utils/settingsCache';
import { AlertLimiter } from './rules';

export const REFUSED_NETWORK = 'Check-in Refused (network)';
const logged = new AlertLimiter();

export async function factoryNetworkOnly(req: Request, res: Response, next: NextFunction) {
  if ((req as any).user?.role !== 'terminal') return next();
  try {
    const settings = await getSettingsMap();
    if (settings.sec_network_lock !== 'true') return next();
    const ip = getIp(req);
    if (networkAllowed(ip, settings.sec_ip_list)) return next();
    if (logged.allow(`${companyKey()}:${ip}`)) {
      await writeAuditLog({
        actor: 'Kiosk Terminal', action: REFUSED_NETWORK, target: 'Kiosk', details: `${ip} is not an allowed network`, ipAddress: ip,
      }).catch((err) => console.error('[Network Lock]', err));
    }
    // 409, not 403: the tablet stays paired, and punches saved on it wait until it is back on the right network
    return res.status(409).json({ error: 'This tablet is not on the factory’s internet. Please see your supervisor.', code: 'WRONG_NETWORK' });
  } catch (err) {
    console.error('[Network Lock]', err);
    return res.status(503).json({ error: 'Temporarily unavailable. Try again shortly.' });
  }
}

/** The last check-in that was accepted, and the last one refused for its network. */
export async function tabletAddresses() {
  const [accepted, refused] = await Promise.all([
    prisma.punchSnapshot.findFirst({ where: { kind: 'punch', deviceIp: { not: null } }, orderBy: { takenAt: 'desc' }, select: { deviceIp: true, takenAt: true } }),
    prisma.auditLog.findFirst({ where: { action: REFUSED_NETWORK }, orderBy: { createdAt: 'desc' }, select: { ipAddress: true, createdAt: true } }),
  ]);
  return {
    accepted: accepted?.deviceIp ? { address: accepted.deviceIp, at: accepted.takenAt } : null,
    refused: refused?.ipAddress ? { address: refused.ipAddress, at: refused.createdAt } : null,
  };
}
