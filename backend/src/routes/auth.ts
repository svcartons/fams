import { Router, Request, Response } from 'express';
import prisma, { settingKey } from '../db';
import { companyKey, currentCompany, hasDatabase, isMultiCompany } from '../core/tenant';
import { releaseUsername, reserveUsername } from '../core/registry';
import jwt from 'jsonwebtoken';
import { OAuth2Client } from 'google-auth-library';
import { authenticateToken, clearSessionCookie, endAllSessions, forgetSessionNumber, getRequestToken, sessionIsCurrent, setSessionCookie, twoStepRequired } from '../middleware/authMiddleware';
import { verifySession } from '../core/session';
import { getIp } from '../utils/helpers';
import { guessDelayMs, LoginLockout } from '../utils/loginLockout';
import { hashPassword, needsStrongerHash, passwordMatches } from '../utils/passwords';
import { getSettingsMap } from '../utils/settingsCache';
import { sendWebhookNotification } from '../utils/notifications';
import { generateTotpSecret, verifyTotp } from '../utils/totp';
import { ensureKioskTokenSetting } from '../utils/ensureKioskToken';
import { sessionSecret } from '../core/session';

import { recoveryRoutes } from '../modules/recovery';
import { signupOpen } from './signup';
const router = Router();
const GOOGLE_CLIENT_ID = (process.env.GOOGLE_CLIENT_ID || '').trim();
const ADMIN_GOOGLE_EMAILS = new Set(
  (process.env.ADMIN_GOOGLE_EMAIL || 'cvjayanth005@gmail.com')
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean)
);
const googleClient = GOOGLE_CLIENT_ID ? new OAuth2Client(GOOGLE_CLIENT_ID) : null;

type AuthUserPayload = {
  id: string;
  username: string;
  name: string;
  role: string;
  avatarUrl: string | null;
  hasSeenOnboarding: boolean;
  email?: string | null;
  passwordHash?: string | null;
  authProvider?: string | null;
  mfaEnabled?: boolean;
  mfaSecret?: string | null;
  sessionVersion?: number;
};

async function isOrgMfaEnabled(): Promise<boolean> {
  try {
    const setting = await prisma.systemSetting.findUnique({ where: settingKey('sec_mfa_enabled') });
    return setting?.value === 'true';
  } catch {
    return false;
  }
}

/** When the user has MFA enrolled, a valid code is needed before a session. False when all is well. */
function checkEnrolledMfa(user: { mfaEnabled?: boolean; mfaSecret?: string | null }, otp: unknown): false | 'required' | 'invalid' {
  if (!user.mfaEnabled) return false;
  if (!otp) return 'required';
  return user.mfaSecret && verifyTotp(user.mfaSecret, String(otp)) ? false : 'invalid';
}

function refuseMfa(res: Response, why: 'required' | 'invalid') {
  return res.status(401).json(
    why === 'required'
      ? { error: 'MFA_REQUIRED: Enter your authenticator code', code: 'MFA_REQUIRED' }
      : { error: 'Invalid authenticator code', code: 'MFA_INVALID' }
  );
}

/** Signs a session for the user and sets its cookie. */
async function startSession(res: Response, user: AuthUserPayload): Promise<string> {
  const jwtExpirySetting = await prisma.systemSetting.findUnique({ where: settingKey('sec_jwt_expiry') });
  // An admin types this: anything unusable means the default, and 30 days is the most
  const configured = Math.floor(Number(jwtExpirySetting?.value));
  const jwtExpiryMins = configured > 0 ? Math.min(configured, 30 * 24 * 60) : 480;

  const token = jwt.sign(
    {
      id: user.id, username: user.username, role: user.role, type: 'user',
      sv: user.sessionVersion ?? 0,
      ...(currentCompany() && { company: currentCompany()!.id }),
    },
    sessionSecret(),
    { expiresIn: `${jwtExpiryMins}m` }
  );

  setSessionCookie(res, token);
  return token;
}

