import type { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { mergeSettings } from './settingsDefaults';
import { encryptStoredFacePhotos } from './facePhotos';
import { clearPaidAdvancePhotos } from './advancePhotos';
import * as path from 'path';
import {
  buildSalaryPeriodReport,
  resolvePeriodBounds,
  type SalaryPeriodReport,
} from './salaryPeriod';
import { getSettingsMap } from './settingsCache';
import { getTodayWorkDate } from '../modules/punches';
import { logger } from './logger';
import { forEachCompany } from '../core/registry';
import { currentCompany } from '../core/tenant';
import { checkLateBackup } from '../modules/backup';
import { checkMissedPunches, checkShortShifts, enforceSnapshotRetention, flagForgottenCheckouts } from '../modules/punches';

const EXPORTS_DIR = process.env.FAMS_EXPORTS_DIR || path.join(__dirname, '..', '..', 'exports');

/** The first company keeps the original folder, so its old downloads still work. */
export function getExportsDir() {
  const company = currentCompany();
  return company && !company.isFirst ? path.join(EXPORTS_DIR, `company-${company.id}`) : EXPORTS_DIR;
}

export function snapshotPathFor(csvFilename: string) {
  return path.join(getExportsDir(), `${csvFilename}.snapshot.json`);
}

export async function generatePayrollExportFile(opts: {
  period?: string;
  month?: string;
  from?: string;
  to?: string;
  format?: string;
}, tx: Prisma.TransactionClient): Promise<{
  csv: string;
  filename: string;
  filepath: string;
  snapshotPath: string;
  workerCount: number;
  periodLabel: string;
  from: string;
  to: string;
  report: SalaryPeriodReport;
}> {
  const exportsDir = getExportsDir();


  const settings = mergeSettings(Object.fromEntries((await tx.systemSetting.findMany()).map(r => [r.key, r.value])));
  const todayWorkDate = await getTodayWorkDate();
  const bounds = resolvePeriodBounds({
    period: opts.period,
    month: opts.month,
    from: opts.from,
    to: opts.to,
    payrollPeriod: settings.payroll_period || 'monthly',
    todayWorkDate,
  });

  const report = await buildSalaryPeriodReport({
    from: bounds.from,
    to: bounds.to,
    periodLabel: bounds.label,
  }, tx);

  const currency = report.currency || 'INR';
  const safePeriod = bounds.label.replace(/[^\w\-–, ]/g, '').slice(0, 60);
  const filename = `payroll_${safePeriod.replace(/\s+/g, '_')}_${randomUUID()}.csv`;
  const filepath = path.join(exportsDir, filename);
  const snapPath = snapshotPathFor(filename);

  const header =
    'employeeCode,name,department,daysPresent,incompleteDays,regularHours,otHours,basePay,otPay,gross,tax,net,advanceDeducted,finalPay,advanceOwed,currency,paidHolidays,holidayPay,leaveDays,paidLeaveDays,leavePay,bonus,deductions\n';
  const body = report.records
    .map(
      (r) =>
        `${r.employeeCode},"${r.name.replace(/"/g, '""')}",${r.department},${r.daysPresent},${r.incompleteDays},${r.totalRegularHours},${r.overtimeHours},${r.baseSalary},${r.overtimePay},${r.salary},${r.tax},${r.net},${r.advanceDeducted},${r.finalPay},${r.advanceOwed},${currency},${r.paidHolidays},${r.holidayPay},${r.leaveDays},${r.paidLeaveDays},${r.leavePay},${r.bonus},${r.deductions}`,
    )
    .join('\n');
  return {
    csv: header + body,
    filename,
    filepath,
    snapshotPath: snapPath,
    workerCount: report.records.length,
    periodLabel: bounds.label,
    from: bounds.from,
    to: bounds.to,
    report,
  };
}

/** Compliance logs are never deleted by background maintenance. Archive them
 * through an explicit, separately retained export process instead. */
export async function enforceAuditRetention(): Promise<void> {
  return;
}

/** Scrub biometrics for inactive workers past bio_retention_days. */
export async function enforceBiometricRetention(): Promise<void> {
  const settings = await getSettingsMap();
  if (settings.bio_auto_delete !== 'true') return;
  const days = Number(settings.bio_retention_days || 365);
  const cutoff = new Date(Date.now() - days * 86400000);
  const prisma = (await import('../db')).default;
  await prisma.worker.updateMany({
    where: { isActive: false, updatedAt: { lt: cutoff }, faceDescriptor: { not: null } },
    data: { faceDescriptor: null, avatarPhoto: null },
  });
}

let maintenanceInterval: ReturnType<typeof setInterval> | null = null;

export function initMaintenanceSchedulers(): void {
  if (maintenanceInterval) return;
  const jobs: [string, () => Promise<unknown>][] = [
    ['missed punch', () => checkMissedPunches()],
    ['short shift', () => checkShortShifts()],
    ['forgotten check-out', () => flagForgottenCheckouts()],
    ['biometric retention', () => enforceBiometricRetention()],
    ['face photo encryption', async () => encryptStoredFacePhotos((await import('../db')).default)],
    ['punch photo retention', () => enforceSnapshotRetention()],
    ['advance photo retention', () => clearPaidAdvancePhotos()],
    ['late backup', () => checkLateBackup()],
  ];
  const run = () => {
    for (const [name, job] of jobs) {
      forEachCompany(job, (err, company) => {
        logger.error(`${name} maintenance failed`, { company: company?.id, message: (err as Error)?.message });
      });
    }
  };
  maintenanceInterval = setInterval(run, 15 * 60 * 1000);
  // Photos saved before encryption are not left waiting for the first interval
  forEachCompany(async () => encryptStoredFacePhotos((await import('../db')).default), (err, company) => {
    logger.error('face photo encryption failed', { company: company?.id, message: (err as Error)?.message });
  });

  logger.info('maintenance schedulers initialized', {
    jobs: ['missed_punch', 'short_shift', 'forgotten_checkout', 'biometric_retention', 'punch_photo_retention', 'advance_photo_retention', 'face_photo_encryption', 'late_backup'],
    intervalMinutes: 15,
  });
}

export function stopMaintenanceSchedulers(): void {
  if (maintenanceInterval) {
    clearInterval(maintenanceInterval);
    maintenanceInterval = null;
  }
}
