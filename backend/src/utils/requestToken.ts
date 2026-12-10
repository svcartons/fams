import { Request } from 'express';

export const SESSION_COOKIE = 'fams_session';

export function getBearerToken(req: Request): string | null {
  const authHeader = req.headers.authorization;
  if (authHeader?.startsWith('Bearer ')) return authHeader.slice(7).trim() || null;
  return null;
}

function getCookie(req: Request, name: string): string | null {
  const raw = req.headers.cookie;
  if (!raw) return null;
  const match = raw.split(';').map((part) => part.trim()).find((part) => part.startsWith(`${name}=`));
  return match ? decodeURIComponent(match.slice(name.length + 1)) : null;
}

export function getRequestToken(req: Request): string | null {
  return getBearerToken(req) || getCookie(req, SESSION_COOKIE);
}