async function issueAuthResponse(res: Response, user: AuthUserPayload) {
  const token = await startSession(res, user);

  const orgMfa = await isOrgMfaEnabled();
  const privileged = ['admin', 'hr', 'supervisor'].includes(user.role);
  const mfaEnrollmentSuggested = orgMfa && privileged && !user.mfaEnabled;

  return res.json({
    token,
    user: {
      id: user.id,
      username: user.username,
      email: user.email ?? null,
      name: user.name,
      role: user.role,
      avatarUrl: user.avatarUrl,
      hasSeenOnboarding: user.hasSeenOnboarding,
      hasPassword: !!user.passwordHash,
      authProvider: user.authProvider || 'local',
      mfaEnabled: !!user.mfaEnabled,
      mfaEnrollmentSuggested,
      companyName: currentCompany()?.name,
    },
  });
}

// Usernames are shared by all companies, so "taken" answers are limited: they name other people's
const taken = new Map<number, { count: number; resetAt: number }>();
const tooManyTaken = (now = Date.now()) => {
  const window = taken.get(companyKey());
  return !!window && now < window.resetAt && window.count >= 10;
};
const countTaken = (now = Date.now()) => {
  const window = taken.get(companyKey());
  if (!window || now >= window.resetAt) taken.set(companyKey(), { count: 1, resetAt: now + 60 * 60 * 1000 });
  else window.count += 1;
};

// Brute-force protection for password sign-in (per address and per account)
const loginLockout = new LoginLockout();
const intervalKey = 'loginAttemptsInterval';

export function stopLoginAttemptPruner(): void {
  const interval = (global as any)[intervalKey] as ReturnType<typeof setInterval> | undefined;
  if (interval) {
    clearInterval(interval);
    delete (global as any)[intervalKey];
  }
}

stopLoginAttemptPruner();
(global as any)[intervalKey] = setInterval(() => loginLockout.prune(), 60 * 60 * 1000);

async function lockoutSettings(): Promise<{ maxAttempts: number; durationMins: number }> {
  try {
    const settings = await getSettingsMap();
    return {
      maxAttempts: Math.max(1, Number(settings.sec_lockout_attempts) || 5),
      durationMins: Math.max(1, Number(settings.sec_lockout_duration) || 15),
    };
  } catch {
    return { maxAttempts: 5, durationMins: 15 };
  }
}

/**
 * Every guess at a password or a code goes through here: counted per account, refused once
 * locked, and answered more slowly each time it is wrong. Returns null after refusing.
 */
async function startGuess(res: Response, keys: string[]) {
  const { maxAttempts, durationMins } = await lockoutSettings();
  if (!loginLockout.start(keys, maxAttempts)) {
    const lockedMs = loginLockout.lockedForMs(keys);
    res.status(429).json({
      error: lockedMs > 0
        ? `Too many failed attempts. Try again in ${Math.ceil(lockedMs / 60000)} minutes.`
        : 'Too many attempts at once. Try again in a moment.',
    });
    return null;
  }
  let held = true;
  const finish = () => {
    if (held) loginLockout.finish(keys);
    held = false;
  };
  return {
    wrong: async (): Promise<{ count: number; maxAttempts: number }> => {
      const count = loginLockout.recordFailure(keys, maxAttempts, durationMins * 60 * 1000);
      // Now it counts as a failure, so it must not also count as being checked during the wait
      finish();
      await new Promise((resolve) => setTimeout(resolve, guessDelayMs(count)));
      return { count, maxAttempts };
    },
    right: () => loginLockout.clear(keys),
    finish,
  };
}

/** Someone already signed in, proving who they are again. Kept apart from sign-in, so it cannot lock them out of that. */
const confirmKeys = (userId: unknown) => [`confirm:${String(userId)}`];

/** Passwords stored at a lower cost are stored again at today's, the next time they are typed. */
async function strengthenHash(user: { id: string; passwordHash: string | null }, password: string): Promise<void> {
  if (!user.passwordHash || !needsStrongerHash(user.passwordHash)) return;
  try {
    // Only if it is still the same password: it may have been changed meanwhile
    await prisma.user.updateMany({
      where: { id: user.id, passwordHash: user.passwordHash },
      data: { passwordHash: await hashPassword(password) },
    });
  } catch (err) {
    console.error('[Password Upgrade]', (err as Error)?.message);
  }
}

// Helper for basic URL sanitization
const isValidUrl = (url?: string) => {
  if (!url || url.trim() === '') return true;
  // Basic check for http/https prefix
  return /^https?:\/\/.+/i.test(url.trim());
};

