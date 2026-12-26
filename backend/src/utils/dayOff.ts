/** Who is not expected at work on a day, so that a holiday or approved leave is not shown as an absence. */
import prisma from '../db';
import { buildPayrollSettings } from './payrollRules';

export type DayOffReason = 'holiday' | 'leave';

/** For one day: why a worker is off, or null when they were expected. */
export async function offOn(date: string, settings: Record<string, string>): Promise<(employeeCode: string) => DayOffReason | null> {
  if (buildPayrollSettings(settings).holidays.includes(date)) return () => 'holiday';
  const rows = await prisma.leaveDay.findMany({ where: { date, size: 1 }, select: { worker: { select: { employeeCode: true } } } });
  const onLeave = new Set(rows.map((r) => r.worker.employeeCode));
  return (code) => (onLeave.has(code) ? 'leave' : null);
}
