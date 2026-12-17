/** Reading a signed session. Every place that trusts one goes through here. */
import jwt from 'jsonwebtoken';
import { isMultiCompany } from './tenant';

/**
 * The key every session and owner token is signed with. There is no fallback: a missing or short
 * secret stops the server rather than signing tokens with a value that is in the source code.
 */
export function sessionSecret(): string {
  const secret = process.env.JWT_SECRET?.trim() ?? '';
  if (secret.length < 32) throw new Error('JWT_SECRET must be set to at least 32 characters');
  return secret;
}

/**
 * Throws when the session is not valid here. With one company, a session naming a company
 * was issued while there were several: it may be another company's admin, so it is refused.
 */
export function verifySession(token: string): jwt.JwtPayload {
  const claims = jwt.verify(token, sessionSecret()) as jwt.JwtPayload;
  if (!isMultiCompany() && claims.company !== undefined) throw new Error('Session is from another setup');
  return claims;
}
