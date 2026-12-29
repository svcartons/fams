/** Adds and removes bonuses and deductions. The pay itself is worked out in utils/salaryPeriod.ts. */
import prisma, { companyId, workerCode } from '../../db';
import { writeAuditLog } from '../../utils/audit';
import { buildSalaryPeriodReport, finalizedPeriods, parsePeriodLabelBounds } from '../../utils/salaryPeriod';
import { withWorkerLock } from '../punches';
import { coveredWithout, MAX_ITEMS, type NewPayItem } from './rules';

type Tx = Parameters<Parameters<typeof withWorkerLock>[1]>[0];
export type Actor = { name: string; ipAddress: string };
export class Refused extends Error {
  constructor(message: string, readonly status = 409, readonly code?: string) {
    super(message);
  }
}

const rupees = (n: number) => `₹${n.toLocaleString('en-IN', { minimumFractionDigits: Number.isInteger(n) ? 0 : 2, maximumFractionDigits: 2 })}`;
const monthName = (month: string) => new Date(`${month}-01T00:00:00Z`).toLocaleDateString('en-IN', { timeZone: 'UTC', month: 'long', year: 'numeric' });

async function payOf(employeeCode: string, month: string, tx: Tx) {
  const { from, to } = parsePeriodLabelBounds(month)!;
  const report = await buildSalaryPeriodReport({ from, to, periodLabel: month }, tx);
  return report.records.find((r) => r.employeeCode === employeeCode);
}

async function refuseClosed(month: string, tx: Tx) {
  // Shared by everyone who changes pay; closing a month takes it alone, so it is either before this change or after it
  await tx.$executeRaw`SELECT pg_advisory_xact_lock_shared(71861, ${companyId()}::int)`;
  const { from, to } = parsePeriodLabelBounds(month)!;
  // Any closed period that shares a day with the month: older versions could close a few days
  const closed = (await finalizedPeriods(tx)).find((p) => p.from <= to && p.to >= from)?.period;
  if (closed) throw new Refused(`The pay for ${closed} is closed. Reopen that month on the Salary page first.`, 409, 'PAYROLL_FINALIZED');
}

export async function addPayItem(item: NewPayItem, actor: Actor): Promise<void> {
  const worker = await prisma.worker.findUnique({ where: workerCode(item.employeeCode), select: { id: true, name: true, employeeCode: true } });
  if (!worker) throw new Refused('Worker not found', 404);
  // One change at a time for each worker, so two deductions cannot both use the last of the pay
  await withWorkerLock(worker.id, async (tx) => {
    if (await tx.payItem.findUnique({ where: { id: item.id } })) return; // the same press, sent again
    await refuseClosed(item.month, tx);
    if ((await tx.payItem.count({ where: { workerId: worker.id, month: item.month } })) >= MAX_ITEMS) throw new Refused(`A worker can have at most ${MAX_ITEMS} entries in a month.`);
    if (item.kind === 'deduction') {
      const left = (await payOf(worker.employeeCode, item.month, tx))?.finalPay ?? 0;
      if (item.amount > left) throw new Refused(`${worker.name} has ${rupees(Math.max(0, left))} left to pay for ${monthName(item.month)}. Enter that or less.`, 409, 'TOO_MUCH');
    }
    await tx.payItem.create({ data: { id: item.id, workerId: worker.id, month: item.month, kind: item.kind, amount: item.amount, reason: item.reason, createdBy: actor.name } });
    await writeAuditLog({
      actor: actor.name,
      action: item.kind === 'bonus' ? 'Bonus Added' : 'Deduction Added',
      target: `${worker.name} (${worker.employeeCode})`,
      details: `${rupees(item.amount)} for ${item.month}: ${item.reason}`,
      ipAddress: actor.ipAddress,
    }, tx);
  });
}

export async function removePayItem(id: string, actor: Actor): Promise<void> {
  const found = await prisma.payItem.findUnique({ where: { id }, include: { worker: { select: { name: true, employeeCode: true } } } });
  if (!found) return; // already removed
  await withWorkerLock(found.workerId, async (tx) => {
    const item = await tx.payItem.findUnique({ where: { id } });
    if (!item) return;
    await refuseClosed(item.month, tx);
    const pay = item.kind === 'bonus' ? await payOf(found.worker.employeeCode, item.month, tx) : undefined;
    if (pay && !coveredWithout(pay, item.amount)) {
      throw new Refused(`Without this bonus, ${found.worker.name}’s deductions would be more than the pay. Remove a deduction first.`, 409, 'TOO_MUCH');
    }
    await tx.payItem.delete({ where: { id } });
    await writeAuditLog({
      actor: actor.name,
      action: item.kind === 'bonus' ? 'Bonus Removed' : 'Deduction Removed',
      target: `${found.worker.name} (${found.worker.employeeCode})`,
      details: `${rupees(item.amount)} for ${item.month}: ${item.reason}`,
      ipAddress: actor.ipAddress,
    }, tx);
  });
}
