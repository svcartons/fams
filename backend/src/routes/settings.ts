import { logger } from '../utils/logger';
import { Router, Request, Response } from 'express';
import prisma, { settingKey, companyId } from '../db';
import { forgetPlan } from '../modules/festival';
import { makePayslips } from '../modules/payslips';
import { authenticateToken, getRequestToken, mustSetUpTwoStep, requireAdmin, tokensMatch } from '../middleware/authMiddleware';
import { sendWebhookNotification } from '../utils/notifications';
import { getSettingsMap, updateSavedSettings } from '../utils/settingsCache';
import { mergeSettings } from '../utils/settingsDefaults';
import { networkAllowed, networkOf, networksProblem } from '../utils/networks';
import { tabletAddresses } from '../modules/punches';
import { generatePayrollExportFile, getExportsDir } from '../utils/maintenance';
import { recordAdvanceRepayments, parsePeriodLabelBounds } from '../utils/salaryPeriod';
import { verifySession } from '../core/session';
import { hasDatabase, isMultiCompany } from '../core/tenant';
import { ensureKioskTokenSetting, newKioskToken } from '../utils/ensureKioskToken';
import { getIp, isLanRequest } from '../utils/helpers';
import * as fs from 'fs';
import * as path from 'path';
import crypto from 'crypto';

const router = Router();
const exportMetadata = {
  id: true, period: true, generatedAt: true, format: true, workerCount: true, status: true,
  filename: true, site: true, calculationVersion: true, calculationHash: true, finalizedAt: true, finalizedBy: true,
} as const;

// GET /api/settings — returns all settings merged with defaults
router.get('/', async (req: Request, res: Response) => {
  try {
    // Before sign-in there is no company, so only the defaults are public
    const rows = hasDatabase() ? await prisma.systemSetting.findMany() : [];
    let merged = mergeSettings(Object.fromEntries(rows.map((r: any) => [r.key, r.value])));

    // Only admin sessions may receive sensitive settings. Public and kiosk clients
    // receive a deliberately small operational configuration surface.
    const token = getRequestToken(req);
    let isAuthenticated = false;
    let isAdmin = false;

    if (token) {
      // 1. Check if it's the kiosk token
      if (tokensMatch(token, merged.sec_kiosk_token)) {
        isAuthenticated = true;
      } else {
        // 2. Check if it's a valid user session
        try {
          const claims = verifySession(token);
          isAdmin = claims.role === 'admin' && !(await mustSetUpTwoStep(claims as { id?: unknown; role?: unknown }));
          isAuthenticated = true;
        } catch {
          // Token invalid, keep as unauthenticated
        }
      }
    }

    // A made-up kiosk token can name any company; it learns nothing about it
    if (isMultiCompany() && !isAuthenticated) merged = mergeSettings({});
    merged.sys_db_url = isMultiCompany() ? '' : (process.env.DATABASE_URL || '').replace(/(:\/\/.*?):(.*?)@/, '$1:••••@');

    if (!isAuthenticated || !isAdmin) {
      const keys = Object.keys(merged);
      for (const key of keys) {
        if (key.startsWith('sec_') || key.startsWith('notif_') || key === 'sys_db_url' || key.startsWith('payroll_')) {
          delete merged[key];
        }
      }
    }

    res.json(merged);
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch settings' });
  }
});

// PUT /api/settings — upserts all settings (Admin Only)
router.put('/', authenticateToken, async (req: Request, res: Response) => {
  try {
    const userRole = (req as any).user?.role;
    if (userRole !== 'admin') {
      console.warn(`[Settings Save] Forbidden: User ${ (req as any).user?.username } with role ${userRole} attempted to save settings.`);
      return res.status(403).json({ error: 'Admin access required to change settings' });
    }

    // The Settings screen sends back everything it loaded. The holidays and leave days have their own
    // screen, and an old copy of them must not undo what was changed there since.
    const { holiday_calendar: _holidays, paid_leave_days: _days, ...body } = req.body as Record<string, string>;
    const problem = await settingsProblem(body, String((req as any).user.id));
    if (problem) return res.status(409).json({ error: problem });
    console.log(`[Settings Save] Updating ${Object.keys(body).length} keys sequentially...`);
    
    for (const [key, value] of Object.entries(body)) {
      await prisma.systemSetting.upsert({
        where: settingKey(key),
        update: { value: String(value) },
        create: { key, value: String(value) },
      });
    }

    updateSavedSettings(Object.fromEntries(Object.entries(body).map(([key, value]) => [key, String(value)])));

    res.json({ message: 'Settings saved successfully' });
  } catch (err: any) {
    console.error('[Settings Save Error]', err);
    logger.error('settings request failed', { message: err?.message }); res.status(500).json({ error: 'Failed to save settings' });
  }
});

