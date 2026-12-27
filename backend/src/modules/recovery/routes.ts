/**
 * Forgotten passwords, by email. Mounted inside /api/auth.
 *   POST /forgot-password  { username }                 always the same answer
 *   POST /reset-password/check { token }                whether the link still works, and the shortest password
 *   POST /reset-password   { token, password }          once, within 30 minutes
 *   POST /email            { email, currentPassword }   signed in: sends a link to the new address
 *   POST /confirm-email    { token }                    saves that address
 * A reset does not switch off two-step sign-in, and does not sign anyone in.
 */
import { Request, Response, Router } from 'express';
import prisma, { companyId } from '../../db';
import { hasDatabase } from '../../core/tenant';
import { authenticateToken, forgetSessionNumber } from '../../middleware/authMiddleware';
import { limiter } from '../../owner/limiter';
import { afterReply } from '../../utils/afterReply';
import { emailConfigured, sendEmail } from '../../utils/email';
import { getIp } from '../../utils/helpers';
import { logger } from '../../utils/logger';
import { hashPassword, passwordMatches } from '../../utils/passwords';
import { appUrl, CONFIRM_MINUTES, hashOf, newEmailToken, newResetToken, readEmail, readEmailToken, RESET_MINUTES } from './links';

type Guess = { wrong: () => Promise<unknown>; right: () => void; finish: () => void };
/** What this needs from sign-in, which counts wrong guesses in one place. */
export type SignIn = {
  startGuess: (res: Response, keys: string[]) => Promise<Guess | null>;
  confirmKeys: (userId: unknown) => string[];
  unlock: (ip: string, username: string) => void;
  passwordLength: (password: string) => Promise<{ isValid: boolean; minLen: number }>;
};

const HOUR = 60 * 60 * 1000;
const asksPerAddress = limiter(10, 15 * 60 * 1000);
const asksPerUser = limiter(3, HOUR);
// The mail account is shared by every company and sends 300 a day
const asksInAll = limiter(40, HOUR);
const triesPerAddress = limiter(30, 15 * 60 * 1000);

const GONE = { error: 'This link has been used or is too old. Ask for a new one.', code: 'GONE' };
const audit = (actor: string, action: string, details: string, ipAddress: string) =>
  prisma.auditLog.create({ data: { actor, action, target: 'Self', details, ipAddress } });

/** Tells an address about a change. Failing to must not undo the change. */
const tell = (to: string | null, subject: string, text: string) => {
  if (to && emailConfigured()) afterReply('account email', () => sendEmail({ to, subject, text }));
};

async function sendResetLink(username: string, ip: string): Promise<void> {
  const user = await prisma.user.findFirst({
    where: { username: { equals: username.trim(), mode: 'insensitive' } },
    include: { worker: { select: { isActive: true } } },
  });
  // No account, no email saved, or someone who has left: nothing is sent, and the page has said it might not be
  if (!user?.email || user.worker?.isActive === false) return;
  const token = newResetToken(companyId());
  await prisma.user.update({ where: { id: user.id }, data: { resetToken: hashOf(token), resetTokenExpiry: new Date(Date.now() + RESET_MINUTES * 60_000) } });
  await sendEmail({
    to: user.email,
    subject: 'Reset your FAMS password',
    text: `Hello ${user.name},\n\nTo choose a new password for your FAMS username "${user.username}", open this link within ${RESET_MINUTES} minutes:\n\n${appUrl()}/reset-password#${token}\n\nDid you not ask for this? Then do nothing. Your password has not changed.\n\nFAMS`,
  });
  await audit(user.username, 'Password Reset Asked', 'A link was emailed', ip);
}

