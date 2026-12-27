/** The links in reset and confirmation emails. No database access. */
import { createHash, randomBytes } from 'crypto';
import jwt from 'jsonwebtoken';
import { sessionSecret } from '../../core/session';

export const RESET_MINUTES = 30;
export const CONFIRM_MINUTES = 60;

/**
 * Where the links go. Never taken from the request: whoever asks for a reset could otherwise name
 * their own site, and the person's link would be sent there. Set APP_URL when the address changes.
 */
export const appUrl = (): string => (process.env.APP_URL?.trim() || 'https://fams-azure.vercel.app').replace(/\/+$/, '');

export const hashOf = (token: string): string => createHash('sha256').update(token).digest('hex');
export const newResetToken = (company: number): string => `${company}-${randomBytes(32).toString('base64url')}`;

export type EmailClaims = { id: string; email: string; company: number; sv: number };
// Its own key, so this can never be used as a session, nor a session as this
const emailKey = () => `${sessionSecret()}:confirm-email`;
export const newEmailToken = (claims: EmailClaims): string => jwt.sign(claims, emailKey(), { expiresIn: `${CONFIRM_MINUTES}m` });
export function readEmailToken(token: unknown): EmailClaims | null {
  try {
    const c = jwt.verify(String(token), emailKey(), { algorithms: ['HS256'] }) as unknown as EmailClaims;
    return typeof c.id === 'string' && typeof c.email === 'string' && typeof c.company === 'number' ? c : null;
  } catch {
    return null;
  }
}

/** Which company a link belongs to: the number in front, or the one signed into it. */
export function companyOfLink(token: unknown): number | null {
  if (typeof token !== 'string' || token.length > 2000) return null;
  const reset = /^(\d{1,9})-[\w-]{43}$/.exec(token);
  return reset ? Number(reset[1]) : readEmailToken(token)?.company ?? null;
}

export function readEmail(value: unknown): string | null {
  const email = typeof value === 'string' ? value.trim().toLowerCase() : '';
  return email.length <= 254 && /^[^\s@,;<>"]+@[^\s@,;<>"]+\.[^\s@,;<>".]{2,}$/.test(email) ? email : null;
}