const validatePasswordLength = async (password: string): Promise<{ isValid: boolean, minLen: number }> => {
  try {
    const setting = await prisma.systemSetting.findUnique({ where: settingKey('sec_password_min_len') });
    const minLen = setting ? Number(setting.value) : 12;
    return { isValid: password.length >= minLen, minLen };
  } catch (e) {
    return { isValid: password.length >= 12, minLen: 12 };
  }
};

// POST /api/auth/login
router.post('/login', async (req: Request, res: Response) => {
  const ip = getIp(req);
  const { username, password, otp } = req.body || {};
  if (typeof username !== 'string' || typeof password !== 'string' || !username || !password) {
    return res.status(400).json({ error: 'Username and password required' });
  }

  const guess = await startGuess(res, LoginLockout.keysFor(ip, username));
  if (!guess) return;
  const wrong = async () => {
    const { count, maxAttempts } = await guess.wrong();
    // An unknown username belongs to no company, so there is nobody to alert
    if (hasDatabase()) sendWebhookNotification(
      'notif_login_failed',
      `⚠️ *Failed Login Attempt*\n• Username: \`${username}\`\n• IP Address: \`${ip}\`\n• Attempts: \`${count}/${maxAttempts}\`${count >= maxAttempts ? ' *(LOCKED)*' : ''}`
    ).catch(() => {});
  };

  try {
    // A username no company has fails exactly like a wrong password
    const user = hasDatabase() ? await prisma.user.findUnique({ where: { username } }) : null;
    if (!(await passwordMatches(password, user?.passwordHash))) {
      await wrong();
      return res.status(401).json({ error: 'Invalid credentials' });
    }

    const mfa = checkEnrolledMfa(user!, otp);
    if (mfa === 'invalid') await wrong();
    if (mfa) return refuseMfa(res, mfa);

    guess.right();
    await strengthenHash(user!, password);
    return await issueAuthResponse(res, user!);
  } catch (err) {
    res.status(500).json({ error: 'Login failed' });
  } finally {
    guess.finish();
  }
});

// POST /api/auth/kiosk-unlock — set up a gate tablet with the company account.
// Returns the device token only, so the tablet never holds a signed-in session.
router.post('/kiosk-unlock', async (req: Request, res: Response) => {
  const ip = getIp(req);
  const { username, password, otp } = req.body || {};
  if (typeof username !== 'string' || typeof password !== 'string' || !username || !password) {
    return res.status(400).json({ error: 'Username and password required' });
  }
  const guess = await startGuess(res, LoginLockout.keysFor(ip, username));
  if (!guess) return;

  try {
    const user = hasDatabase() ? await prisma.user.findUnique({ where: { username } }) : null;
    if (!(await passwordMatches(password, user?.passwordHash))) {
      await guess.wrong();
      return res.status(401).json({ error: 'Invalid credentials' });
    }
    const mfa = checkEnrolledMfa(user!, otp);
    if (mfa === 'invalid') await guess.wrong();
    if (mfa) return refuseMfa(res, mfa);
    if (user!.role !== 'admin') {
      return res.status(403).json({ error: 'Only the company admin can set up a kiosk' });
    }

    guess.right();
    const token = await ensureKioskTokenSetting();
    await prisma.auditLog.create({
      data: { actor: user!.username, action: 'Kiosk Unlocked', target: 'Kiosk', details: 'Device set up by company sign-in', ipAddress: ip },
    }).catch(() => {});
    return res.json({ token, companyName: currentCompany()?.name });
  } catch (err) {
    return res.status(500).json({ error: 'Kiosk setup failed' });
  } finally {
    guess.finish();
  }
});

// Public, deliberately narrow auth display configuration.
router.get('/config', async (_req: Request, res: Response) => {
  const siteName = (process.env.FAMS_SITE_NAME || '').trim();
  res.json({
    multiCompany: isMultiCompany(),
    signupOpen: await signupOpen(),
    googleEnabled: Boolean(GOOGLE_CLIENT_ID),
    googleClientId: GOOGLE_CLIENT_ID || null,
    siteName: siteName || null,
  });
});

router.get('/google-client-id', (_req: Request, res: Response) => {
  res.json({ clientId: GOOGLE_CLIENT_ID || null });
});

