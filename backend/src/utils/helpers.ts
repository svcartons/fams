import { Application, Request } from 'express';

const normalizeIp = (raw: string): string => {
  // Node often reports IPv4 clients as ::ffff:192.168.x.x
  const ip = raw.startsWith('::ffff:') ? raw.slice(7) : raw;
  return ip === '::1' ? '127.0.0.1' : ip;
};

/**
 * Tell Express which reverse proxies may supply X-Forwarded-For.
 * TRUST_PROXY: hop count (e.g. 1 behind the bundled nginx) or comma-separated
 * addresses/subnets. Unset trusts only proxies on private addresses.
 */
export function configureTrustProxy(app: Application): void {
  const raw = (process.env.TRUST_PROXY || '').trim();
  if (raw.toLowerCase() === 'true') {
    throw new Error('TRUST_PROXY=true would let clients forge their address; use a hop count or subnet list');
  }
  if (!raw) app.set('trust proxy', 'loopback, linklocal, uniquelocal');
  else app.set('trust proxy', /^\d+$/.test(raw) ? Number(raw) : raw);
}

/** Client address as resolved through trusted proxies only. */
export const getIp = (req: Request): string => normalizeIp(req.ip || req.socket.remoteAddress || 'System');

/**
 * True only if the connecting peer and every X-Forwarded-For entry are private.
 * A client can add entries but cannot remove the one a proxy appends, so this
 * holds even when TRUST_PROXY is wrong for the deployment.
 */
export const isLanRequest = (req: Request): boolean => {
  const forwarded = req.headers['x-forwarded-for'];
  const chain = forwarded ? String(forwarded).split(',') : [];
  return [req.socket.remoteAddress || '', ...chain].every((ip) => isPrivateIp(normalizeIp(ip.trim())));
};

/** True for loopback and RFC1918 private IPv4 addresses. */
export const isPrivateIp = (ip: string): boolean => {
  const normalized = ip.startsWith('::ffff:') ? ip.slice(7) : ip;
  return (
    normalized === '127.0.0.1' ||
    normalized === '::1' ||
    normalized === 'localhost' ||
    /^192\.168\./.test(normalized) ||
    /^172\.(1[6-9]|2\d|3[0-1])\./.test(normalized) ||
    /^10\./.test(normalized)
  );
};
