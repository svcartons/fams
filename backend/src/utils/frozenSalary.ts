/** One source of payroll figures for salary reports and worker summaries. */
import { promises as files } from 'node:fs';
import prisma from '../db';
import { snapshotPathFor } from './maintenance';
import { buildSalaryPeriodReport, type PeriodBounds, type SalaryPeriodReport } from './salaryPeriod';

export const LEGACY_PAYROLL_WARNING = 'This finalized period has no saved calculation. Figures are recalculated from current records and may differ from the original payroll.';

export async function readSalaryPeriod(bounds: PeriodBounds): Promise<{
  report: SalaryPeriodReport;
  finalized: { id: string; finalizedAt: Date | null } | null;
  warning: string | null;
}> {
  const finalized = await prisma.payrollExport.findFirst({
    where: { period: bounds.label, finalizedAt: { not: null }, status: 'finalized' },
    orderBy: { generatedAt: 'desc' },
  });
  if (!finalized) return { report: await buildSalaryPeriodReport({ from: bounds.from, to: bounds.to, periodLabel: bounds.label }), finalized: null, warning: null };

  const filename = finalized.filename;
  const snapshot = finalized.reportSnapshot ?? (filename && /^[a-zA-Z0-9_., -]+[.]csv$/.test(filename)
    ? await files.readFile(snapshotPathFor(filename), 'utf8').catch(() => null) : null);
  if (!snapshot) {
    return { report: await buildSalaryPeriodReport({ from: bounds.from, to: bounds.to, periodLabel: bounds.label }), finalized, warning: LEGACY_PAYROLL_WARNING };
  }
  const report = JSON.parse(snapshot) as SalaryPeriodReport;
  if (report.from !== bounds.from || report.to !== bounds.to || !Array.isArray(report.records)) {
    throw new Error('Finalized payroll snapshot does not match its period');
  }
  return { report, finalized, warning: null };
}