export function recoveryRoutes(signIn: SignIn): Router {
  const router = Router();

  router.post('/forgot-password', (req: Request, res: Response) => {
    const { username } = req.body ?? {};
    if (typeof username !== 'string' || !username.trim() || username.length > 200) return res.status(400).json({ error: 'Type your username' });
    if (!emailConfigured()) return res.status(503).json({ error: 'Email is not set up. Ask an admin to set a new password for you.' });
    const ip = getIp(req);
    if (asksPerAddress.blocked(ip)) return res.status(429).json({ error: 'Too many requests. Wait 15 minutes.' });
    asksPerAddress.hit(ip);
    // Answered before anything is looked up: neither the words nor the time taken say whether the name exists
    res.json({ ok: true });
    const key = username.trim().toLowerCase();
    if (!hasDatabase() || asksPerUser.blocked(key) || asksInAll.blocked('all')) return;
    asksPerUser.hit(key);
    asksInAll.hit('all');
    afterReply('password reset email', () => sendResetLink(username, ip));
  });

  const holder = (token: string) => prisma.user.findFirst({
    where: { resetToken: hashOf(token), resetTokenExpiry: { gt: new Date() } },
    include: { worker: { select: { isActive: true } } },
  });

  router.post('/reset-password/check', async (req: Request, res: Response) => {
    const ip = getIp(req);
    const { token } = req.body ?? {};
    if (triesPerAddress.blocked(ip)) return res.status(429).json({ error: 'Too many tries. Wait 15 minutes.' });
    try {
      const user = typeof token === 'string' && hasDatabase() ? await holder(token) : null;
      if (!user || user.worker?.isActive === false) {
        triesPerAddress.hit(ip);
        return res.status(400).json(GONE);
      }
      res.json({ minLen: (await signIn.passwordLength('')).minLen });
    } catch (err) {
      logger.error('reset link check failed', { message: (err as Error)?.message });
      res.status(500).json({ error: 'Could not check the link. Try again.' });
    }
  });

  router.post('/reset-password', async (req: Request, res: Response) => {
    const ip = getIp(req);
    const { token, password } = req.body ?? {};
    if (triesPerAddress.blocked(ip)) return res.status(429).json({ error: 'Too many tries. Wait 15 minutes.' });
    if (typeof token !== 'string' || !hasDatabase()) {
      triesPerAddress.hit(ip);
      return res.status(400).json(GONE);
    }
    try {
      const live = { resetToken: hashOf(token), resetTokenExpiry: { gt: new Date() } };
      const user = await holder(token);
      if (!user || user.worker?.isActive === false) {
        triesPerAddress.hit(ip);
        return res.status(400).json(GONE);
      }
      if (typeof password !== 'string' || !password) return res.status(400).json({ error: 'Type a new password' });
      const { isValid, minLen } = await signIn.passwordLength(password);
      if (!isValid) return res.status(400).json({ error: `Use at least ${minLen} characters`, code: 'SHORT' });
      // bcrypt reads no more than this, so the rest would be ignored without a word
      if (Buffer.byteLength(password) > 72) return res.status(400).json({ error: 'That password is too long', code: 'LONG' });

      // The old one may be why they are here: someone else knows it. The link still works for another try
      if (user.passwordHash && (await passwordMatches(password, user.passwordHash))) {
        triesPerAddress.hit(ip); // or the link could be used to guess the old password
        return res.status(400).json({ error: 'That is your old password. Choose a different one.', code: 'SAME' });
      }

      const passwordHash = await hashPassword(password);
      // The link is used up in the same step, so two people with it cannot both set a password
      const done = await prisma.user.updateMany({
        where: { id: user.id, ...live },
        data: { passwordHash, authProvider: 'local', resetToken: null, resetTokenExpiry: null, sessionVersion: { increment: 1 } },
      });
      if (!done.count) return res.status(400).json(GONE);
      forgetSessionNumber(user.id);
      signIn.unlock(ip, user.username);
      await audit(user.username, 'Password Reset', 'Set from an emailed link. Signed out everywhere.', ip);
      tell(user.email, 'Your FAMS password was changed', `Hello ${user.name},\n\nThe password for your FAMS username "${user.username}" was just changed, and every device was signed out.\n\nIf this was not you, ask your FAMS admin for help now.\n\nFAMS`);
      res.json({ ok: true, username: user.username });
    } catch (err) {
      logger.error('password reset failed', { message: (err as Error)?.message });
      res.status(500).json({ error: 'Could not save the new password. Try again.' });
    }
  });

  router.post('/email', authenticateToken, async (req: Request, res: Response) => {
    const me = (req as any).user;
    if (me?.authType !== 'user') return res.status(403).json({ error: 'Sign in first' });
    const email = readEmail(req.body?.email);
    if (!email) return res.status(400).json({ error: 'Type a full email address' });
    if (!emailConfigured()) return res.status(503).json({ error: 'Email is not set up on this server' });
    try {
      const user = await prisma.user.findUnique({ where: { id: String(me.id) } });
      if (!user) return res.status(404).json({ error: 'User not found' });
      if (!user.passwordHash) return res.status(409).json({ error: 'Set a password first, below.' });
      // A borrowed computer must not be enough to move someone's reset emails
      const guess = await signIn.startGuess(res, signIn.confirmKeys(user.id));
      if (!guess) return;
      try {
        if (!(await passwordMatches(String(req.body?.currentPassword ?? ''), user.passwordHash))) {
          await guess.wrong();
          return res.status(401).json({ error: 'That is not your password', code: 'WRONG_PASSWORD' });
        }
        guess.right();
      } finally {
        guess.finish();
      }
      const key = `email:${user.id}`;
      if (asksPerUser.blocked(key) || asksInAll.blocked('all')) return res.status(429).json({ error: 'Too many emails sent. Try again in an hour.' });
      asksPerUser.hit(key);
      asksInAll.hit('all');
      const token = newEmailToken({ id: user.id, email, company: companyId(), sv: user.sessionVersion });
      await sendEmail({
        to: email,
        subject: 'Confirm your email for FAMS',
        text: `Hello,\n\nTo use this email for a FAMS account, open this link within ${CONFIRM_MINUTES} minutes:\n\n${appUrl()}/confirm-email#${token}\n\nIf you do not use FAMS, ignore this email.\n\nFAMS`,
      });
      res.json({ ok: true, email });
    } catch (err) {
      logger.error('confirm email failed', { message: (err as Error)?.message });
      if (!res.headersSent) res.status(502).json({ error: 'The email could not be sent. Check the address and try again.' });
    }
  });

  router.post('/confirm-email', async (req: Request, res: Response) => {
    const ip = getIp(req);
    const claims = readEmailToken(req.body?.token);
    if (!claims || !hasDatabase() || claims.company !== companyId()) return res.status(400).json(GONE);
    try {
      const user = await prisma.user.findUnique({ where: { id: claims.id } });
      // A link asked for before the password changed may be someone else's
      if (!user || user.sessionVersion !== claims.sv) return res.status(400).json(GONE);
      if (user.email === claims.email) return res.json({ ok: true, email: claims.email });
      await prisma.user.update({ where: { id: user.id }, data: { email: claims.email, resetToken: null, resetTokenExpiry: null } });
      await audit(user.username, 'Email Changed', 'Confirmed from an emailed link', ip);
      tell(user.email, 'Your FAMS email was changed', `Hello ${user.name},\n\nFAMS will send password resets for "${user.username}" to a different email from now on.\n\nIf this was not you, ask your FAMS admin for help now.\n\nFAMS`);
      res.json({ ok: true, email: claims.email });
    } catch (err: any) {
      if (err?.code === 'P2002') return res.status(409).json({ error: 'Another user here already has that email', code: 'TAKEN' });
      logger.error('confirm email failed', { message: err?.message });
      res.status(500).json({ error: 'Could not save the email. Try again.' });
    }
  });

  return router;
}
