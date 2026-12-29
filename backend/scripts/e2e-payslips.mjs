/**
 * End to end: every payslip equals the closed month, and only the right people see it. Two companies.
 * Needs a throwaway Postgres, as test:isolation does. Run: cd backend && npm run test:payslips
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
const PORT = 3033;
const U = `http://127.0.0.1:${PORT}/api`;
const database = await throwawayDatabase('payslips');
Object.assign(process.env, {
  DATABASE_URL: database.url, MULTI_COMPANY: 'true', PORT: String(PORT), NODE_ENV: 'test', LOG_LEVEL: 'error', TZ: 'UTC',
  JWT_SECRET: 'payslip-test-secret-payslip-test-secret', BIOMETRIC_ENCRYPTION_KEY: 'payslip-test-key',
});
const { createCompany } = require('../dist/core/createCompany.js');
const { ownerDatabase } = require('../dist/db.js');

const month = '2026-11'; // begins on a Sunday
const d = (n) => `${month}-${String(n).padStart(2, '0')}`;
const make = async (n) => {
  const id = await createCompany({ name: `Factory ${n}`, username: `boss${n}`, password: `boss-password-${n}`, settings: { weekly_off_days: '0', payroll_tax_rate: '3', paid_leave_days: '12', holiday_calendar: JSON.stringify([{ date: d(9), name: 'Diwali', paid: true }]) } });
  const db = new PrismaClient({ datasources: { db: { url: asCompany(database.url, id) } } });
  const { id: shiftId } = await db.shift.create({ data: { name: 'Day', startTime: '09:00', endTime: '17:00', capacity: 5 } });
  for (const [code, wage, ot] of [['W1', 700, 110], ['W2', 533.33, 66.67], ['W3', 650, 0]]) await db.worker.create({ data: { id: `${code}-${n}`, employeeCode: code, name: `${code} of ${n}`, department: 'Packing', dailyWage: wage, overtimeRate: ot, shiftId, createdAt: new Date('2025-01-01') } });
  return { db };
};
const one = await make(1);
const two = await make(2);
const punch = (code, n, from, to) => one.db.attendanceEvent.createMany({ data: [['checked-in', from], ['checked-out', to]].filter(([, t]) => t).map(([eventType, t]) => ({ workerId: `${code}-1`, eventType, workDate: d(n), shiftStart: '09:00', shiftEnd: '17:00', timestamp: new Date(`${d(n)}T${t}:00+05:30`) })) });
for (const n of [2, 3, 4, 5, 6, 7]) { await punch('W1', n, '09:00', '19:00'); await punch('W2', n, '09:20', '14:35'); }
await punch('W1', 15, '09:00', '17:00'); // a Sunday
await punch('W1', 16, '09:00', null); // never checked out
await one.db.leaveDay.createMany({ data: [{ workerId: 'W1-1', date: d(10), size: 1, paid: 1 }, { workerId: 'W1-1', date: d(11), size: 1, paid: 0 }] });
await one.db.advance.create({ data: { workerId: 'W1-1', date: d(1), amount: 5000, monthlyDeduction: 1500 } });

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
  const boss = await signIn('boss1', 'boss-password-1');
  const rival = await signIn('boss2', 'boss-password-2');
  const kiosk = (await one.db.systemSetting.findFirst({ where: { key: 'sec_kiosk_token' } })).value;
  const { companyId } = await one.db.user.create({ data: { username: 'sup1', name: 'Sup', role: 'supervisor', passwordHash: await require('bcryptjs').hash('sup-password-123', 4) } });
  await ownerDatabase.login.create({ data: { username: 'sup1', companyId } });
  const sup = await signIn('sup1', 'sup-password-123');
  const slips = (token = boss) => call('GET', `/payslips?month=${month}`, token);

  // An open month has no payslips
  assert.deepEqual((({ closed, payslips }) => ({ closed, payslips }))((await slips()).body), { closed: false, payslips: [] });
  for (const bad of ['', '2026-13', '2026-1', "2026-11'"]) assert.equal((await call('GET', `/payslips?month=${encodeURIComponent(bad)}`, boss)).status, 400);

  const closed = await call('POST', '/settings/payroll-exports', boss, { month, period: month, format: 'csv', finalize: true });
  assert.equal(closed.status, 200, JSON.stringify(closed.body));

  // Every payslip is the Salary page's figures, to the paisa
  const salary = (await call('GET', `/report/salary?month=${month}`, boss)).body;
  const made = (await slips()).body;
  assert.deepEqual([made.closed, made.held, made.factory.name], [true, [], 'Factory 1']);
  const paid = salary.records.filter((r) => r.salary > 0);
  assert.equal(made.payslips.length, paid.length);
  assert.equal(paid.length, 3, 'even W3, who only has the paid holiday');
  const p = (n) => Math.round(n * 100);
  for (const r of paid) {
    const s = made.payslips.find((x) => x.employeeCode === r.employeeCode);
    assert.deepEqual([s.totalEarned, s.toPay], [r.salary, r.finalPay], r.employeeCode);
    assert.equal(s.earned.reduce((n, l) => n + p(l.amount), 0), p(r.salary));
    assert.equal(p(s.totalEarned) - s.taken.reduce((n, l) => n + p(l.amount), 0), p(r.finalPay));
  }
  const w1 = made.payslips.find((s) => s.employeeCode === 'W1');
  assert.deepEqual([1, 2, 9, 10, 11, 12, 15, 16].map((n) => w1.days[n - 1]), ['W', 'P', 'H', 'L', 'U', 'A', 'P', 'M']);
  assert.deepEqual(w1.advance, { before: 5000, left: 3500 });
  assert.deepEqual(w1.leave, { used: 2, left: 11 });

  // Closed payslips stay as they were, whatever is changed afterwards
  const settingsBefore = (await call('GET', '/settings', boss)).body;
  assert.equal((await call('PUT', '/settings', boss, { weekly_off_days: '1', paid_leave_days: '3', holiday_calendar: JSON.stringify([{ date: d(3), name: 'New', paid: false }]) })).status, 200);
  await one.db.worker.update({ where: { id: 'W1-1' }, data: { name: 'Renamed', department: 'Printing', shiftId: null, isActive: false, leftOn: d(5) } });
  await one.db.leaveDay.create({ data: { workerId: 'W1-1', date: '2026-10-05', size: 1, paid: 1 } });
  const later = (await slips()).body;
  assert.deepEqual([later.payslips, later.holidays, later.held], [made.payslips, made.holidays, made.held]);
  await call('PUT', '/settings', boss, { weekly_off_days: settingsBefore.weekly_off_days, paid_leave_days: settingsBefore.paid_leave_days, holiday_calendar: settingsBefore.holiday_calendar });
  await one.db.worker.update({ where: { id: 'W1-1' }, data: { isActive: true, leftOn: null } });

  // Who may see them
  assert.equal((await slips(null)).status, 401);
  assert.equal((await slips(kiosk)).status, 403);
  assert.equal((await slips(sup)).status, 200);
  await call('PUT', '/settings', boss, { perm_supervisor_salary_view: 'false' });
  assert.equal((await slips(sup)).status, 403, 'the owner has hidden salaries');
  await call('PUT', '/settings', boss, { perm_supervisor_salary_view: 'true' });
  assert.deepEqual((await slips(rival)).body.payslips, [], 'another company sees none of this');

  // The name printed on top
  assert.equal((await call('PUT', '/payslips/factory', sup, { name: 'X', address: '' })).status, 403);
  assert.equal((await call('PUT', '/payslips/factory', boss, { name: ' ', address: '' })).status, 400);
  assert.equal((await call('PUT', '/payslips/factory', boss, { name: 'Test Mills', address: 'Peenya, Bengaluru' })).status, 200);
  assert.deepEqual((await slips()).body.factory, { name: 'Test Mills', address: 'Peenya, Bengaluru' });
  assert.equal((await slips(rival)).body.factory.name, 'Factory 2');
  assert.ok(!('payroll_slip_name' in (await call('GET', '/settings')).body), 'not given to someone who has not signed in');
  assert.equal(await one.db.auditLog.count({ where: { action: 'Payslip Details Changed' } }), 1);

  // --- A private link ---
  const share = (body, token = boss) => call('POST', '/payslips/share', token, { employeeCode: 'W1', month, language: 'hi', ...body });
  const open = (token, digits) => call('POST', '/payslips/shared', null, { token, digits });
  assert.equal((await share({}, null)).status, 401);
  assert.equal((await share({}, kiosk)).status, 403);
  assert.equal((await share({})).body.code, 'NO_PHONE');
  await one.db.worker.updateMany({ where: { employeeCode: { in: ['W1', 'W2'] } }, data: { phone: '+91 98765 43210' } });
  await two.db.worker.updateMany({ data: { phone: '9876543210' } });
  assert.equal((await share({ month: '2026-10' })).body.code, 'NO_PAYSLIP');
  assert.equal((await share({}, rival)).body.code, 'NO_PAYSLIP', 'the other company has its own W1');
  const first = (await share({})).body;
  assert.equal(first.phone, '919876543210');
  assert.ok(!JSON.stringify(await one.db.payslipLink.findMany()).includes(first.token), 'the link itself is not stored');
  assert.equal((await slips()).body.links.W1, 'sent');

  const seen = await open(first.token, '3210');
  assert.equal(seen.status, 200);
  assert.deepEqual([seen.body.payslip.employeeCode, seen.body.payslip.toPay, seen.body.language], ['W1', w1.toPay, 'hi']);
  assert.ok(!/W2|W3/.test(JSON.stringify(seen.body)), 'one worker only');
  assert.equal((await slips()).body.links.W1, 'opened');
  assert.equal((await open(first.token, '3210')).status, 200, 'it can be opened again');
  assert.equal(await one.db.auditLog.count({ where: { action: 'Payslip Opened' } }), 1);

  // Sent again: the old link stops
  const second = (await share({})).body;
  assert.equal((await open(first.token, '3210')).body.code, 'GONE');
  // Changing the company number, or any letter, opens nothing
  assert.equal((await open(second.token.replace(/^\d+/, String(companyId + 1)), '3210')).body.code, 'GONE');
  assert.equal((await open(`${second.token.slice(0, -1)}${second.token.endsWith('A') ? 'B' : 'A'}`, '3210')).body.code, 'GONE');
  for (const bad of ['', '321', '32100', 3210, null, '३२१०']) assert.equal((await open(second.token, bad)).status, 400);

  // Five wrong tries, even at the same moment, stop it for good
  assert.deepEqual((await open(second.token, '0000')).body.left, 4);
  assert.equal((await open(second.token, '3210')).status, 200, 'a right answer clears the count');
  const tries = await Promise.all(Array.from({ length: 12 }, (_, n) => open(second.token, String(1000 + n))));
  assert.ok(tries.every((r) => r.status === 401 || r.status === 404) && tries.filter((r) => r.status === 401).length <= 5);
  assert.equal((await open(second.token, '3210')).body.code, 'GONE', 'the right digits come too late');

  // Taken back by whoever may send it
  const stop = (body, token = boss) => call('POST', '/payslips/share/stop', token, { employeeCode: 'W1', month, ...body });
  const wrong = (await share({})).body;
  assert.equal((await open(wrong.token, '3210')).status, 200);
  assert.equal((await stop({}, null)).status, 401);
  assert.equal((await stop({}, kiosk)).status, 403);
  assert.equal((await stop({}, rival)).status, 200);
  assert.equal((await open(wrong.token, '3210')).status, 200, 'another company cannot stop it');
  assert.equal((await stop({}, sup)).status, 200);
  assert.deepEqual([(await open(wrong.token, '3210')).body.code, (await slips()).body.links.W1], ['GONE', undefined]);
  assert.equal((await stop({})).status, 200, 'stopping twice is harmless');
  assert.equal(await one.db.auditLog.count({ where: { action: 'Payslip Link Stopped', actor: 'sup1' } }), 1);

  // A month closed without its pay saved: nothing is made, sent, or opened from a link sent earlier
  await one.db.payrollExport.create({ data: { period: '2026-10', format: 'csv', workerCount: 3, status: 'finalized', finalizedAt: new Date() } });
  const october = (await call('GET', '/payslips?month=2026-10', boss)).body;
  assert.deepEqual([october.closed, october.frozen, october.payslips], [true, false, []]);
  assert.equal((await share({ month: '2026-10' })).body.code, 'NO_PAYSLIP');
  const { newToken } = require('../dist/modules/payslips/links.js');
  const early = newToken(companyId);
  await one.db.payslipLink.create({ data: { workerId: 'W1-1', month: '2026-10', language: 'en', tokenHash: require('node:crypto').createHash('sha256').update(early).digest('hex'), expiresAt: new Date(Date.now() + 86_400_000) } });
  const refusedEarly = await open(early, '3210');
  assert.deepEqual([refusedEarly.status, refusedEarly.body.payslip], [409, undefined]);

  // Too old
  const third = (await share({ employeeCode: 'W2' })).body;
  assert.equal((await open(third.token, '3210')).body.payslip.employeeCode, 'W2');
  await one.db.payslipLink.updateMany({ data: { expiresAt: new Date(Date.now() - 1000) } });
  assert.equal((await open(third.token, '3210')).body.code, 'GONE');
  const fourth = (await share({ employeeCode: 'W2' })).body;

  // Reopened, they are gone until it is closed again
  assert.equal((await call('POST', `/settings/payroll-exports/${closed.body.id}/unfinalize`, boss)).status, 200);
  assert.equal((await slips()).body.closed, false);
  assert.equal((await open(fourth.token, '3210')).body.code, 'REOPENED');
  await ownerDatabase.company.update({ where: { id: companyId }, data: { status: 'disabled' } });
  await new Promise((r) => setTimeout(r, 30_500)); // the list of companies is remembered for 30 seconds
  assert.equal((await open(fourth.token, '3210')).body.code, 'GONE', 'a switched-off company shows nothing');
  console.log('payslips end to end: ok');
} finally {
  server.kill('SIGKILL');
  await Promise.all([one.db.$disconnect(), two.db.$disconnect(), ownerDatabase.$disconnect()]);
  await database.drop();
}
