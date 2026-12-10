/** Reading a signed session. Every place that trusts one goes through here. */
import jwt from 'jsonwebtoken';
import { isMultiCompany } from './tenant';

export const sessionSecret = () => process.env.JWT_SECRET || 'fams-development-only-secret-change-me';

/**
 * Throws when the session is not valid here. With one company, a session naming a company
 * was issued while there were several: it may be another company's admin, so it is refused.
 */
export function verifySession(token: string): jwt.JwtPayload {
  const claims = jwt.verify(token, sessionSecret()) as jwt.JwtPayload;
  if (!isMultiCompany() && claims.company !== undefined) throw new Error('Session is from another setup');
  return claims;
}
