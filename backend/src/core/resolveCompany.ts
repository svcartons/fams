/**
 * Puts each request inside its company, once, before anything touches a database.
 * The company comes from a signed session, a kiosk token or, when signing in, the username.
 * Never from a header or a query parameter.
 */
import { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { getRequestToken } from '../utils/requestToken';
import { logger } from '../utils/logger';
import { companyById, companyForUsername, firstCompany, type CompanyRecord } from './registry';
import { isMultiCompany, runAsCompany } from './tenant';

/** Sign-in routes ignore any session already held: the person may be changing company. */
const BY_USERNAME = new Set(['/api/auth/login', '/api/auth/kiosk-unlock']);
/** Google sign-in is set up from environment variables, which belong to the first company. */
const FIRST_ONLY = new Set(['/api/auth/google', '/api/auth/kiosk-google']);

/** The company id inside `fams-kiosk-<id>.<secret>`; null for a token made before there were companies. */
export function kioskTokenCompany(token: string): number | null {
  const match = /^fams-kiosk-(\d+)\./.exec(token);
  return match ? Number(match[1]) : null;
}

async function companyForToken(token: string, secret: string): Promise<CompanyRecord | undefined> {
  if (token.startsWith('fams-kiosk-')) {
    const id = kioskTokenCompany(token);
    return id === null ? firstCompany() : companyById(id);
  }
  let claims: { company?: unknown };
  try {
    claims = jwt.verify(token, secret) as { company?: unknown };
  } catch {
    return undefined;
  }
  // A session from before there were companies belongs to the first one
  if (claims.company === undefined) return firstCompany();
  return typeof claims.company === 'number' ? companyById(claims.company) : undefined;
}

export const sessionSecret = () => process.env.JWT_SECRET || 'fams-development-only-secret-change-me';

export async function companyOfToken(token: string): Promise<CompanyRecord | undefined> {
  const company = await companyForToken(token, sessionSecret());
  return company?.status === 'active' ? company : undefined;
}

export async function resolveCompany(req: Request, res: Response, next: NextFunction) {
  if (!isMultiCompany()) return next();
  const path = req.path.replace(/\/+$/, '').toLowerCase();
  try {
    const signingIn = BY_USERNAME.has(path);
    let company: CompanyRecord | undefined;
    if (signingIn) {
      const username = req.body?.username;
      company = typeof username === 'string' ? await companyForUsername(username) : undefined;
    } else if (FIRST_ONLY.has(path)) {
      company = await firstCompany();
    } else {
      const token = getRequestToken(req);
      company = token ? await companyForToken(token, sessionSecret()) : undefined;
    }

    // With no company, whatever needs a database refuses. Public pages still answer.
    if (!company) return next();
    if (company.status === 'active') return runAsCompany(company, () => next());
    // A disabled company's sign-in looks like any other wrong password
    if (signingIn) return next();
    if (path === '/api/auth/logout' || path === '/api/health') return next();
    return company.status === 'disabled'
      ? res.status(403).json({ error: 'This company account is disabled' })
      : res.status(503).json({ error: 'This company is temporarily unavailable' });
  } catch (err) {
    logger.error('company lookup failed', { message: (err as Error)?.message });
    return res.status(503).json({ error: 'Temporarily unavailable. Try again shortly.' });
  }
}