// POST /api/auth/google — Google Identity Services ID token login
router.post('/google', async (req: Request, res: Response) => {
  try {
    if (!googleClient || !GOOGLE_CLIENT_ID) {
      return res.status(503).json({
        error: 'Google Sign-In not configured. Add GOOGLE_CLIENT_ID to backend/.env',
      });
    }

    const { credential, otp } = req.body || {};
    if (!credential || typeof credential !== 'string') {
      return res.status(400).json({ error: 'Google credential required' });
    }

    const ticket = await googleClient.verifyIdToken({
      idToken: credential,
      audience: GOOGLE_CLIENT_ID,
    });
    const payload = ticket.getPayload();
    if (!payload?.sub || !payload.email) {
      return res.status(401).json({ error: 'Invalid Google token' });
    }
    if (payload.email_verified !== true) {
      return res.status(403).json({ error: 'Google email is not verified' });
    }

    const email = payload.email.toLowerCase();
    const googleId = payload.sub;
    const displayName = payload.name || email.split('@')[0];
    const picture = payload.picture || null;
    const isAdminEmail = ADMIN_GOOGLE_EMAILS.has(email);

    let user = await prisma.user.findFirst({
      where: {
        OR: [{ googleId }, { email }],
      },
    });

    if (isAdminEmail) {
      // Prefer linking an existing admin with no Google id and matching/empty email
      // so the first designated Google admin is not duplicated — never claim another admin.
      if (!user) {
        const unlinkableAdmin = await prisma.user.findFirst({
          where: {
            role: 'admin',
            googleId: null,
            OR: [{ email: null }, { email }],
          },
          orderBy: { createdAt: 'asc' },
        });
        if (unlinkableAdmin) {
          user = unlinkableAdmin;
        }
      }

      if (user) {
        // Link Google without wiping an existing local password — admins may use either.
        user = await prisma.user.update({
          where: { id: user.id },
          data: {
            email,
            googleId,
            name: displayName || user.name,
            role: 'admin',
            authProvider: user.passwordHash ? 'local' : 'google',
            avatarUrl: picture || user.avatarUrl,
          },
        });
      } else {
        const baseUsername = email.split('@')[0].replace(/[^a-zA-Z0-9._-]/g, '') || 'admin';
        let username = baseUsername;
        let n = 0;
        while ((await prisma.user.findUnique({ where: { username } })) || !(await reserveUsername(username))) {
          n += 1;
          username = `${baseUsername}${n}`;
        }
        user = await prisma.user.create({
          data: {
            username,
            email,
            googleId,
            name: displayName,
            role: 'admin',
            authProvider: 'google',
            avatarUrl: picture,
            passwordHash: null,
          },
        });
      }
    } else if (user) {
      // Existing local user linking Google for the same email
      user = await prisma.user.update({
        where: { id: user.id },
        data: {
          googleId,
          authProvider: user.authProvider === 'local' ? 'local' : 'google',
          avatarUrl: picture || user.avatarUrl,
          name: displayName || user.name,
        },
      });
    } else {
      return res.status(403).json({ error: 'This Google account is not authorized for FAMS' });
    }

    const guess = await startGuess(res, confirmKeys(user.id));
    if (!guess) return;
    try {
      const mfa = checkEnrolledMfa(user, otp);
      if (mfa === 'invalid') await guess.wrong();
      if (mfa) return refuseMfa(res, mfa);
      guess.right();
    } finally {
      guess.finish();
    }

    return await issueAuthResponse(res, user);
  } catch (err: any) {
    console.error('[Google Auth]', err?.message || err);
    return res.status(401).json({ error: 'Google Sign-In failed' });
  }
});

