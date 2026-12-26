/**
 * HTTP for /api/festival. The kiosk asks its question after a check-in is already saved, through its
 * own two routes, so nothing here can hold up or change a punch.
 */
import { Router, Request, Response } from 'express';
import { Prisma } from '@prisma/client';
import prisma, { workerCode } from '../../db';
import { companyKey } from '../../core/tenant';
import { authorizeRoles, requireAdmin } from '../../middleware/authMiddleware';
import { getIp } from '../../utils/helpers';
import { buildPayrollSettings } from '../../utils/payrollRules';
import { getSettingsMap } from '../../utils/settingsCache';
import { calendarDate } from '../punches';
import { addDays, isAsking, kioskChoices, planDays, readAnswer, readNeeded, readPlan, RETURN_WINDOW_DAYS, workingDays, type Answer, type OffDays } from './rules';

const router = Router();
const kiosk = authorizeRoles('terminal');
/** The kiosk may answer for a worker only this soon after their face checked them in. */
const ANSWER_WITHIN_MS = 15 * 60 * 1000;

const today = () => calendarDate(new Date());
const actor = (req: Request) => (req as any).user?.username || 'Admin';
const answerOf = (a: Answer | null | undefined): Answer | null => (a ? { going: a.going, lastDay: a.lastDay, backDay: a.backDay } : null);

/** Every check-in asks whether a plan is running, so that is remembered for a minute. */
type Plan = Prisma.FestivalPlanGetPayload<object>;
const PLAN_TTL_MS = 60_000;
const running = new Map<number, { at: number; plan: Plan | null }>();
export const forgetPlan = () => running.delete(companyKey());

async function runningPlan(): Promise<Plan | null> {
  const key = companyKey();
  const hit = running.get(key);
  if (hit && Date.now() - hit.at < PLAN_TTL_MS) return hit.plan;
  const plan = await prisma.festivalPlan.findFirst({ where: { endedAt: null } });
  running.set(key, { at: Date.now(), plan });
  return plan;
}

async function offDays(): Promise<OffDays> {
  const { weeklyOffDays, holidays } = buildPayrollSettings(await getSettingsMap());
  return { weeklyOffDays, holidays };
}

const handle = (failure: string, fn: (req: Request, res: Response) => Promise<unknown>) => async (req: Request, res: Response) => {
  try {
    await fn(req, res);
  } catch (err) {
    console.error('[Festival]', err);
    res.status(500).json({ error: failure });
  }
};

const saveAnswer = (planId: string, workerId: string, answer: Answer, updatedBy: string) => {
  const data = { ...answer, updatedBy, answeredAt: new Date() };
  return prisma.festivalAnswer.upsert({ where: { planId_workerId: { planId, workerId } }, update: data, create: { planId, workerId, ...data } });
};

const audit = (req: Request, action: string, target: string, details: string) =>
  prisma.auditLog.create({ data: { actor: actor(req), action, target, details, ipAddress: getIp(req) } });

// GET /api/festival/question?employeeCode= - what to ask the worker who just checked in, if anything
router.get('/question', kiosk, handle('Could not load the question', async (req, res) => {
  const plan = await runningPlan();
  if (!plan || !isAsking(plan, today())) return res.json({ plan: null });
  const worker = await prisma.worker.findUnique({
    where: workerCode(String(req.query.employeeCode || '')),
    include: { festivalAnswers: { where: { planId: plan.id } } },
  });
  if (!worker?.isActive) return res.json({ plan: null });
  res.json({
    plan: { id: plan.id, name: plan.name },
    ...kioskChoices(plan, today(), await offDays()),
    answer: answerOf(worker.festivalAnswers[0]),
  });
}));

// POST /api/festival/answer - the worker's own answer, at the kiosk
router.post('/answer', kiosk, handle('Could not save the answer', async (req, res) => {
  const plan = await runningPlan();
  if (!plan || plan.id !== req.body?.planId || !isAsking(plan, today())) {
    return res.status(409).json({ error: 'This question is closed' });
  }
  const worker = await prisma.worker.findUnique({
    where: workerCode(String(req.body?.employeeCode || '')),
    include: {
      festivalAnswers: { where: { planId: plan.id } },
      attendanceEvents: { where: { eventType: 'checked-in', receivedAt: { gte: new Date(Date.now() - ANSWER_WITHIN_MS) } }, take: 1 },
    },
  });
  if (!worker?.isActive) return res.status(404).json({ error: 'Worker not found' });
  if (!worker.attendanceEvents.length) return res.status(409).json({ error: 'Check in first' });
  const read = readAnswer(req.body, plan, today(), worker.festivalAnswers[0]);
  if (!read.ok) return res.status(400).json({ error: read.error });
  await saveAnswer(plan.id, worker.id, read.value, 'Worker at the kiosk');
  res.json({ answer: read.value });
}));

router.use(requireAdmin);

