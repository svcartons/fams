/**
 * End to end: holidays and leave, and the pay they add, with two companies on one server.
 * Needs a throwaway Postgres, as test:isolation does. Run: cd backend && npm run test:leave
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { asCompany, throwawayDatabase } from './lib/testDatabase.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const { PrismaClient } = require('@prisma/client');
const { addDays } = require('../dist/modules/leave/rules.js');
const PORT = 3024;
const U = `http://127.0.0.1:${PORT}/api`;

const database = await throwawayDatabase('leave');
Object.assign(process.env, {
  DATABASE_URL: database.url, MULTI_COMPANY: 'true', PORT: String(PORT), NODE_ENV: 'test', LOG_LEVEL: 'error',
  JWT_SECRET: 'leave-test-secret-leave-test-secret-leave', BIOMETRIC_ENCRYPTION_KEY: 'leave-test-key',
});
const { createCompany } = require('../dist/core/createCompany.js');
const { ownerDatabase } = require('../dist/db.js');

const today = new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
// A month that is over, so every day in it has been reached
const month = addDays(`${today.slice(0, 7)}-01`, -1).slice(0, 7);
const last = Number(addDays(`${today.slice(0, 7)}-01`, -1).slice(8));
const isSunday = (d) => new Date(`${d}T00:00:00Z`).getUTCDay() === 0;
const days = Array.from({ length: last }, (_, i) => `${month}-${String(i + 1).padStart(2, '0')}`);
const work = days.filter((d) => !isSunday(d));
const sunday = days.find(isSunday);
const year = month.slice(0, 4);

const make = async (n) => {
  const id = await createCompany({ name: `Factory ${n}`, username: `boss${n}`, password: `boss-password-${n}`, settings: { weekly_off_days: '0', payroll_tax_rate: '0' } });
  const db = new PrismaClient({ datasources: { db: { url: asCompany(database.url, id) } } });
  for (const code of ['W1', 'W2', 'W3']) await db.worker.create({ data: { employeeCode: code, name: `${code} of ${n}`, department: 'Packing', dailyWage: 700, overtimeRate: 110, createdAt: new Date('2025-01-01') } });
  return { db };
};
const one = await make(1);
const two = await make(2);

const server = spawn(process.execPath, ['dist/index.js'], { cwd: root, env: process.env, stdio: ['ignore', 'ignore', 'inherit'] });
try {
  for (let i = 0; !(await fetch(`${U}/health`).then((r) => r.ok).catch(() => false)); i++) {
    assert.ok(i < 100, 'server did not start');
    await new Promise((r) => setTimeout(r, 100));
  }
  const call = async (method, url, token, body) => {
    const r = await fetch(U + url, { method, headers: { 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }) }, body: body && JSON.stringify(body) });
    return { status: r.status, body: await r.json().catch(() => null) };
  };
  const signIn = async (username, password) => (await call('POST', '/auth/login', null, { username, password })).body.token;
  one.admin = await signIn('boss1', 'boss-password-1');
  two.admin = await signIn('boss2', 'boss-password-2');
  const kiosk = (await one.db.systemSetting.findFirst({ where: { key: 'sec_kiosk_token' } })).value;
  await one.db.user.create({ data: { username: 'sup1', name: 'Supervisor', role: 'supervisor', passwordHash: await require('bcryptjs').hash('sup-password-123', 4) } });
  await ownerDatabase.login.create({ data: { username: 'sup1', companyId: (await one.db.user.findFirst({ where: { username: 'sup1' } })).companyId } });
  const sup = await signIn('sup1', 'sup-password-123');

  const salary = async (c = one) => Object.fromEntries((await call('GET', `/report/salary?month=${month}`, c.admin)).body.records.map((r) => [r.employeeCode, r]));
  const leave = (body, token = one.admin) => call('POST', '/leave', token, { employeeCode: 'W1', paid: true, to: body.from, ...body });
  const left = async (code, c = one) => (await call('GET', `/leave?year=${year}`, c.admin)).body.workers.find((w) => w.employeeCode === code).left;
  const holiday = (date, body, token = one.admin) => call('PUT', `/leave/holidays/${date}`, token, body);

  // Nothing changes for a factory that has entered nothing
  assert.equal((await salary()).W1.salary, 0);
  assert.equal(await left('W1'), 0);
  assert.deepEqual((await leave({ from: work[0], preview: true })).body, { days: 1, paid: 0, unpaid: 1, left: 0, skipped: [] }, 'no paid leave until the owner sets it');
  assert.equal(await one.db.leaveDay.count(), 0, 'a preview saves nothing');

  // Who may do what
  for (const [method, url, body] of [['GET', '/leave'], ['POST', '/leave', {}], ['PUT', `/leave/holidays/${work[0]}`, { name: 'X', paid: true }]]) {
    assert.equal((await call(method, url, null, body)).status, 401);
    assert.equal((await call(method, url, kiosk, body)).status, 403);
  }
  for (const [method, url, body] of [['PUT', `/leave/holidays/${work[0]}`, { name: 'X', paid: true }], ['DELETE', `/leave/holidays/${work[0]}`], ['PUT', '/leave/allowance', { days: 99 }]]) {
    assert.equal((await call(method, url, sup, body)).status, 403, 'holidays and paid days are the owner’s');
  }
  assert.equal((await call('PUT', '/leave/allowance', one.admin, { days: 3 })).status, 200);
  for (const days of [-1, 1.2, 1000, '3', null]) assert.equal((await call('PUT', '/leave/allowance', one.admin, { days })).status, 400);

  // A supervisor records leave until the owner says no
  assert.equal((await leave({ from: work[0], note: 'Fever' }, sup)).status, 201);
  await call('PUT', '/settings', one.admin, { perm_supervisor_leave: 'false' });
  assert.equal((await leave({ from: work[1] }, sup)).status, 403);
  await call('PUT', '/settings', one.admin, { perm_supervisor_leave: 'true' });
  assert.equal((await salary()).W1.leavePay, 700);
  assert.equal((await salary()).W1.salary, 700);
  assert.equal((await salary()).W1.daysPresent, 0, 'leave is not a day worked');

  // The same day twice, one after another and at the same moment
  assert.equal((await leave({ from: work[0] })).status, 409);
  const together = await Promise.all([1, 2, 3, 4].map(() => leave({ employeeCode: 'W2', from: work[2] })));
  assert.deepEqual(together.map((r) => r.status).sort(), [201, 409, 409, 409]);
  assert.equal(await left('W2'), 2);

  // Two supervisors spending the last paid days together cannot spend them twice
  await Promise.all([leave({ employeeCode: 'W2', from: work[3], to: work[4] }), leave({ employeeCode: 'W2', from: work[6], to: work[7] })]);
  assert.equal(await left('W2'), 0);
  assert.equal((await salary()).W2.paidLeaveDays, 3, 'three paid days a year, not four');
  assert.equal((await salary()).W2.leavePay, 2100);
  assert.ok((await salary()).W2.leaveDays > 3, 'the extra day is recorded, unpaid');

  // Half a day of leave and half a day of work make one day's pay
  assert.equal((await call('POST', '/report/salary/override', one.admin, { employeeCode: 'W3', date: work[5], regularHours: 4, overtimeHours: 0, reason: 'x' })).status, 200);
  assert.equal((await leave({ employeeCode: 'W3', from: work[5] })).status, 409, 'a full day’s leave cannot hide work');
  assert.equal((await leave({ employeeCode: 'W3', from: work[5], half: true })).status, 201);
  assert.equal((await salary()).W3.salary, 700);
  assert.equal(await left('W3'), 2.5);

  // Weekly offs inside a leave use no days
  const around = await leave({ employeeCode: 'W3', from: sunday, to: addDays(sunday, 1), preview: true });
  if (addDays(sunday, 1).startsWith(month)) assert.deepEqual([around.body.days, around.body.skipped], [1, [{ date: sunday, why: 'weekly-off' }]]);
  assert.equal((await leave({ from: sunday })).status, 400);

  // Holidays: unpaid changes nothing, paid gives everyone a day
  const H = work[10];
  for (const bad of [{ name: '', paid: true }, { name: 'X' }, { name: 'x'.repeat(61), paid: true }]) assert.equal((await holiday(H, bad)).status, 400);
  assert.equal((await holiday('2027-02-30', { name: 'X', paid: true })).status, 400);
  const before = await salary();
  assert.equal((await holiday(H, { name: 'Closed', paid: false })).status, 200);
  assert.equal((await salary()).W1.salary, before.W1.salary);
  assert.equal((await holiday(H, { name: 'Festival', paid: true })).status, 200);
  let now = await salary();
  for (const c of ['W1', 'W2', 'W3']) assert.equal(now[c].salary, before[c].salary + 700, c);
  // Worked on it for the full shift at the holiday rate (2x): 1400, not 2100
  await call('POST', '/report/salary/override', one.admin, { employeeCode: 'W1', date: H, regularHours: 8, overtimeHours: 1, reason: 'x' });
  now = await salary();
  assert.equal(now.W1.salary, before.W1.salary + 1400 + 110);
  assert.equal(now.W1.holidayPay, 0);
  await call('DELETE', '/report/salary/override', one.admin, { employeeCode: 'W1', date: H });

  // Leave on a day that becomes a paid holiday is given back, and returns if the holiday goes
  const L = work[12];
  await leave({ from: L });
  assert.equal(await left('W1'), 1);
  await holiday(L, { name: 'Second', paid: true });
  assert.equal(await left('W1'), 2);
  assert.equal((await salary()).W1.salary, 700 + 700 + 700, 'one day of leave and two holidays, none twice');
  await call('DELETE', `/leave/holidays/${L}`, one.admin);
  assert.equal(await left('W1'), 1);
  assert.equal((await call('DELETE', `/leave/holidays/${L}`, one.admin)).status, 200, 'removing it again is harmless');

  // Two admins adding holidays together: neither is lost
  await Promise.all([14, 15, 16, 17].map((i) => holiday(work[i], { name: `Day ${i}`, paid: false })));
  assert.equal((await call('GET', `/leave?year=${year}`, one.admin)).body.holidays.length, 5);
  // Several at once, as when a festival plan starts: all or none, and what is there already is left alone
  const add = (body, token = one.admin) => call('POST', '/leave/holidays', token, { name: 'Diwali', paid: true, ...body });
  assert.equal((await add({ dates: [work[18]] }, sup)).status, 403);
  for (const bad of [{ dates: [] }, { dates: [work[18], 'soon'] }, { dates: [work[18]], paid: 'yes' }, { dates: [work[18]], name: ' ' }]) assert.equal((await add(bad)).status, 400);
  assert.deepEqual((await add({ dates: [work[17], work[18], work[18]] })).body, { added: 1 });
  assert.deepEqual((await add({ dates: [work[17], work[18]] })).body, { added: 0 });
  const both = (await call('GET', `/leave?year=${year}`, one.admin)).body.holidays;
  assert.deepEqual([both.find((h) => h.date === work[17]), both.find((h) => h.date === work[18])], [{ date: work[17], name: 'Day 17', paid: false }, { date: work[18], name: 'Diwali', paid: true }]);
  await call('DELETE', `/leave/holidays/${work[18]}`, one.admin);

  // A Settings tab opened before the holidays were added sends its old copy back
  await call('PUT', '/settings', one.admin, { holiday_calendar: '[]', paid_leave_days: '0', gracePeriod: '10' });
  const kept = (await call('GET', `/leave?year=${year}`, one.admin)).body;
  assert.deepEqual([kept.holidays.length, kept.allowance], [5, 3]);

  // The other company sees none of it and cannot touch it
  const mine = await one.db.leaveDay.findFirst({ where: { date: work[0] } });
  assert.deepEqual(await call('POST', '/leave/remove', two.admin, { ids: [mine.id] }), { status: 200, body: { removed: 0 } });
  assert.deepEqual((await call('GET', `/leave?year=${year}`, two.admin)).body.leave, []);
  assert.deepEqual((await call('GET', `/leave?year=${year}`, two.admin)).body.holidays, []);
  assert.equal((await salary(two)).W1.salary, 0);

  // Joining and leaving: the holiday goes to those on the books that day
  await one.db.worker.create({ data: { employeeCode: 'NEW', name: 'Joined later', department: 'P', dailyWage: 700, createdAt: new Date(`${addDays(H, 1)}T06:00:00Z`) } });
  await one.db.worker.create({ data: { employeeCode: 'GONE1', name: 'Left before', department: 'P', dailyWage: 700, isActive: false, leftOn: addDays(H, -1), createdAt: new Date('2025-01-01') } });
  await one.db.worker.create({ data: { employeeCode: 'GONE2', name: 'Left after', department: 'P', dailyWage: 700, isActive: false, leftOn: addDays(H, 1), createdAt: new Date('2025-01-01') } });
  now = await salary();
  assert.equal(now.NEW.salary, 0);
  assert.equal(now.GONE1, undefined);
  assert.equal(now.GONE2.salary, 700);

  // Not paid before the day comes
  const soon = addDays(today, 1);
  await holiday(soon, { name: 'Tomorrow', paid: true });
  const thisMonth = (await call('GET', `/report/salary?month=${soon.slice(0, 7)}`, one.admin)).body.records.find((r) => r.employeeCode === 'W1');
  assert.ok(!thisMonth.dailyBreakdown.some((d) => d.date === soon));
  await call('DELETE', `/leave/holidays/${soon}`, one.admin);

  // Today: a worker on leave is not absent, and nor is anyone on a holiday
  await call('PUT', '/leave/allowance', one.admin, { days: 12 });
  if (!isSunday(today)) {
    assert.equal((await leave({ employeeCode: 'W2', from: today })).status, 201);
    const live = (await call('GET', '/attendance/live', one.admin)).body.find((w) => w.id === 'W2');
    assert.deepEqual([live.off, live.notInYet], ['leave', false]);
    const daily = (await call('GET', `/report/daily?date=${today}`, one.admin)).body;
    assert.equal(daily.summary.off, 1);
    assert.equal(daily.records.find((r) => r.employeeCode === 'W2').off, 'leave');
  }
  const onHoliday = (await call('GET', `/report/daily?date=${H}`, one.admin)).body.summary;
  assert.deepEqual([onHoliday.absent, onHoliday.off], [0, onHoliday.total]);
  assert.equal((await call('GET', `/report/month-summary?month=${month}`, one.admin)).body.days.find((d) => d.date === H).absent, 0);

  // A closed month does not move, whatever is tried
  const closing = await salary();
  const exported = await call('POST', '/settings/payroll-exports', one.admin, { month, period: month, finalize: true });
  assert.equal(exported.status, 200, JSON.stringify(exported.body));
  for (const r of [
    await leave({ from: work[8] }), await call('POST', '/leave/remove', one.admin, { ids: [mine.id] }),
    await holiday(work[9], { name: 'Late idea', paid: true }), await call('DELETE', `/leave/holidays/${H}`, one.admin),
    await leave({ employeeCode: 'W3', from: work[work.length - 1], to: addDays(days[days.length - 1], 3) }),
  ]) assert.deepEqual([r.status, r.body.code], [409, 'PAYROLL_FINALIZED'], JSON.stringify(r));
  assert.equal((await call('DELETE', '/workers/W2', one.admin)).status, 200);
  const after = await salary();
  for (const code of Object.keys(closing)) assert.equal(after[code]?.salary ?? 0, closing[code].salary, `${code} after closing`);
  assert.equal((await one.db.worker.findFirst({ where: { employeeCode: 'W2' } })).leftOn, today);
  // Reopened, it can be corrected
  await call('POST', `/settings/payroll-exports/${exported.body.id}/unfinalize`, one.admin);
  assert.deepEqual((await call('POST', '/leave/remove', one.admin, { ids: [mine.id] })).body, { removed: 1 });
  assert.deepEqual((await call('POST', '/leave/remove', one.admin, { ids: [mine.id] })).body, { removed: 0 });

  // Damage to the calendar stops the change instead of wiping the holidays
  await one.db.systemSetting.updateMany({ where: { key: 'holiday_calendar' }, data: { value: '{broken' } });
  assert.equal((await holiday(work[9], { name: 'X', paid: true })).status, 500);
  assert.equal((await one.db.systemSetting.findFirst({ where: { key: 'holiday_calendar' } })).value, '{broken');

  // The database itself refuses a paid part larger than the day
  await assert.rejects(one.db.leaveDay.create({ data: { workerId: mine.workerId, date: work[20], size: 0.5, paid: 1 } }));
  const actions = new Set((await one.db.auditLog.findMany()).map((a) => a.action));
  for (const a of ['Leave Recorded', 'Leave Removed', 'Holiday Added', 'Holiday Changed', 'Holiday Removed', 'Paid Leave Changed']) assert.ok(actions.has(a), a);
  console.log('leave end to end: ok');
} finally {
  server.kill();
  await Promise.all([one.db.$disconnect(), two.db.$disconnect(), ownerDatabase.$disconnect()]);
  await database.drop();
}