// POST /api/auth/kiosk-google — unlock a phone/PWA kiosk with an authorized Google admin.
// Returns the shared device token only (no admin browser session).
router.post('/kiosk-google', async (req: Request, res: Response) => {
  try {
    if (!googleClient || !GOOGLE_CLIENT_ID) {
      return res.status(503).json({
        error: 'Google Sign-In not configured. Add GOOGLE_CLIENT_ID to the backend environment.',
      });
    }

    const { credential } = req.body || {};
    if (!credential || typeof credential !== 'string') {
      return res.status(400).json({ error: 'Google credential required' });
    }

    const ticket = await googleClient.verifyIdToken({
      idToken: credential,
      audience: GOOGLE_CLIENT_ID,
    });
    const payload = ticket.getPayload();
    if (!payload?.sub || !payload.email) {
      return res.status(401).json({ error: 'Invalid Google token' });
    }
    if (payload.email_verified !== true) {
      return res.status(403).json({ error: 'Google email is not verified' });
    }

    const email = payload.email.toLowerCase();
    const googleId = payload.sub;
    const isAdminEmail = ADMIN_GOOGLE_EMAILS.has(email);

    const user = await prisma.user.findFirst({
      where: {
        OR: [{ googleId }, { email }],
      },
      select: { id: true, username: true, role: true, email: true },
    });

    const authorized = isAdminEmail || user?.role === 'admin';
    if (!authorized) {
      await prisma.auditLog.create({
        data: {
          actor: email,
          action: 'Kiosk Unlock Denied',
          target: 'Kiosk',
          details: 'Unauthorized Google account attempted to unlock kiosk',
          ipAddress: getIp(req),
        },
      }).catch(() => {});
      return res.status(403).json({
        error: 'This Google account is not authorized to unlock the kiosk',
      });
    }

    const token = await ensureKioskTokenSetting();

    await prisma.auditLog.create({
      data: {
        actor: user?.username || email,
        action: 'Kiosk Unlocked via Google',
        target: 'Kiosk',
        details: `Device unlocked by ${email}`,
        ipAddress: getIp(req),
      },
    }).catch(() => {});

    return res.json({ token });
  } catch (err: any) {
    console.error('[Kiosk Google]', err?.message || err);
    return res.status(401).json({ error: 'Google Sign-In failed' });
  }
});

router.post('/logout', async (req: Request, res: Response) => {
  // Ends this user's sessions everywhere, so a copied token stops working too
  const token = getRequestToken(req);
  if (token && hasDatabase()) {
    try {
      const claims = verifySession(token);
      if (typeof claims.id === 'string' && (await sessionIsCurrent(claims as { id?: unknown; sv?: unknown }))) await endAllSessions(claims.id);
    } catch {
      /* expired or not a user session: nothing to end */
    }
  }
  clearSessionCookie(res);
  res.json({ message: 'Signed out' });
});

router.get('/session', authenticateToken, async (req: Request, res: Response) => {
  const authUser = (req as any).user;
  if (authUser?.authType === 'terminal') {
    return res.status(403).json({ error: 'Interactive user session required' });
  }
  const [user, orgMfa] = await Promise.all([prisma.user.findUnique({
    where: { id: authUser.id },
    select: {
      id: true,
      email: true,
      username: true,
      name: true,
      role: true,
      avatarUrl: true,
      hasSeenOnboarding: true,
      passwordHash: true,
      authProvider: true,
      mfaEnabled: true,
      worker: { select: { isActive: true } },
    },
  }), isOrgMfaEnabled()]);
  if (!user) return res.status(401).json({ error: 'Session user not found' });
  if (user.worker && !user.worker.isActive) {
    return res.status(401).json({ error: 'Session user is no longer active' });
  }
  const privileged = ['admin', 'hr', 'supervisor'].includes(user.role);
  res.json({
    user: {
      id: user.id,
      username: user.username,
      email: user.email ?? null,
      name: user.name,
      role: user.role,
      avatarUrl: user.avatarUrl,
      hasSeenOnboarding: user.hasSeenOnboarding,
      hasPassword: !!user.passwordHash,
      authProvider: user.authProvider || 'local',
      mfaEnabled: user.mfaEnabled,
      mfaEnrollmentSuggested: orgMfa && privileged && !user.mfaEnabled,
      companyName: currentCompany()?.name,
    },
  });
});

router.post('/mfa/setup', authenticateToken, async (req: Request, res: Response) => {
  try {
    const authUser = (req as any).user;
    if (!['admin', 'hr', 'supervisor'].includes(authUser?.role)) {
      return res.status(403).json({ error: 'MFA setup requires a privileged user' });
    }
    // Starting again replaces the secret and switches two-step off, so it needs the code first
    const current = await prisma.user.findUnique({ where: { id: authUser.id }, select: { mfaEnabled: true } });
    if (current?.mfaEnabled) {
      return res.status(409).json({ error: 'Two-step sign-in is already on. Turn it off first.' });
    }
    const secret = generateTotpSecret();
    await prisma.user.update({ where: { id: authUser.id }, data: { mfaSecret: secret, mfaEnabled: false } });
    const issuer = encodeURIComponent('FAMS');
    const account = encodeURIComponent(authUser.username);
    res.json({ secret, otpauthUrl: `otpauth://totp/${issuer}:${account}?secret=${secret}&issuer=${issuer}` });
  } catch (err) {
    if (!res.headersSent) res.status(500).json({ error: 'Could not change two-step sign-in' });
  }
});

