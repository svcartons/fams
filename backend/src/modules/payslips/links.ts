/**
 * Private payslip links. The owner sends one from their own WhatsApp; the worker opens it with the last
 * four digits of their phone number. A link works for 14 days and stops for good after 5 wrong tries.
 */
import { createHash, randomBytes, timingSafeEqual } from 'crypto';
import { Request, Response, Router } from 'express';
import prisma, { companyId, workerCode } from '../../db';
import { companyById } from '../../core/registry';
import { runAsCompany } from '../../core/tenant';
import { limiter } from '../../owner/limiter';
import { writeAuditLog } from '../../utils/audit';
import { getIp } from '../../utils/helpers';
import { logger } from '../../utils/logger';
import { payslipsFor } from './service';

export const LINK_DAYS = 14;
const MAX_WRONG = 5;
const DAY_MS = 86_400_000;

const hashOf = (token: string) => createHash('sha256').update(token).digest('hex');

/** The company's number comes first, so the link finds its company without anyone signing in. */
export const newToken = (company: number): string => `${company}-${randomBytes(24).toString('base64url')}`;
export function companyOf(token: unknown): number | null {
  const match = typeof token === 'string' ? /^(\d{1,9})-[\w-]{32}$/.exec(token) : null;
  return match ? Number(match[1]) : null;
}

/** An Indian mobile as WhatsApp wants it, 91 and ten digits; null when it is not one. */
export function whatsappNumber(phone: string | null | undefined): string | null {
  const digits = (phone ?? '').replace(/\D/g, '').replace(/^0+/, '');
  const ten = digits.length === 12 && digits.startsWith('91') ? digits.slice(2) : digits;
  return /^[6-9]\d{9}$/.test(ten) ? `91${ten}` : null;
}

export class NotShared extends Error {
  constructor(message: string, readonly status = 409, readonly code?: string) {
    super(message);
  }
}

export async function shareLink(employeeCode: string, month: string, language: string, actor: { name: string; ipAddress: string }) {
  const worker = await prisma.worker.findUnique({ where: workerCode(employeeCode), select: { id: true, name: true, employeeCode: true, phone: true } });
  if (!worker) throw new NotShared('Worker not found', 404);
  const phone = whatsappNumber(worker.phone);
  if (!phone) throw new NotShared(`${worker.name} has no 10-digit mobile number. Add it on the Workers page first.`, 409, 'NO_PHONE');
  const { closed, payslips } = await payslipsFor(month);
  if (!closed || !payslips.some((s) => s.employeeCode === worker.employeeCode)) throw new NotShared('There is no payslip to send for this month', 409, 'NO_PAYSLIP');

  const token = newToken(companyId());
  const fresh = { tokenHash: hashOf(token), language, wrongTries: 0, openedAt: null, expiresAt: new Date(Date.now() + LINK_DAYS * DAY_MS), createdBy: actor.name, createdAt: new Date() };
  await prisma.$transaction(async (tx) => {
    await tx.payslipLink.deleteMany({ where: { expiresAt: { lt: new Date(Date.now() - 30 * DAY_MS) } } });
    await tx.payslipLink.upsert({
      where: { workerId_month: { workerId: worker.id, month } },
      update: fresh,
      create: { ...fresh, workerId: worker.id, month },
    });
    await writeAuditLog({ actor: actor.name, action: 'Payslip Link Made', target: `${worker.name} (${worker.employeeCode})`, details: `${month}, to send on WhatsApp. Works for ${LINK_DAYS} days.`, ipAddress: actor.ipAddress }, tx);
  });
  return { token, phone };
}

/** Takes a link back before its 14 days are over, for example when it went to the wrong person. */
export async function stopLink(employeeCode: string, month: string, actor: { name: string; ipAddress: string }) {
  const worker = await prisma.worker.findUnique({ where: workerCode(employeeCode), select: { id: true, name: true, employeeCode: true } });
  if (!worker) throw new NotShared('Worker not found', 404);
  await prisma.$transaction(async (tx) => {
    const { count } = await tx.payslipLink.deleteMany({ where: { workerId: worker.id, month } });
    if (count) await writeAuditLog({ actor: actor.name, action: 'Payslip Link Stopped', target: `${worker.name} (${worker.employeeCode})`, details: `${month}: stopped on the Payslips page`, ipAddress: actor.ipAddress }, tx);
  });
}