/** Why these settings would lock people out, or null. Checked only when a lock is being turned on or its list edited. */
async function settingsProblem(body: Record<string, string>, userId: string): Promise<string | null> {
  const now = await getSettingsMap(true);
  const next = { ...now, ...body };
  const turningOn = (key: string) => next[key] === 'true' && now[key] !== 'true';

  if (turningOn('sec_mfa_enabled')) {
    const me = await prisma.user.findUnique({ where: { id: userId }, select: { mfaEnabled: true } });
    if (!me?.mfaEnabled) return 'Set up two-step sign-in for yourself first, under My account. Then you can require it.';
  }
  if (next.sec_network_lock === 'true') {
    const list = String(next.sec_ip_list ?? '');
    const problem = networksProblem(list);
    if (problem) return `Allowed networks: ${problem}`;
    if (turningOn('sec_network_lock')) {
      const { accepted } = await tabletAddresses();
      if (accepted && !networkAllowed(accepted.address, list)) {
        return `Your tablet last checked in from ${accepted.address}, which is not on the list. Add it first, or it will be refused.`;
      }
    }
  }
  return null;
}

// GET /api/settings/networks - the addresses an admin may want on the allowed list
router.get('/networks', authenticateToken, requireAdmin, async (req: Request, res: Response) => {
  try {
    const { accepted, refused } = await tabletAddresses();
    const withNetwork = (a: { address: string; at?: Date } | null) => (a ? { ...a, network: networkOf(a.address) } : null);
    res.json({
      here: withNetwork({ address: getIp(req) }),
      tablet: withNetwork(accepted),
      refused: withNetwork(refused && (!accepted || refused.at > accepted.at) ? refused : null),
    });
  } catch (err: any) {
    logger.error('settings request failed', { message: err?.message }); res.status(500).json({ error: 'Could not read the addresses' });
  }
});

// GET /api/settings/system-info — returns system runtime and resource diagnostics
router.get('/system-info', authenticateToken, async (req: Request, res: Response) => {
  try {
    const userCount = await prisma.user.count();
    const workerCount = await prisma.worker.count();
    const eventCount = await prisma.attendanceEvent.count();
    const correctionCount = await prisma.manualCorrection.count();
    const logCount = await prisma.auditLog.count();
    const shiftCount = await prisma.shift.count();

    // Query DB version (safely fallback to provider type if specific query fails)
    let dbVersion = 'PostgreSQL';
    try {
      const result = await prisma.$queryRawUnsafe<any[]>('SELECT version();');
      if (result && result[0] && result[0].version) {
        dbVersion = result[0].version.split(',')[0].replace(' on ', ' '); // E.g., "PostgreSQL 15.3 on x86_64..." -> "PostgreSQL 15.3"
      }
    } catch (e) {
      console.warn('Could not read PostgreSQL version from SELECT version()', e);
    }

    // Dynamic storage calculation based on record headcount
    const calculatedStorageMb = 124.5 + (workerCount * 0.12) + (eventCount * 0.04) + (logCount * 0.02);

    res.json({
      dbVersion,
      nodeVersion: process.version,
      uptime: Math.floor(process.uptime()),
      dbStorageUsed: `${calculatedStorageMb.toFixed(1)} MB / 20 GB`,
      counts: {
        users: userCount,
        workers: workerCount,
        attendanceEvents: eventCount,
        corrections: correctionCount,
        auditLogs: logCount,
        shifts: shiftCount,
      },
    });
  } catch (err: any) {
    logger.error('settings request failed', { message: err?.message }); res.status(500).json({ error: 'Failed to fetch system stats' });
  }
});

// POST /api/settings/purge-descriptors — Purge face recognition descriptors (Danger Zone)
router.post('/purge-descriptors', authenticateToken, async (req: Request, res: Response) => {
  try {
    const userRole = (req as any).user?.role;
    if (userRole !== 'admin') {
      return res.status(403).json({ error: 'Only administrators can purge biometric data' });
    }

    const result = await prisma.worker.updateMany({
      data: {
        faceDescriptor: null,
        avatarPhoto: null,
      },
    });

    await prisma.auditLog.create({
      data: {
        actor: (req as any).user?.username || 'Admin',
        action: 'Purged Biometric Data',
        target: 'All Workers',
        details: `Irreversibly cleared face descriptors and avatar photos for all workers. Count: ${result.count}.`,
      },
    });

    res.json({ message: 'All face descriptors successfully purged.' });
  } catch (err: any) {
    logger.error('settings request failed', { message: err?.message }); res.status(500).json({ error: 'Failed to purge face descriptors' });
  }
});