router.post('/mfa/enable', authenticateToken, async (req: Request, res: Response) => {
  try {
    const authUser = (req as any).user;
    const user = await prisma.user.findUnique({ where: { id: authUser.id } });
    if (!user?.mfaSecret || !verifyTotp(user.mfaSecret, String(req.body.otp || ''))) {
      return res.status(400).json({ error: 'Invalid authenticator code' });
    }
    await prisma.user.update({ where: { id: authUser.id }, data: { mfaEnabled: true } });
    forgetSessionNumber(String(authUser.id));
    res.json({ message: 'MFA enabled' });
  } catch (err) {
    if (!res.headersSent) res.status(500).json({ error: 'Could not change two-step sign-in' });
  }
});

router.post('/mfa/disable', authenticateToken, async (req: Request, res: Response) => {
  try {
    const authUser = (req as any).user;
    // Users may disable their own MFA; admins may disable any (currently self-only endpoint).
    if (!authUser?.id) return res.status(401).json({ error: 'Access token required' });
    if (await twoStepRequired()) {
      return res.status(409).json({ error: 'Your company requires two-step sign-in, so it cannot be turned off. An admin can change this in Settings.' });
    }
    // A stolen session alone must not strip two-step sign-in: ask for a current code
    const user = await prisma.user.findUnique({ where: { id: String(authUser.id) } });
    if (!user) return res.status(404).json({ error: 'User not found' });
    if (user.mfaEnabled && user.mfaSecret) {
      const guess = await startGuess(res, confirmKeys(user.id));
      if (!guess) return;
      try {
        if (!verifyTotp(user.mfaSecret, String(req.body?.otp ?? ''))) {
          await guess.wrong();
          return refuseMfa(res, 'invalid');
        }
        guess.right();
      } finally {
        guess.finish();
      }
    }
    await prisma.user.update({ where: { id: authUser.id }, data: { mfaEnabled: false, mfaSecret: null } });
    forgetSessionNumber(String(authUser.id));
    res.json({ message: 'MFA disabled' });
  } catch (err) {
    if (!res.headersSent) res.status(500).json({ error: 'Could not change two-step sign-in' });
  }
});

// POST /api/auth/change-password - Self-service password change / set
// Google-only accounts (passwordHash null) may SET a password without currentPassword.
router.post('/change-password', authenticateToken, async (req: Request, res: Response) => {
  try {
    const { currentPassword, newPassword } = req.body || {};
    const authUser = (req as any).user;
    if (authUser?.authType === 'terminal') {
      return res.status(403).json({ error: 'Interactive user session required' });
    }
    const userId = authUser?.id;
    if (!userId) {
      return res.status(401).json({ error: 'Access token required' });
    }

    if (!newPassword || typeof newPassword !== 'string') {
      return res.status(400).json({ error: 'New password required' });
    }

    const { isValid, minLen } = await validatePasswordLength(newPassword);
    if (!isValid) {
      return res.status(400).json({ error: `Password must be at least ${minLen} characters long` });
    }

    const user = await prisma.user.findUnique({ where: { id: String(userId) } });
    if (!user) return res.status(404).json({ error: 'User not found' });

    const isSettingInitialPassword = !user.passwordHash;
    if (!isSettingInitialPassword) {
      if (!currentPassword || typeof currentPassword !== 'string') {
        return res.status(400).json({ error: 'Current password required' });
      }
      const guess = await startGuess(res, confirmKeys(user.id));
      if (!guess) return;
      try {
        if (!(await passwordMatches(currentPassword, user.passwordHash))) {
          await guess.wrong();
          return res.status(401).json({ error: 'Current password incorrect' });
        }
        guess.right();
      } finally {
        guess.finish();
      }
      if (newPassword === currentPassword) {
        return res.status(400).json({ error: 'That is your old password. Choose a different one.' });
      }
    }

    const passwordHash = await hashPassword(newPassword);

    await prisma.user.update({
      where: { id: userId },
      data: {
        passwordHash,
        // Once a local password exists, prefer authProvider local (Google stays linked via googleId)
        ...(isSettingInitialPassword ? { authProvider: 'local' } : {}),
        // Other sessions end; this device gets a fresh one below. So does any reset link still in an inbox
        sessionVersion: { increment: 1 },
        resetToken: null,
        resetTokenExpiry: null,
      },
    });
    forgetSessionNumber(String(userId));
    const updated = await prisma.user.findUnique({ where: { id: userId } });
    const token = updated ? await startSession(res, updated) : undefined;

    // Audit Log
    await prisma.auditLog.create({
      data: {
        actor: user.username,
        action: isSettingInitialPassword ? 'Password Set' : 'Password Changed',
        target: 'Self',
        details: isSettingInitialPassword
          ? 'User set a local password (Google account)'
          : 'User updated their own password',
        ipAddress: getIp(req),
      },
    });

    res.json({
      message: isSettingInitialPassword
        ? 'Password set successfully. You can now sign in with username and password.'
        : 'Password updated successfully',
      hasPassword: true,
      token,
    });
  } catch (err) {
    console.error('[change-password]', err);
    res.status(500).json({ error: 'Failed to change password' });
  }
});