// GET /api/festival - the running plan with every active worker's answer
router.get('/', handle('Could not load the festival plan', async (_req, res) => {
  const day = today();
  const [plan, off] = await Promise.all([prisma.festivalPlan.findFirst({ where: { endedAt: null } }), offDays()]);
  if (!plan) return res.json({ today: day, plan: null, workerCount: await prisma.worker.count({ where: { isActive: true } }) });
  const afterClosure = { gt: plan.closedTo };
  const workers = await prisma.worker.findMany({
    where: { isActive: true },
    orderBy: { name: 'asc' },
    select: {
      employeeCode: true, name: true, department: true, phone: true,
      festivalAnswers: { where: { planId: plan.id } },
      // Back = any check-in, or hours set by hand, after the closure
      attendanceEvents: { where: { eventType: 'checked-in', workDate: afterClosure }, take: 1, select: { id: true } },
      dailyOverrides: { where: { date: afterClosure, hours: { gt: 0 } }, take: 1, select: { id: true } },
    },
  });
  const opens = addDays(plan.closedTo, 1);
  res.json({
    today: day,
    plan: { id: plan.id, name: plan.name, askFrom: plan.askFrom, closedFrom: plan.closedFrom, closedTo: plan.closedTo, needed: plan.needed },
    days: planDays(plan, day, off),
    // Closed days not yet in the holiday calendar; the owner is asked whether to add them
    holidaysToAdd: workingDays(plan.closedFrom, plan.closedTo, off),
    lastDays: workingDays(day, addDays(plan.closedFrom, -1), off),
    backDays: workingDays(day > opens ? day : opens, addDays(plan.closedTo, RETURN_WINDOW_DAYS), off),
    workers: workers.map((w) => ({
      employeeCode: w.employeeCode, name: w.name, department: w.department, phone: w.phone,
      answer: answerOf(w.festivalAnswers[0]),
      returned: w.attendanceEvents.length + w.dailyOverrides.length > 0,
    })),
  });
}));

router.post('/plan', handle('Could not start the plan', async (req, res) => {
  const read = readPlan(req.body, today());
  if (!read.ok) return res.status(400).json({ error: read.error });
  try {
    await prisma.festivalPlan.create({ data: { ...read.value, createdBy: actor(req) } });
  } catch (err) {
    if ((err as { code?: string })?.code === 'P2002') return res.status(409).json({ error: 'A festival plan is already running. End it first.' });
    throw err;
  }
  forgetPlan();
  const { name, closedFrom, closedTo } = read.value;
  await audit(req, 'Festival Plan Started', name, `Closed ${closedFrom} to ${closedTo}`);
  res.status(201).json({ ok: true });
}));

router.patch('/plan/:id', handle('Could not change the plan', async (req, res) => {
  const needed = readNeeded(req.body?.needed);
  if (needed === null) return res.status(400).json({ error: 'Enter how many workers you need each day' });
  const { count } = await prisma.festivalPlan.updateMany({ where: { id: String(req.params.id), endedAt: null }, data: { needed } });
  if (!count) return res.status(404).json({ error: 'This plan has ended' });
  forgetPlan();
  res.json({ needed });
}));

router.post('/plan/:id/end', handle('Could not end the plan', async (req, res) => {
  const plan = await prisma.festivalPlan.findFirst({ where: { id: String(req.params.id), endedAt: null } });
  if (!plan) return res.status(404).json({ error: 'This plan has ended' });
  await prisma.festivalPlan.update({ where: { id: plan.id }, data: { endedAt: new Date() } });
  forgetPlan();
  await audit(req, 'Festival Plan Ended', plan.name, `Closed ${plan.closedFrom} to ${plan.closedTo}`);
  res.json({ ok: true });
}));

// PUT /api/festival/plan/:id/workers/:employeeCode - the owner records or corrects an answer
router.put('/plan/:id/workers/:employeeCode', handle('Could not save the answer', async (req, res) => {
  const plan = await prisma.festivalPlan.findFirst({ where: { id: String(req.params.id), endedAt: null } });
  if (!plan) return res.status(404).json({ error: 'This plan has ended' });
  const worker = await prisma.worker.findUnique({
    where: workerCode(String(req.params.employeeCode)),
    include: { festivalAnswers: { where: { planId: plan.id } } },
  });
  if (!worker?.isActive) return res.status(404).json({ error: 'Worker not found' });
  const read = readAnswer(req.body, plan, today(), worker.festivalAnswers[0]);
  if (!read.ok) return res.status(400).json({ error: read.error });
  await saveAnswer(plan.id, worker.id, read.value, actor(req));
  const { going, lastDay, backDay } = read.value;
  await audit(req, 'Festival Answer Set', `${worker.name} (${worker.employeeCode})`, `${plan.name}: ${going ? `last day ${lastDay}, back ${backDay ?? 'not sure yet'}` : 'staying'}`);
  res.json({ answer: read.value });
}));

export default router;
