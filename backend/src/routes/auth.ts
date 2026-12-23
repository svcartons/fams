import { Router, Request, Response } from 'express';
import prisma, { settingKey } from '../db';
import { companyKey, currentCompany, hasDatabase, isMultiCompany } from '../core/tenant';
import { releaseUsername, reserveUsername } from '../core/registry';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { OAuth2Client } from 'google-auth-library';
import { authenticateToken, clearSessionCookie, endAllSessions, forgetSessionNumber, getRequestToken, sessionIsCurrent, setSessionCookie } from '../middleware/authMiddleware';
import { verifySession } from '../core/session';
import { getIp } from '../utils/helpers';
import { LoginLockout } from '../utils/loginLockout';
import { getSettingsMap } from '../utils/settingsCache';
import { sendWebhookNotification } from '../utils/notifications';
import { generateTotpSecret, verifyTotp } from '../utils/totp';
import { ensureKioskTokenSetting } from '../utils/ensureKioskToken';
import { sessionSecret } from '../core/session';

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

/** When the user has MFA enrolled, require a valid TOTP before issuing a session. */
/** Returns false when no MFA response was sent, else why the request was stopped. */
function enforceEnrolledMfa(
  res: Response,
  user: { mfaEnabled?: boolean; mfaSecret?: string | null },
  otp: unknown
): false | 'required' | 'invalid' {
  if (!user.mfaEnabled) return false;
  if (!otp) {
    res.status(401).json({
      error: 'MFA_REQUIRED: Enter your authenticator code',
      code: 'MFA_REQUIRED',
    });
    return 'required';
  }
  if (!user.mfaSecret || !verifyTotp(user.mfaSecret, String(otp))) {
    res.status(401).json({ error: 'Invalid authenticator code', code: 'MFA_INVALID' });
    return 'invalid';
  }
  return false;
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
  const keys = LoginLockout.keysFor(ip, username);

  const lockedMs = loginLockout.lockedForMs(keys);
  if (lockedMs > 0) {
    return res.status(429).json({
      error: `Too many failed attempts. Try again in ${Math.ceil(lockedMs / 60000)} minutes.`,
    });
  }

  const recordFailure = async () => {
    const { maxAttempts, durationMins } = await lockoutSettings();
    const count = loginLockout.recordFailure(keys, maxAttempts, durationMins * 60 * 1000);
    // An unknown username belongs to no company, so there is nobody to alert
    if (hasDatabase()) sendWebhookNotification(
      'notif_login_failed',
      `⚠️ *Failed Login Attempt*\n• Username: \`${username}\`\n• IP Address: \`${ip}\`\n• Attempts: \`${count}/${maxAttempts}\`${count >= maxAttempts ? ' *(LOCKED)*' : ''}`
    ).catch(() => {});
  };

  try {
    if (!username || !password) {
      return res.status(400).json({ error: 'Username and password required' });
    }

    // A username no company has fails exactly like a wrong password
    const user = hasDatabase() ? await prisma.user.findUnique({ where: { username } }) : null;

    // Check if user exists and password is valid (Google-only accounts have no password)
    let isValid = false;
    if (user?.passwordHash) {
      isValid = await bcrypt.compare(password, user.passwordHash);
    }

    if (!isValid) {
      await recordFailure();
      return res.status(401).json({ error: 'Invalid credentials' });
    }

    const mfa = enforceEnrolledMfa(res, user!, otp);
    if (mfa === 'invalid') await recordFailure();
    if (mfa) return;

    loginLockout.clear(keys);
    return await issueAuthResponse(res, user!);
  } catch (err) {
    res.status(500).json({ error: 'Login failed' });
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
  const keys = LoginLockout.keysFor(ip, username);
  const lockedMs = loginLockout.lockedForMs(keys);
  if (lockedMs > 0) {
    return res.status(429).json({ error: `Too many failed attempts. Try again in ${Math.ceil(lockedMs / 60000)} minutes.` });
  }

  try {
    const user = hasDatabase() ? await prisma.user.findUnique({ where: { username } }) : null;
    const isValid = !!user?.passwordHash && (await bcrypt.compare(password, user.passwordHash));
    const fail = async () => {
      const { maxAttempts, durationMins } = await lockoutSettings();
      loginLockout.recordFailure(keys, maxAttempts, durationMins * 60 * 1000);
    };
    if (!isValid) {
      await fail();
      return res.status(401).json({ error: 'Invalid credentials' });
    }
    const mfa = enforceEnrolledMfa(res, user!, otp);
    if (mfa === 'invalid') await fail();
    if (mfa) return;
    if (user!.role !== 'admin') {
      return res.status(403).json({ error: 'Only the company admin can set up a kiosk' });
    }

    loginLockout.clear(keys);
    const token = await ensureKioskTokenSetting();
    await prisma.auditLog.create({
      data: { actor: user!.username, action: 'Kiosk Unlocked', target: 'Kiosk', details: 'Device set up by company sign-in', ipAddress: ip },
    }).catch(() => {});
    return res.json({ token, companyName: currentCompany()?.name });
  } catch (err) {
    return res.status(500).json({ error: 'Kiosk setup failed' });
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

    if (enforceEnrolledMfa(res, user, otp)) return;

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
    // A stolen session alone must not strip two-step sign-in: ask for a current code
    const user = await prisma.user.findUnique({ where: { id: String(authUser.id) } });
    if (!user) return res.status(404).json({ error: 'User not found' });
    if (user.mfaEnabled && user.mfaSecret && !verifyTotp(user.mfaSecret, String(req.body?.otp ?? ''))) {
      return res.status(401).json({ error: 'Invalid authenticator code', code: 'MFA_INVALID' });
    }
    await prisma.user.update({ where: { id: authUser.id }, data: { mfaEnabled: false, mfaSecret: null } });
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
      const validPassword = await bcrypt.compare(currentPassword, user.passwordHash!);
      if (!validPassword) {
        return res.status(401).json({ error: 'Current password incorrect' });
      }
    }

    const salt = await bcrypt.genSalt(10);
    const passwordHash = await bcrypt.hash(newPassword, salt);

    await prisma.user.update({
      where: { id: userId },
      data: {
        passwordHash,
        // Once a local password exists, prefer authProvider local (Google stays linked via googleId)
        ...(isSettingInitialPassword ? { authProvider: 'local' } : {}),
        // Other sessions end; this device gets a fresh one below
        sessionVersion: { increment: 1 },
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

    const salt = await bcrypt.genSalt(10);
    const passwordHash = await bcrypt.hash(password, salt);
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

    const salt = await bcrypt.genSalt(10);
    const passwordHash = await bcrypt.hash(password, salt);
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
      const salt = await bcrypt.genSalt(10);
      updateData.passwordHash = await bcrypt.hash(password, salt);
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

// Self-service security-question recovery is intentionally disabled.
router.post('/forgot-password/init', async (req: Request, res: Response) => {
  res.status(410).json({ error: 'Self-service security-question recovery has been disabled. Contact an administrator.' });
});

// POST /api/auth/forgot-password/verify - Verify answer and reset
router.post('/forgot-password/verify', async (req: Request, res: Response) => {
  res.status(410).json({ error: 'Self-service security-question recovery has been disabled. Contact an administrator.' });
});

export default router;
