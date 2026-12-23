import { Request, Response, NextFunction } from 'express';
import prisma, { settingKey } from '../db';
import { sessionSecret, verifySession } from '../core/session';
import { hasDatabase } from '../core/tenant';
import { getRequestToken, SESSION_COOKIE } from '../utils/requestToken';
import { getIp, isPrivateIp } from '../utils/helpers';
import crypto from 'crypto';

export interface AuthUser {
  id: string;
  username: string;
  role: string;
  authType?: 'user' | 'terminal';
}

export function setSessionCookie(res: Response, token: string): void {
  const secure = process.env.NODE_ENV === 'production' && process.env.COOKIE_SECURE !== 'false';
  const attributes = [
    `${SESSION_COOKIE}=${encodeURIComponent(token)}`,
    'HttpOnly',
    'Path=/',
    'SameSite=Lax',
    `Max-Age=${60 * 60 * 8}`,
  ];
  if (secure) attributes.push('Secure');
  res.setHeader('Set-Cookie', attributes.join('; '));
}

export function clearSessionCookie(res: Response): void {
  res.setHeader('Set-Cookie', `${SESSION_COOKIE}=; HttpOnly; Path=/; Max-Age=0; SameSite=Lax`);
}

/** Constant-time comparison of two secrets of any length. */
export function tokensMatch(supplied: string, expected: string | null | undefined): boolean {
  if (!supplied || !expected) return false;
  const a = crypto.createHash('sha256').update(supplied).digest();
  const b = crypto.createHash('sha256').update(expected).digest();
  return crypto.timingSafeEqual(a, b);
}

/** The only routes the kiosk token may call. */
const TERMINAL_ROUTES = new Set([
  'GET /api/workers/faces',
  'POST /api/attendance',
  'POST /api/attendance/bulk-sync',
  'POST /api/attendance/liveness-failed',
  'GET /api/festival/question',
  'POST /api/festival/answer',
]);

export function isTerminalRouteAllowed(method: string, originalUrl: string): boolean {
  const path = originalUrl.split('?')[0].replace(/\/+$/, '');
  return TERMINAL_ROUTES.has(`${method.toUpperCase()} ${path}`);
}

function terminalScopeDenied(req: Request, res: Response): boolean {
  if (isTerminalRouteAllowed(req.method, req.originalUrl)) return false;
  res.status(403).json({ error: 'Kiosk devices cannot use this endpoint' });
  return true;
}

export const authenticateToken = async (req: Request, res: Response, next: NextFunction) => {
  const token = getRequestToken(req);

  if (!token) {
    return res.status(401).json({ error: 'Access token required' });
  }

  // With several companies, a token that names none of them gets no further
  if (!hasDatabase()) {
    return res.status(403).json({ error: 'Invalid or expired token' });
  }

  // 1. A signed session proves itself; only its session number is looked up, and that is cached
  let claims: AuthUser | null = null;
  try {
    claims = verifySession(token) as unknown as AuthUser;
  } catch {
    /* not a session: it may be the kiosk's token */
  }
  if (claims) {
    // A session ends when its user is gone or has signed out, changed password or role since
    try {
      if (!(await sessionIsCurrent(claims as unknown as { id?: unknown; sv?: unknown }))) {
        return res.status(401).json({ error: 'Session ended. Please sign in again.' });
      }
    } catch (err) {
      console.error('[Session Check Error]', err);
      return res.status(503).json({ error: 'Temporarily unavailable. Try again shortly.' });
    }
    // @ts-ignore
    req.user = { ...claims, authType: 'user' } as AuthUser;
    return next();
  }

  // 2. Browser kiosk credential (`fams-kiosk-*` from Settings → regenerate)
  try {
    const kioskSetting = await prisma.systemSetting.findUnique({ where: settingKey('sec_kiosk_token') });
    if (tokensMatch(token, kioskSetting?.value)) {
      if (terminalScopeDenied(req, res)) return;
      // @ts-ignore
      req.user = { id: 'kiosk', username: 'Kiosk Terminal', role: 'terminal', authType: 'terminal' } as AuthUser;
      return next();
    }
  } catch (dbErr) {
    console.error('[Kiosk Auth Error]', dbErr);
  }

  return res.status(403).json({ error: 'Invalid or expired token' });
};

/**
 * Session numbers, held briefly in memory so a far-away database is not asked on every request.
 * Ending a session here clears the entry at once; another server copy follows within the window.
 */
const SESSION_NUMBER_MS = 30_000;
const sessionNumbers = new Map<string, { version: number; until: number }>();

/** True while the user still exists and the session carries their current session number. */
export async function sessionIsCurrent(claims: { id?: unknown; sv?: unknown }): Promise<boolean> {
  if (typeof claims.id !== 'string') return false;
  // Sessions made before session numbers existed count as number 0
  const carried = typeof claims.sv === 'number' ? claims.sv : 0;
  const known = sessionNumbers.get(claims.id);
  if (known && Date.now() < known.until) return known.version === carried;

  const row = await prisma.user.findUnique({ where: { id: claims.id }, select: { sessionVersion: true } });
  if (!row) {
    sessionNumbers.delete(claims.id);
    return false;
  }
  if (sessionNumbers.size > 5000) sessionNumbers.clear();
  sessionNumbers.set(claims.id, { version: row.sessionVersion, until: Date.now() + SESSION_NUMBER_MS });
  return row.sessionVersion === carried;
}

