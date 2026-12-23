/**
 * The visitor's address when the website's host (Vercel) forwards the request.
 *
 * Counting proxies cannot work here: requests through the website pass one more proxy than
 * requests made straight to this server, so any count lets one of the two forge an address.
 * Instead Vercel adds ORIGIN_SECRET to what it forwards (frontend/vercel.json), replacing
 * anything the visitor sent. It also replaces X-Forwarded-For, so with the right secret the
 * first address in that list is the visitor's. Without it, TRUST_PROXY decides, as before.
 */
import { createHash, timingSafeEqual } from 'crypto';
import { NextFunction, Request, Response } from 'express';
import { isIP } from 'net';

export const ORIGIN_HEADER = 'x-origin-secret';
const MIN_LENGTH = 32;

const digest = (value: string) => createHash('sha256').update(value).digest();
const originSecret = () => (process.env.ORIGIN_SECRET || '').trim();

export const originSecretReady = (): boolean => originSecret().length >= MIN_LENGTH;

export function proxyAddress(req: Request, _res: Response, next: NextFunction): void {
  const supplied = req.headers[ORIGIN_HEADER];
  // Nothing further in may log it or send it on
  delete req.headers[ORIGIN_HEADER];
  if (originSecretReady() && typeof supplied === 'string' && timingSafeEqual(digest(supplied), digest(originSecret()))) {
    const visitor = String(req.headers['x-forwarded-for'] ?? '').split(',')[0].trim();
    if (isIP(visitor)) Object.defineProperty(req, 'ip', { value: visitor, configurable: true });
  }
  next();
}