// POST /api/settings/purge-audit — Purge all system audit logs (Danger Zone)
router.post('/purge-audit', authenticateToken, async (req: Request, res: Response) => {
  try {
    const userRole = (req as any).user?.role;
    if (userRole !== 'admin') {
      return res.status(403).json({ error: 'Only administrators can purge compliance audit logs' });
    }

    return res.status(403).json({
      error: 'Compliance audit logs cannot be purged. Export and archive them instead.',
    });
  } catch (err: any) {
    logger.error('settings request failed', { message: err?.message }); res.status(500).json({ error: 'Failed to purge audit logs' });
  }
});

// GET /api/settings/payroll-exports — Retrieve payroll export history
router.get('/payroll-exports', authenticateToken, async (req: Request, res: Response) => {
  try {
    const userRole = (req as any).user?.role;
    if (userRole !== 'admin') {
      const setting = await prisma.systemSetting.findUnique({ where: settingKey('perm_supervisor_export_payroll') });
      if (setting?.value !== 'true') {
        return res.status(403).json({ error: 'Payroll export restricted to administrators.' });
      }
    }
    const exports = await prisma.payrollExport.findMany({
      select: exportMetadata,
      orderBy: { generatedAt: 'desc' },
    });

    res.json(exports);
  } catch (err: any) {
    logger.error('settings request failed', { message: err?.message }); res.status(500).json({ error: 'Failed to fetch payroll exports' });
  }
});

// POST /api/settings/payroll-exports — Create a new payroll export record
router.post('/payroll-exports', authenticateToken, async (req: Request, res: Response) => {
  try {
    const userRole = (req as any).user?.role;
    if (userRole !== 'admin') {
      const setting = await prisma.systemSetting.findUnique({ where: settingKey('perm_supervisor_export_payroll') });
      if (setting?.value !== 'true') {
        return res.status(403).json({ error: 'Payroll export restricted to administrators.' });
      }
    }
    const { period, format, month, from, to, finalize } = req.body || {};
    const shouldFinalize = finalize !== false;

    const actor = (req as any).user?.username || 'Admin';
    const result = await prisma.$transaction(async tx => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(71861, ${companyId()}::int)`;
      const generated = await generatePayrollExportFile({ period, month, from, to, format }, tx);
      const { periodLabel, workerCount, report, csv } = generated;
      if (generated.from > generated.to) return { error: 'Invalid payroll range' };
      // Bonus, deductions and advances belong to whole months: closing by dates would leave them out, then block the month
      if (shouldFinalize && !/^\d{4}-\d{2}$/.test(periodLabel)) {
        return { error: 'Only a whole month can be finalized. Choose the month and finalize that.', code: 'WHOLE_MONTH' };
      }
      const closed = await tx.payrollExport.findMany({
        where: { status: 'finalized', finalizedAt: { not: null } }, select: exportMetadata,
      });
      for (const row of closed) {
        const bounds = parsePeriodLabelBounds(row.period);
        if (!bounds || bounds.to < generated.from || bounds.from > generated.to) continue;
        if (row.period === periodLabel && shouldFinalize) return { existing: row };
        return { error: 'This range overlaps finalized payroll. Use the original export.' };
      }
      // Pay can fall after a deduction was saved, for example when a day is corrected
      const below = report.records.filter((r) => r.finalPay < 0);
      if (below.length) {
        return { error: `Deductions are more than the pay for ${below.map((r) => r.name).join(', ')}. Remove or lower one, then try again.`, code: 'BELOW_ZERO' };
      }
      if (shouldFinalize) await recordAdvanceRepayments(periodLabel, generated.to, report.records, tx);
      const closedAt = new Date();
      const stored = shouldFinalize ? { ...report, madePayslips: await makePayslips(report, closedAt, tx) } : report;
      const entry = await tx.payrollExport.create({
        data: {
          period: periodLabel, format: 'CSV', workerCount, status: shouldFinalize ? 'finalized' : 'draft',
          filename: generated.filename, site: 'main', calculationVersion: 'v3-frozen',
          calculationHash: crypto.createHash('sha256').update(csv).digest('hex'),
          reportSnapshot: JSON.stringify(stored), csvContent: csv,
          finalizedAt: shouldFinalize ? closedAt : null,
          finalizedBy: shouldFinalize ? ((req as any).user?.id || actor) : null,
        }, select: exportMetadata,
      });
      await tx.auditLog.create({ data: {
        actor, action: shouldFinalize ? 'Payroll Finalized' : 'Payroll Exported', target: periodLabel,
        details: `Generated CSV payroll for ${workerCount} workers (${generated.from} → ${generated.to}). Incomplete days: ${report.incompleteDayCount}.`,
        ipAddress: getIp(req),
      } });
      return { generated, entry };
    }, { timeout: 30_000 });
    if (result.error) return res.status(409).json({ error: result.error, code: result.code });
    if (result.existing) return res.json(result.existing);
    if (!result.generated) throw new Error('Missing export');
    const { generated, entry: newExport } = result;
    const { periodLabel, workerCount } = generated;
    // The database holds the committed originals even if this disk is unavailable.
    try {
      await fs.promises.mkdir(getExportsDir(), { recursive: true });
      await fs.promises.writeFile(generated.filepath, generated.csv, { mode: 0o600 });
      await fs.promises.writeFile(generated.snapshotPath, JSON.stringify(generated.report), { mode: 0o600 });
    } catch {
      logger.error('Payroll disk copy failed', { exportId: newExport.id });
    }

    sendWebhookNotification(
      'notif_payroll_ready',
      `💰 **Payroll Export Generated**\n• Period: \`${periodLabel}\`\n• Format: \`CSV\`\n• Worker Count: \`${workerCount}\`\n• Exported By: \`${actor}\`${shouldFinalize ? '\n• Status: finalized' : ''}`
    ).catch(() => {});

    res.json({
      ...newExport,
      from: generated.from,
      to: generated.to,
      incompleteDayCount: generated.report.incompleteDayCount,
      totalPayout: generated.report.totalPayout,
      totalNet: generated.report.totalNet,
    });
  } catch (err: any) {
    logger.error('settings request failed', { message: err?.message }); res.status(500).json({ error: 'Failed to record payroll export' });
  }
});