// POST /api/auth/onboarding-complete
router.post('/onboarding-complete', authenticateToken, async (req: Request, res: Response) => {
  try {
    const userId = (req as any).user.id;
    await prisma.user.update({
      where: { id: userId },
      data: { hasSeenOnboarding: true },
    });
    res.json({ message: 'Onboarding marked as completed' });
  } catch (err) {
    res.status(500).json({ error: 'Failed to complete onboarding' });
  }
});

// POST /api/auth/setup - Creates an initial admin if no users exist
router.post('/setup', async (req: Request, res: Response) => {
  // With several companies, accounts are created by the owner's command
  if (isMultiCompany()) return res.status(403).json({ error: 'Setup already completed' });
  try {
    const count = await prisma.user.count();
    if (count > 0) {
      return res.status(403).json({ error: 'Setup already completed' });
    }

    const { username, password, name, email } = req.body;
    if (!username || !password) {
      return res.status(400).json({ error: 'Username and password required' });
    }

    const { isValid, minLen } = await validatePasswordLength(password);
    if (!isValid) {
      return res.status(400).json({ error: `Password must be at least ${minLen} characters long` });
    }

    const passwordHash = await hashPassword(password);
    // Sign-in finds the company by username, so the login list always matches the users
    await reserveUsername(username);
    const user = await prisma.user.create({
      data: {
        username,
        passwordHash,
        email,
        name: name || 'System Admin',
        role: 'admin',
      },
    });

    res.json({ message: 'Admin user created successfully', user: { username: user.username, role: user.role } });
  } catch (err) {
    res.status(500).json({ error: 'Setup failed' });
  }
});

// GET /api/auth/users - List all users (Admin Only)
router.get('/users', authenticateToken, async (req: Request, res: Response) => {
  if ((req as any).user?.role !== 'admin') {
    return res.status(403).json({ error: 'Admin access required' });
  }
  try {
    const users = await prisma.user.findMany({
      select: { id: true, username: true, name: true, role: true, avatarUrl: true, createdAt: true }
    });
    res.json(users);
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch users' });
  }
});

// POST /api/auth/users - Create new user (Admin Only)
router.post('/users', authenticateToken, async (req: Request, res: Response) => {
  if ((req as any).user?.role !== 'admin') {
    return res.status(403).json({ error: 'Admin access required' });
  }
  try {
    const { username, password, name, role, avatarUrl, email, workerId } = req.body;
    if (!username || !password || !name || !role) {
      return res.status(400).json({ error: 'Missing required fields' });
    }

    const { isValid, minLen } = await validatePasswordLength(password);
    if (!isValid) {
      return res.status(400).json({ error: `Password must be at least ${minLen} characters long` });
    }

    if (!isValidUrl(avatarUrl)) {
      return res.status(400).json({ error: 'Invalid avatar URL. Must start with http:// or https://' });
    }

    const passwordHash = await hashPassword(password);
    if (tooManyTaken()) {
      return res.status(429).json({ error: 'Too many taken usernames. Try again in an hour.' });
    }
    if (!(await reserveUsername(username))) {
      countTaken();
      return res.status(409).json({ error: 'Username already exists. Try another, such as name.company' });
    }
    let user;
    try {
      user = await prisma.user.create({
        data: { username, passwordHash, name, role, avatarUrl, email, workerId: workerId || null },
      });
    } catch (err) {
      // Give the name back unless this company already had it
      if (!(await prisma.user.findFirst({ where: { username: { equals: username, mode: 'insensitive' } } }))) {
        await releaseUsername(username);
      }
      throw err;
    }

    // Audit Log
    await prisma.auditLog.create({
      data: {
        actor: (req as any).user?.username || 'Admin',
        action: 'User Created',
        target: `${user.username} (${user.role})`,
        details: `Account created for ${user.name}`,
        ipAddress: getIp(req),
      },
    });

    res.status(201).json({ 
      message: 'User created successfully', 
      user: { username: user.username, role: user.role } 
    });
  } catch (err: any) {
    if (err.code === 'P2002') {
      // Only this company's emails are checked, so saying so reveals nothing of another's
      const emailTaken = String(err.meta?.target ?? '').includes('email');
      return res.status(409).json({ error: emailTaken ? 'Another user here already has that email' : 'Username already exists' });
    }
    res.status(500).json({ error: 'Failed to create user' });
  }
});