/** Ends every session the user holds. */
export async function endAllSessions(userId: string): Promise<void> {
  await prisma.user.update({ where: { id: userId }, data: { sessionVersion: { increment: 1 } } });
  sessionNumbers.delete(userId);
}

/** Called wherever a user's password or role changes outside endAllSessions. */
export function forgetSessionNumber(userId: string): void {
  sessionNumbers.delete(userId);
}

export const authorizeRoles = (...roles: string[]) => (req: Request, res: Response, next: NextFunction) => {
  // @ts-ignore
  if (!req.user || !roles.includes(req.user.role)) {
    return res.status(403).json({ error: 'Insufficient permissions' });
  }
  next();
};

export const requireUser = authorizeRoles('admin', 'hr', 'supervisor');

export const requireAdmin = (req: Request, res: Response, next: NextFunction) => {
  // @ts-ignore
  if (req.user?.role !== 'admin') {
    return res.status(403).json({ error: 'Admin access required' });
  }
  next();
};

function ipInCidr(ip: string, cidr: string): boolean {
  try {
    let cleanIp = ip;
    if (cleanIp === '::1' || cleanIp === '::ffff:127.0.0.1') {
      cleanIp = '127.0.0.1';
    }
    const cleanCidr = cidr.trim();
    if (!cleanCidr) return false;

    if (!cleanCidr.includes('/')) {
      return cleanIp === cleanCidr || (cleanIp === '127.0.0.1' && cleanCidr === 'localhost');
    }

    const [range, bitsStr] = cleanCidr.split('/');
    const bits = parseInt(bitsStr, 10);

    const ipParts = cleanIp.split('.').map(Number);
    const rangeParts = range.split('.').map(Number);

    if (ipParts.length !== 4 || rangeParts.length !== 4) return false;

    const ipNum = (ipParts[0] << 24) + (ipParts[1] << 16) + (ipParts[2] << 8) + ipParts[3];
    const rangeNum = (rangeParts[0] << 24) + (rangeParts[1] << 16) + (rangeParts[2] << 8) + rangeParts[3];

    const mask = bits === 0 ? 0 : (~0 << (32 - bits));

    return (ipNum & mask) === (rangeNum & mask);
  } catch (e) {
    return false;
  }
}

export const ipWhitelistMiddleware = async (req: Request, res: Response, next: NextFunction) => {
  // Factory floor devices (mobile kiosks, terminals) always use /api/* — never block API on LAN
  if (req.path === '/' || req.path.startsWith('/api/') || !hasDatabase()) {
    return next();
  }

  try {
    const activeSetting = await prisma.systemSetting.findUnique({ where: settingKey('sec_ip_whitelist') });
    if (activeSetting?.value === 'true') {
      const clientIp = getIp(req);

      if (isPrivateIp(clientIp)) {
        return next();
      }

      const ipListSetting = await prisma.systemSetting.findUnique({ where: settingKey('sec_ip_list') });
      const allowedRanges = (ipListSetting?.value ?? '192.168.1.0/24')
        .split('\n')
        .map(r => r.trim())
        .filter(Boolean);

      let isAllowed = false;
      for (const range of allowedRanges) {
        if (ipInCidr(clientIp, range)) {
          isAllowed = true;
          break;
        }
      }

      if (!isAllowed) {
        console.warn(`[IP Whitelist Blocked] Access denied for IP: ${clientIp}`);
        return res.status(403).json({ error: `Access denied from IP address ${clientIp}. Contact Admin.` });
      }
    }
  } catch (err) {
    console.error('[IP Whitelist Error]', err);
  }
  next();
};

export const httpsEnforcementMiddleware = async (req: Request, res: Response, next: NextFunction) => {
  if (!hasDatabase()) return next();
  try {
    const forceHttpsSetting = await prisma.systemSetting.findUnique({ where: settingKey('sec_force_https') });
    
    if (forceHttpsSetting?.value === 'true') {
      // Allow local loopbacks and local LAN IPs (192.168.x.x, 172.x.x.x, 10.x.x.x) without redirection
      const isLocal = req.hostname === 'localhost' || 
                      req.hostname === '127.0.0.1' || 
                      /^192\.168\./.test(req.hostname) || 
                      /^172\./.test(req.hostname) || 
                      /^10\./.test(req.hostname);
      const isHttps = req.secure || req.headers['x-forwarded-proto'] === 'https';

      if (!isHttps && !isLocal) {
        console.warn(`[HTTPS Enforced] Redirecting plaintext request to HTTPS: ${req.hostname}${req.url}`);
        return res.redirect(301, `https://${req.headers.host}${req.url}`);
      }
    }
  } catch (err) {
    console.error('[HTTPS Enforcement Error]', err);
  }
  next();
};

export { getBearerToken, getRequestToken } from '../utils/requestToken';