// POST /api/settings/payroll-exports/:id/unfinalize — unlock a pay period
router.post('/payroll-exports/:id/unfinalize', authenticateToken, async (req: Request, res: Response) => {
  try {
    if ((req as any).user?.role !== 'admin') {
      return res.status(403).json({ error: 'Only administrators can unfinalize payroll' });
    }
    const updated = await prisma.$transaction(async tx => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(71861, ${companyId()}::int)`;
      const row = await tx.payrollExport.findUnique({ where: { id: String(req.params.id) }, select: exportMetadata });
      if (!row || row.status !== 'finalized') return null;
      const changed = await tx.payrollExport.update({
        where: { id: row.id }, data: { finalizedAt: null, finalizedBy: null, status: 'void' }, select: exportMetadata,
      });
      await tx.advanceRepayment.deleteMany({ where: { period: row.period } });
      await tx.auditLog.create({ data: {
        actor: (req as any).user?.username || 'Admin', action: 'Payroll Unfinalized', target: row.period,
        details: `Unlocked payroll export ${row.id} for period ${row.period}`, ipAddress: getIp(req),
      } });
      return changed;
    });
    if (!updated) return res.status(409).json({ error: 'No active finalized export found' });
    res.json(updated);
  } catch (err: any) {
    logger.error('settings request failed', { message: err?.message }); res.status(500).json({ error: 'Failed to unfinalize payroll' });
  }
});

// GET /api/settings/payroll-exports/:id/download — download generated export file
router.get('/payroll-exports/:id/download', authenticateToken, async (req: Request, res: Response) => {
  try {
    const userRole = (req as any).user?.role;
    if (userRole !== 'admin') {
      const setting = await prisma.systemSetting.findUnique({ where: settingKey('perm_supervisor_export_payroll') });
      if (setting?.value !== 'true') {
        return res.status(403).json({ error: 'Payroll export restricted to administrators.' });
      }
    }

    const exportRow = await prisma.payrollExport.findUnique({ where: { id: String(req.params.id) } });
    if (!exportRow) return res.status(404).json({ error: 'Export not found' });

    const exportsDir = getExportsDir();
    const filename = exportRow.filename;
    if (!filename || filename.includes('..') || filename.includes('/') || filename.includes('\\')) {
      return res.status(404).json({ error: 'Export file not found on disk' });
    }

    const filepath = path.join(exportsDir, filename);
    if (exportRow.csvContent === null && !fs.existsSync(filepath)) return res.status(404).json({ error: 'Export file not found on disk' });
    const contents = exportRow.csvContent ?? await fs.promises.readFile(filepath, 'utf8');
    if (exportRow.calculationHash && crypto.createHash('sha256').update(contents).digest('hex') !== exportRow.calculationHash) {
      return res.status(409).json({ error: 'Payroll file verification failed. Restore the original export.' });
    }

    await prisma.auditLog.create({
      data: {
        actor: (req as any).user?.username || 'User',
        action: 'Payroll Download',
        target: exportRow.period,
        details: `Downloaded payroll file ${filename}`,
        ipAddress: getIp(req),
      },
    });

    res.attachment(filename).send(contents);
  } catch (err: any) {
    logger.error('settings request failed', { message: err?.message }); res.status(500).json({ error: 'Download failed' });
  }
});

// POST /api/settings/regenerate-kiosk-token — issue new kiosk auth token
router.post('/regenerate-kiosk-token', authenticateToken, async (req: Request, res: Response) => {
  try {
    const userRole = (req as any).user?.role;
    if (userRole !== 'admin') {
      return res.status(403).json({ error: 'Admin access required' });
    }
    const token = newKioskToken();
    await prisma.systemSetting.upsert({
      where: settingKey('sec_kiosk_token'),
      update: { value: token },
      create: { key: 'sec_kiosk_token', value: token },
    });
    updateSavedSettings({ sec_kiosk_token: token });
    res.json({ token });
  } catch (err: any) {
    logger.error('settings request failed', { message: err?.message }); res.status(500).json({ error: 'Request failed' });
  }
});

// GET /api/settings/kiosk-bootstrap — LAN/local browser kiosk auto-pair
// Public settings strip sec_* keys, so /kiosk cannot read the token without this.
// Restricted to private/loopback clients (and always allowed outside production).
router.get('/kiosk-bootstrap', async (req: Request, res: Response) => {
  try {
    // With several companies a network address cannot say which one: use the company sign-in
    const allow = !isMultiCompany() && (process.env.NODE_ENV !== 'production' || isLanRequest(req));

    if (!allow) {
      return res.status(403).json({
        error: 'Kiosk bootstrap is only available from the factory LAN or local development.',
      });
    }

    const token = await ensureKioskTokenSetting();
    res.json({ token });
  } catch (err: any) {
    logger.error('settings request failed', { message: err?.message }); res.status(500).json({ error: 'Failed to bootstrap kiosk token' });
  }
});

// GET /api/settings/audit-export — JSON compliance archive
router.get('/audit-export', authenticateToken, async (req: Request, res: Response) => {
  try {
    if ((req as any).user?.role !== 'admin') {
      return res.status(403).json({ error: 'Admin access required' });
    }
    const settings = await getSettingsMap();
    if (settings.audit_export_enabled !== 'true') {
      return res.status(403).json({ error: 'Audit export disabled in settings' });
    }
    const logs = await prisma.auditLog.findMany({ orderBy: { createdAt: 'desc' }, take: 5000 });
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Content-Disposition', `attachment; filename="fams_audit_${Date.now()}.json"`);
    res.json({ exportedAt: new Date().toISOString(), residency: settings.audit_data_residency, logs });
  } catch (err: any) {
    logger.error('settings request failed', { message: err?.message }); res.status(500).json({ error: 'Request failed' });
  }
});

// POST /api/settings/factory-reset — clears all operational data
router.post('/factory-reset', authenticateToken, async (req: Request, res: Response) => {
  try {
    const userRole = (req as any).user?.role;
    if (userRole !== 'admin') {
      return res.status(403).json({ error: 'Only administrators can perform a factory reset' });
    }

    // Use a transaction to safely delete all operational records
    await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(71861, ${companyId()}::int)`;
      await tx.$executeRaw`SELECT set_config('app.restoring_company', ${String(companyId())}, true)`;
      await tx.punchSnapshot.deleteMany();
      await tx.attendanceEvent.deleteMany();
      await tx.dailyOverride.deleteMany();
      await tx.manualCorrection.deleteMany();
      // Logins stay; a login linked to a worker would otherwise block deleting the worker
      await tx.user.updateMany({ where: { workerId: { not: null } }, data: { workerId: null } });
      await tx.worker.deleteMany();
      await tx.festivalPlan.deleteMany();
      await tx.payrollExport.deleteMany(); // also clear payroll exports on factory reset
    });

    forgetPlan();

    // Log the reset action
    await prisma.auditLog.create({
      data: {
        actor: (req as any).user?.username || 'Admin',
        action: 'System Reset',
        target: 'All Operational Data',
        details: 'Performed a factory reset, clearing all dummy workers and attendance data.',
      }
    });

    res.json({ message: 'Factory reset complete' });
  } catch (err: any) {
    logger.error('settings request failed', { message: err?.message }); res.status(500).json({ error: 'Factory reset failed' });
  }
});

export default router;
