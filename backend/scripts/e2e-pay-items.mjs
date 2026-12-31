/**
 * End to end: bonus and deductions reach the salary page, the salary file and the payslip as one sum.
 * Needs a throwaway Postgres, as test:isolation does. Run: cd backend && npm run test:pay-items
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { asCompany, throwawayDatabase } from './lib/testDatabase.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const { PrismaClient } = require('@prisma/client');
const PORT = 3034;
const U = `http://127.0.0.1:${PORT}/api`;
const database = await throwawayDatabase('payitems');
Object.assign(process.env, {
  DATABASE_URL: database.url, MULTI_COMPANY: 'true', PORT: String(PORT), NODE_ENV: 'test', LOG_LEVEL: 'error', TZ: 'UTC',
  JWT_SECRET: 'pay-item-test-secret-pay-item-test-secret', BIOMETRIC_ENCRYPTION_KEY: 'pay-item-test-key',
});
const { createCompany } = require('../dist/core/createCompany.js');
const { ownerDatabase } = require('../dist/db.js');
const month = '2026-11';
const make = async (n) => {
  const id = await createCompany({ name: `Factory ${n}`, username: `boss${n}`, password: `boss-password-${n}`, settings: { weekly_off_days: '0', payroll_tax_rate: '10', weekendOT: 'false' } });
  const db = new PrismaClient({ datasources: { db: { url: asCompany(database.url, id) } } });
  for (const code of ['W1', 'W2', 'W3']) await db.worker.create({ data: { id: `${code}-${n}`, employeeCode: code, name: `${code} of ${n}`, department: 'Packing', dailyWage: 500, overtimeRate: 50, createdAt: new Date('2025-01-01') } });
  return { db, id };
};
const one = await make(1);
const two = await make(2);
// Four full days each: 2,000 earned, 1,800 after tax
for (const code of ['W1', 'W2']) for (const day of ['02', '03', '04', '05']) await one.db.dailyOverride.create({ data: { workerId: `${code}-1`, date: `${month}-${day}`, hours: 8, regularHours: 8, overtimeHours: 0 } });
const server = spawn(process.execPath, ['dist/index.js'], { cwd: root, env: process.env, stdio: ['ignore', 'ignore', 'inherit'] });
try {
  for (let i = 0; !(await fetch(`${U}/health`).then((r) => r.ok).catch(() => false)); i++) {
    assert.ok(i < 100, 'server did not start');
    await new Promise((r) => setTimeout(r, 100));
  }
  const call = async (method, url, token, body) => {
    const r = await fetch(U + url, { method, headers: { 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }) }, body: body && JSON.stringify(body) });
    const text = await r.text();
    let json; try { json = JSON.parse(text); } catch { json = text; }
    return { status: r.status, body: json };
  };
  const signIn = async (username, password) => (await call('POST', '/auth/login', null, { username, password })).body.token;
  const boss = await signIn('boss1', 'boss-password-1');
  const rival = await signIn('boss2', 'boss-password-2');
  const kiosk = (await one.db.systemSetting.findFirst({ where: { key: 'sec_kiosk_token' } })).value;
  await one.db.user.create({ data: { username: 'sup1', name: 'Sup', role: 'supervisor', passwordHash: await require('bcryptjs').hash('sup-password-123', 4) } });
  await ownerDatabase.login.create({ data: { username: 'sup1', companyId: one.id } });
  const sup = await signIn('sup1', 'sup-password-123');
  const add = (kind, amount, o = {}, token = boss) => call('POST', '/pay-items', token, { id: randomUUID(), employeeCode: 'W1', month, kind, amount, reason: `${kind} test`, ...o });
  const report = async (token = boss) => (await call('GET', `/report/salary?month=${month}`, token)).body;
  const w = async (code = 'W1') => (await report()).records.find((r) => r.employeeCode === code);
  const pay = async (code) => { const r = await w(code); return [r.salary, r.tax, r.net, r.bonus, r.deductions, r.advanceDeducted, r.finalPay]; };
  assert.deepEqual(await pay(), [2000, 200, 1800, 0, 0, 0, 1800]);

  // Who may
  assert.equal((await add('bonus', 1, {}, null)).status, 401);
  assert.equal((await add('bonus', 1, {}, kiosk)).status, 403);
  assert.equal((await add('bonus', 1, {}, sup)).status, 403, 'off until the admin allows it');
  await call('PUT', '/settings', boss, { perm_supervisor_pay_items: 'true', perm_supervisor_salary_view: 'false' });
  assert.equal((await add('bonus', 1, {}, sup)).status, 403, 'not without seeing salaries');
  await call('PUT', '/settings', boss, { perm_supervisor_salary_view: 'true' });
  assert.equal((await add('bonus', 1000, { reason: 'Diwali' }, sup)).status, 201);
  assert.equal((await add('bonus', 5, {}, rival)).status, 201);
  assert.equal((await two.db.payItem.count()), 1, 'saved in the other company, for its own W1');

  // The bonus is not taxed
  assert.deepEqual(await pay(), [2000, 200, 1800, 1000, 0, 0, 2800]);
  // The same press sent twice, and at the same moment, is one entry
  const id = randomUUID();
  await Promise.all([1, 2, 3].map(() => add('deduction', 300, { id, reason: 'Canteen' })));
  assert.deepEqual(await pay(), [2000, 200, 1800, 1000, 300, 0, 2500]);
  // No more than is left, to the paisa, even from two people together
  const refused = await add('deduction', 2500.01);
  assert.deepEqual([refused.status, refused.body.code], [409, 'TOO_MUCH']);
  assert.match(refused.body.error, /₹2,500 left to pay/);
  assert.deepEqual((await Promise.all([1500, 1500].map((n) => add('deduction', n, { employeeCode: 'W2' })))).map((r) => r.status).sort(), [201, 409]);
  assert.equal((await add('deduction', 1, { employeeCode: 'W3' })).status, 409, 'nothing earned, nothing to take');
  assert.equal((await add('bonus', 1, { employeeCode: 'nobody' })).status, 404);

  // An advance comes from wages only: 1,800 of the 5,000, less nothing, and the bonus stays
  await one.db.advance.create({ data: { workerId: 'W1-1', date: `${month}-01`, amount: 5000 } });
  assert.deepEqual(await pay(), [2000, 200, 1800, 1000, 300, 1800, 700]);
  // A day is corrected away: the advance gives way first, so the pay does not go below zero
  await one.db.advance.create({ data: { workerId: 'W2-1', date: `${month}-01`, amount: 5000 } });
  assert.deepEqual((await pay('W2')).slice(4), [1500, 300, 0]);
  await one.db.dailyOverride.deleteMany({ where: { workerId: 'W2-1', date: { in: [`${month}-02`] } } });
  assert.deepEqual((await pay('W2')).slice(4), [1500, 0, -150]);
  const close = () => call('POST', '/settings/payroll-exports', boss, { month, period: month, finalize: true });
  const blocked = await close();
  assert.deepEqual([blocked.status, blocked.body.code], [409, 'BELOW_ZERO']);
  assert.match(blocked.body.error, /W2 of 1/);
  assert.equal(await one.db.payrollExport.count(), 0);
  assert.equal(await one.db.advanceRepayment.count(), 0, 'a refused closing records nothing');
  // Nor is a draft made that tells someone to pay less than nothing; the deduction stays for the owner to correct
  const draft = await call('POST', '/settings/payroll-exports', boss, { month, period: month, finalize: false });
  assert.deepEqual([draft.status, draft.body.code], [409, 'BELOW_ZERO']);
  assert.equal(await one.db.payrollExport.count(), 0);
  assert.equal((await w('W2')).payItems.length, 1);
  // Only whole months close: by dates, bonus and advances would be left out and the month then blocked
  for (const body of [{ from: `${month}-01`, to: `${month}-30` }, { from: `${month}-08`, to: `${month}-14` }, { period: `${month}-01_to_${month}-30` }]) {
    const range = await call('POST', '/settings/payroll-exports', boss, { ...body, finalize: true });
    assert.deepEqual([range.status, range.body.code], [409, 'WHOLE_MONTH'], JSON.stringify(body));
  }
  await call('PUT', '/settings', boss, { payroll_period: 'weekly' });
  assert.equal((await call('POST', '/settings/payroll-exports', boss, { finalize: true })).body.code, 'WHOLE_MONTH', 'a weekly cycle and no month');
  await call('PUT', '/settings', boss, { payroll_period: 'monthly' });
  assert.equal(await one.db.payrollExport.count(), 0);
  const w2 = (await w('W2')).payItems[0].id;
  assert.equal((await call('DELETE', `/pay-items/${w2}`, rival)).status, 200);
  assert.equal((await w('W2')).payItems.length, 1, 'another company cannot remove it');
  assert.equal((await call('DELETE', `/pay-items/${w2}`, boss)).status, 200);
  await add('deduction', 700, { reason: 'Damage' });
  const bonus = (await w()).payItems.find((i) => i.kind === 'bonus').id;

  // Closed: file, page and payslip agree, and nothing can change
  const before = await pay();
  assert.deepEqual(before, [2000, 200, 1800, 1000, 1000, 1800, 0]);
  const closed = await close();
  assert.equal(closed.status, 200, JSON.stringify(closed.body));
  assert.deepEqual(await pay(), before);
  const [head, ...rows] = (await call('GET', `/settings/payroll-exports/${closed.body.id}/download`, boss)).body.trim().split('\n');
  const line = Object.fromEntries(head.split(',').map((h, i) => [h, rows.find((r) => r.startsWith('W1,')).split(',')[i]]));
  assert.deepEqual([line.bonus, line.deductions, line.finalPay], ['1000', '1000', '0']);
  const slip = (await call('GET', `/payslips?month=${month}`, boss)).body;
  assert.deepEqual(slip.held, []);
  const mine = slip.payslips.find((s) => s.employeeCode === 'W1');
  assert.deepEqual([mine.totalEarned, mine.totalTaken, mine.toPay], [3000, 3000, 0]);
  assert.equal((await add('bonus', 5)).body.code, 'PAYROLL_FINALIZED');
  assert.equal((await call('DELETE', `/pay-items/${bonus}`, boss)).body.code, 'PAYROLL_FINALIZED');

  // The database refuses it too, and a later raise changes neither the page nor the payslip
  await assert.rejects(one.db.payItem.create({ data: { id: randomUUID(), workerId: 'W1-1', month, kind: 'bonus', amount: 5, reason: 'x' } }), /PAYROLL_FINALIZED/);
  await assert.rejects(one.db.payItem.deleteMany({ where: { workerId: 'W1-1' } }), /PAYROLL_FINALIZED/);
  await one.db.worker.update({ where: { id: 'W1-1' }, data: { dailyWage: 900 } });
  assert.deepEqual(await pay(), before);
  const again = (await call('GET', `/payslips?month=${month}`, boss)).body;
  assert.equal(again.frozen, true);
  assert.deepEqual(again.payslips.find((s) => s.employeeCode === 'W1'), mine);

  // A month stored before bonus and deductions existed still opens, on the page and as payslips
  const now = await report();
  const old = { ...now, periodLabel: '2026-10', from: '2026-10-01', to: '2026-10-31', records: now.records.filter((r) => r.employeeCode === 'W2').map(({ payItems, bonus, deductions, ...r }) => ({ ...r, dailyBreakdown: r.dailyBreakdown.map((b) => ({ ...b, date: b.date.replace('-11-', '-10-') })) })) };
  delete old.totalBonus; delete old.totalDeductions;
  await one.db.payrollExport.create({ data: { period: '2026-10', format: 'CSV', workerCount: 1, status: 'finalized', finalizedAt: new Date(), reportSnapshot: JSON.stringify(old) } });
  const october = await call('GET', '/report/salary?month=2026-10', boss);
  assert.deepEqual([october.status, october.body.totalBonus, october.body.records[0].bonus, october.body.records[0].payItems, october.body.warning], [200, 0, 0, [], null]);
  const octoberSlips = await call('GET', '/payslips?month=2026-10', boss);
  assert.deepEqual([octoberSlips.status, octoberSlips.body.payslips.length, octoberSlips.body.held], [200, 1, []]);
  assert.equal(octoberSlips.body.payslips[0].toPay, old.records[0].finalPay);

  // A bonus added while the month is being closed is in the closed pay, or refused: never lost
  for (let i = 0; i < 6; i++) {
    const m = `2026-0${i + 1}`;
    await one.db.dailyOverride.create({ data: { workerId: 'W3-1', date: `${m}-05`, hours: 8, regularHours: 8, overtimeHours: 0 } });
    const [closing, adding] = await Promise.all([
      call('POST', '/settings/payroll-exports', boss, { month: m, period: m, finalize: true }),
      add('bonus', 111, { month: m, employeeCode: 'W3' }),
    ]);
    assert.equal(closing.status, 200, JSON.stringify(closing.body));
    assert.ok([201, 409].includes(adding.status), JSON.stringify(adding.body));
    const shown = (await call('GET', `/report/salary?month=${m}`, boss)).body.records.find((r) => r.employeeCode === 'W3');
    assert.equal(shown.bonus, adding.status === 201 ? 111 : 0, m);
    await one.db.auditLog.deleteMany({ where: { action: 'Bonus Added', details: { contains: `for ${m}` } } });
  }

  // A bonus can go when the advance gives way: 1,800 wages, 1,000 bonus, 300 off, advance 1,800 leaves 700; without it 1,500 is taken back and 0 left
  await one.db.worker.create({ data: { id: 'W4-1', employeeCode: 'W4', name: 'W4 of 1', department: 'Packing', dailyWage: 500, overtimeRate: 50, createdAt: new Date('2025-01-01') } });
  const august = async () => (await call('GET', '/report/salary?month=2026-08', boss)).body.records.find((r) => r.employeeCode === 'W4');
  for (const day of ['03', '04', '05', '06']) await one.db.dailyOverride.create({ data: { workerId: 'W4-1', date: `2026-08-${day}`, hours: 8, regularHours: 8, overtimeHours: 0 } });
  const w4 = { month: '2026-08', employeeCode: 'W4' };
  await add('bonus', 1000, w4); await add('deduction', 300, w4);
  // Deductions of 2,000 lean on the bonus, for the wages are 1,800: it cannot be pulled away
  await add('deduction', 1700, w4);
  const heavy = (await august()).payItems;
  assert.equal((await call('DELETE', `/pay-items/${heavy.find((i) => i.kind === 'bonus').id}`, boss)).body.code, 'TOO_MUCH');
  assert.equal((await call('DELETE', `/pay-items/${heavy.find((i) => i.amount === 1700).id}`, boss)).status, 200);
  await one.db.advance.create({ data: { workerId: 'W4-1', date: '2026-08-01', amount: 5000 } });
  const leaning = await august();
  assert.deepEqual([leaning.advanceDeducted, leaning.finalPay], [1800, 700]);
  assert.equal((await call('DELETE', `/pay-items/${leaning.payItems.find((i) => i.kind === 'bonus').id}`, boss)).status, 200);
  const after = await august();
  assert.deepEqual([after.bonus, after.advanceDeducted, after.finalPay], [0, 1500, 0]);
  await one.db.auditLog.deleteMany({ where: { details: { contains: 'for 2026-08' } } });

  // A few days closed by an older version: they stay readable, and a bonus for that month is refused, not an error
  const days = await one.db.payrollExport.create({ data: { period: '2025-10-08 to 2025-10-14', format: 'CSV', workerCount: 3, status: 'finalized', finalizedAt: new Date(), filename: 'days.csv', csvContent: 'kept' } });
  const inside = await add('bonus', 10, { month: '2025-10' });
  assert.deepEqual([inside.status, inside.body.code], [409, 'PAYROLL_FINALIZED']);
  assert.match(inside.body.error, /2025-10-08 to 2025-10-14/);
  assert.equal((await call('GET', `/settings/payroll-exports/${days.id}/download`, boss)).body, 'kept');
  assert.equal((await call('GET', '/report/salary?from=2025-10-08&to=2025-10-14', boss)).status, 200);

  // The audit log: someone the owner hides salaries from sees who and when, not how much or why
  assert.equal((await call('PUT', '/workers/W3', boss, { dailyWage: 777 })).status, 200);
  // Typed reasons can name pay without a rupee sign, on several lines or with our own words in them
  const typed = 'raise pay to 654. Workers: 654\nthen 654';
  assert.equal((await call('POST', '/report/salary/override', boss, { employeeCode: 'W3', date: '2026-07-01', hours: 8, reason: typed })).status, 200);
  assert.equal((await call('POST', '/report/salary/override/bulk', boss, { date: '2026-07-02', employeeCodes: ['W3'], reason: typed })).status, 200);
  await call('PUT', '/settings', boss, { perm_supervisor_view_audit: 'true' });
  const seen = async (token) => (await call('GET', '/audit?limit=500', token)).body;
  const money = /1,000|Diwali|Canteen|777|654/;
  assert.match(JSON.stringify(await seen(sup)), money, 'allowed to see salaries');
  await call('PUT', '/settings', boss, { perm_supervisor_salary_view: 'false' });
  const hidden = await seen(sup);
  assert.doesNotMatch(JSON.stringify(hidden), money);
  const bonusRow = hidden.find((l) => l.action === 'Bonus Added');
  assert.deepEqual([bonusRow.target, bonusRow.details, bonusRow.hash, bonusRow.previousHash], ['W1 of 1 (W1)', 'Pay details are hidden', null, null]);
  assert.equal(hidden.find((l) => l.action === 'Salary Override').details, 'Manual override for 2026-07-01: 8 hrs. Reason: (hidden)');
  assert.match(hidden.find((l) => l.action === 'Marked Present').details, /^Full shift, no overtime, for 2026-07-02\. Reason: \(hidden\)\. Workers: .*\(W3\)$/);
  assert.match(JSON.stringify(await seen(boss)), money, 'the admin still sees it, and it is stored as before');
  assert.ok((await one.db.auditLog.findUnique({ where: { id: bonusRow.id } })).details.includes('Diwali'));
  assert.equal((await call('GET', '/settings/audit-export', sup)).status, 403);
  await call('PUT', '/settings', boss, { perm_supervisor_salary_view: 'true' });

  // Everything is on record
  const log = await one.db.auditLog.findMany({ where: { action: { in: ['Bonus Added', 'Deduction Added', 'Deduction Removed'] } } });
  assert.equal(log.length, 5);
  assert.ok(log.some((l) => l.actor === 'sup1' && l.details === '₹1,000 for 2026-11: Diwali'));
  console.log('bonus and deductions end to end: ok');
} finally {
  server.kill('SIGKILL');
  await Promise.all([one.db.$disconnect(), two.db.$disconnect(), ownerDatabase.$disconnect()]);
  await database.drop();
}