// PUT /api/auth/users/:id - Update user (Admin Only)
router.put('/users/:id', authenticateToken, async (req: Request, res: Response) => {
  if ((req as any).user?.role !== 'admin') {
    return res.status(403).json({ error: 'Admin access required' });
  }
  try {
    const { name, role, avatarUrl, password } = req.body;
    
    if (password && password.trim() !== '') {
      const { isValid, minLen } = await validatePasswordLength(password);
      if (!isValid) {
        return res.status(400).json({ error: `Password must be at least ${minLen} characters long` });
      }
    }

    if (!isValidUrl(avatarUrl)) {
      return res.status(400).json({ error: 'Invalid avatar URL. Must start with http:// or https://' });
    }
    
    let updateData: any = { name, role, avatarUrl };
    if (password && password.trim() !== '') {
      Object.assign(updateData, { passwordHash: await hashPassword(password), resetToken: null, resetTokenExpiry: null });
    }
    // A new password or role ends the sessions made under the old one
    const before = await prisma.user.findUnique({ where: { id: String(req.params.id) }, select: { role: true } });
    if (updateData.passwordHash || (role !== undefined && before && role !== before.role)) {
      updateData.sessionVersion = { increment: 1 };
    }

    const user = await prisma.user.update({
      where: { id: String(req.params.id) },
      data: updateData,
    });
    if (updateData.sessionVersion) forgetSessionNumber(String(req.params.id));
    // Whoever needed a new password has usually been locked out by wrong guesses
    if (updateData.passwordHash) loginLockout.clear(LoginLockout.keysFor('', user.username));

    // Audit Log
    await prisma.auditLog.create({
      data: {
        actor: (req as any).user?.username || 'Admin',
        action: 'User Updated',
        target: user.username,
        details: `Profile updated for ${user.name} (${user.role})`,
        ipAddress: getIp(req),
      },
    });

    res.json({ message: 'User updated successfully' });
  } catch (err) {
    res.status(500).json({ error: 'Failed to update user' });
  }
});

// DELETE /api/auth/users/:id - Delete user (Admin Only)
router.delete('/users/:id', authenticateToken, async (req: Request, res: Response) => {
  if ((req as any).user?.role !== 'admin') {
    return res.status(403).json({ error: 'Admin access required' });
  }
  
  // Prevent deleting self
  if ((req as any).user?.id === req.params.id) {
    return res.status(400).json({ error: 'You cannot delete your own account' });
  }

  try {
    const user = await prisma.user.findUnique({ where: { id: String(req.params.id) } });
    if (!user) return res.status(404).json({ error: 'User not found' });

    await prisma.user.delete({ where: { id: String(req.params.id) } });
    forgetSessionNumber(String(req.params.id));
    await releaseUsername(user.username);

    // Audit Log
    await prisma.auditLog.create({
      data: {
        actor: (req as any).user?.username || 'Admin',
        action: 'User Deleted',
        target: user.username,
        details: `Account removed for ${user.name}`,
        ipAddress: getIp(req),
      },
    });

    res.json({ message: 'User deleted successfully' });
  } catch (err) {
    res.status(500).json({ error: 'Failed to delete user' });
  }
});

router.use(recoveryRoutes({
  startGuess,
  confirmKeys,
  unlock: (ip, username) => loginLockout.clear(LoginLockout.keysFor(ip, username)),
  passwordLength: validatePasswordLength,
}));

export default router;
