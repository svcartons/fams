import { Request, Response, NextFunction } from 'express';
import prisma, { settingKey } from '../db';
import { sessionSecret, verifySession } from '../core/session';
import { hasDatabase } from '../core/tenant';
import { getRequestToken, SESSION_COOKIE } from '../utils/requestToken';
import { getSavedSettings, getSettingsMap } from '../utils/settingsCache';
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
  'POST /api/device-health',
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
      const route = `${req.method} ${req.originalUrl.split('?')[0].replace(/\/+$/, '')}`;
      if (!TWO_STEP_SETUP_ROUTES.has(route) && (await mustSetUpTwoStep(claims))) {
        return res.status(403).json({ error: 'Set up two-step sign-in to continue.', code: 'TWO_STEP_SETUP' });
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
    // The remembered settings first; a token they do not know may be a new one, so then the database
    const known =
      tokensMatch(token, (await getSavedSettings()).sec_kiosk_token) ||
      tokensMatch(token, (await prisma.systemSetting.findUnique({ where: settingKey('sec_kiosk_token') }))?.value);
    if (known) {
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
const sessionNumbers = new Map<string, { version: number; twoStep: boolean; until: number }>();

/** True while the user still exists and the session carries their current session number. */
export async function sessionIsCurrent(claims: { id?: unknown; sv?: unknown }): Promise<boolean> {
  if (typeof claims.id !== 'string') return false;
  // Sessions made before session numbers existed count as number 0
  const carried = typeof claims.sv === 'number' ? claims.sv : 0;
  const known = sessionNumbers.get(claims.id);
  if (known && Date.now() < known.until) return known.version === carried;

  const row = await prisma.user.findUnique({ where: { id: claims.id }, select: { sessionVersion: true, mfaEnabled: true } });
  if (!row) {
    sessionNumbers.delete(claims.id);
    return false;
  }
  if (sessionNumbers.size > 5000) sessionNumbers.clear();
  sessionNumbers.set(claims.id, { version: row.sessionVersion, twoStep: row.mfaEnabled, until: Date.now() + SESSION_NUMBER_MS });
  return row.sessionVersion === carried;
}

/** What someone who must still set up two-step sign-in may do: exactly that, or leave. */
const TWO_STEP_SETUP_ROUTES = new Set(['GET /api/auth/session', 'POST /api/auth/mfa/setup', 'POST /api/auth/mfa/enable', 'POST /api/auth/logout']);

export const twoStepRequired = async () => (await getSettingsMap()).sec_mfa_enabled === 'true';

/** The company requires two-step sign-in and this person has not set it up. Ask after sessionIsCurrent. */
export async function mustSetUpTwoStep(claims: { id?: unknown; role?: unknown }): Promise<boolean> {
  if (!['admin', 'hr', 'supervisor'].includes(String(claims.role)) || !(await twoStepRequired())) return false;
  const known = sessionNumbers.get(String(claims.id));
  if (known && Date.now() < known.until) return !known.twoStep;
  const row = await prisma.user.findUnique({ where: { id: String(claims.id) }, select: { mfaEnabled: true } });
  return !row?.mfaEnabled;
}

/** Ends every session the user holds. */
export async function endAllSessions(userId: string): Promise<void> {
  await prisma.user.update({ where: { id: userId }, data: { sessionVersion: { increment: 1 } } });
  sessionNumbers.delete(userId);
}

/** Called wherever a user's password, role or two-step sign-in changes outside endAllSessions. */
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

export const httpsEnforcementMiddleware = async (req: Request, res: Response, next: NextFunction) => {
  if (!hasDatabase()) return next();
  try {
    // Saved as on, not the default: a company that never saved it is not redirected
    if ((await getSavedSettings()).sec_force_https === 'true') {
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