/** Who has a link for this month, and whether it has been opened. */
export async function linksFor(month: string): Promise<Record<string, 'sent' | 'opened'>> {
  const rows = await prisma.payslipLink.findMany({ where: { month, expiresAt: { gt: new Date() }, wrongTries: { lt: MAX_WRONG } }, select: { openedAt: true, worker: { select: { employeeCode: true } } } });
  return Object.fromEntries(rows.map((r) => [r.worker.employeeCode, r.openedAt ? 'opened' : 'sent']));
}

// Every reason a link is refused reads the same, so a guess learns nothing
const GONE = { error: 'This link does not work any more. Ask your supervisor to send it again.', code: 'GONE' };
const guesses = limiter(40, 15 * 60 * 1000);

async function open(token: string, digits: string, ip: string): Promise<{ status: number; body: unknown }> {
  const link = await prisma.payslipLink.findFirst({
    where: { tokenHash: hashOf(token), expiresAt: { gt: new Date() } },
    include: { worker: { select: { name: true, employeeCode: true, phone: true } } },
  });
  if (!link) return { status: 404, body: GONE };
  // Counted before it is checked, so many tries at the same moment cannot pass the limit
  const counted = await prisma.payslipLink.updateMany({ where: { id: link.id, tokenHash: link.tokenHash, wrongTries: { lt: MAX_WRONG } }, data: { wrongTries: { increment: 1 } } });
  if (!counted.count) return { status: 404, body: GONE };

  const target = `${link.worker.name} (${link.worker.employeeCode})`;
  const right = whatsappNumber(link.worker.phone)?.slice(-4);
  if (!right || !timingSafeEqual(Buffer.from(digits), Buffer.from(right))) {
    const left = MAX_WRONG - (link.wrongTries + 1);
    if (left <= 0) {
      await writeAuditLog({ actor: 'Payslip link', action: 'Payslip Link Stopped', target, details: `${link.month}: ${MAX_WRONG} wrong tries`, ipAddress: ip });
      return { status: 404, body: GONE };
    }
    return { status: 401, body: { error: 'Those digits do not match.', code: 'WRONG', left } };
  }

  const data = await payslipsFor(link.month);
  const slip = data.payslips.find((s) => s.employeeCode === link.worker.employeeCode);
  // A right answer is not a wrong try
  await prisma.payslipLink.updateMany({ where: { id: link.id, tokenHash: link.tokenHash }, data: { wrongTries: 0, ...(slip && !link.openedAt && { openedAt: new Date() }) } });
  if (!data.closed || !slip) return { status: 409, body: { error: 'This payslip is being corrected. Try again later.', code: 'REOPENED' } };
  if (!link.openedAt) await writeAuditLog({ actor: 'Payslip link', action: 'Payslip Opened', target, details: link.month, ipAddress: ip });
  return { status: 200, body: { month: data.month, factory: data.factory, holidays: data.holidays, language: link.language, payslip: slip } };
}

/** Public: POST /api/payslips/shared { token, digits }. Mounted before any company or session is looked up. */
export const sharedPayslip = Router();
sharedPayslip.post('/', async (req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store');
  const ip = getIp(req);
  if (guesses.blocked(ip)) return res.status(429).json({ error: 'Too many tries. Wait 15 minutes.', code: 'WAIT' });
  const { token, digits } = req.body ?? {};
  const id = companyOf(token);
  if (typeof digits !== 'string' || !/^\d{4}$/.test(digits)) return res.status(400).json({ error: 'Type the last 4 digits of your phone number.', code: 'DIGITS' });
  try {
    const company = id === null ? undefined : await companyById(id);
    const result = company?.status === 'active' ? await runAsCompany(company, async () => await open(token, digits, ip)) : { status: 404, body: GONE };
    if (result.status !== 200) guesses.hit(ip);
    res.status(result.status).json(result.body);
  } catch (err) {
    logger.error('shared payslip failed', { message: (err as Error)?.message });
    res.status(500).json({ error: 'Could not open the payslip. Try again.', code: 'FAILED' });
  }
});
