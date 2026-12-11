/**
 * End to end: salary advances. Wipes attendance and pay data, so use a throwaway database.
 * Run: cd backend && DATABASE_URL=... JWT_SECRET=... npm run test:advances
 */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { asCompany } from './lib/testDatabase.mjs';

const require = createRequire(import.meta.url);
const { PrismaClient } = require('@prisma/client');
const jwt = require('jsonwebtoken');
// The test's own setup and checks act as company 1; the server sets the company itself
const db = new PrismaClient({ datasources: { db: { url: asCompany(process.env.DATABASE_URL) } } });
const PORT = 3013;
const U = `http://127.0.0.1:${PORT}/api`;

await db.advance.deleteMany();
await db.payrollExport.deleteMany();
await db.dailyOverride.deleteMany();
await db.manualCorrection.deleteMany();
await db.punchSnapshot.deleteMany();
await db.attendanceEvent.deleteMany();
await db.worker.deleteMany();
await db.systemSetting.deleteMany({ where: { key: 'perm_supervisor_salary_view' } });
await db.systemSetting.upsert({ where: { companyId_key: { companyId: 1, key: 'payroll_tax_rate' } }, update: { value: '0' }, create: { key: 'payroll_tax_rate', value: '0' } });

const user = async (username, role) => {
  const u = await db.user.upsert({ where: { username }, update: { role }, create: { username, name: username, role } });
  return jwt.sign({ id: u.id, username, role }, process.env.JWT_SECRET, { expiresIn: '1h' });
};
const admin = await user('adv-admin', 'admin');
const supervisor = await user('adv-supervisor', 'supervisor');

// 1,000 a day, eight hours on three weekdays in October and November (weekends pay more)
const w = await db.worker.create({ data: { employeeCode: 'ADV1', name: 'Ravi', department: 'x', dailyWage: 1000 } });
for (const date of ['2026-10-05', '2026-10-06', '2026-10-07', '2026-11-02', '2026-11-03', '2026-11-04']) {
  await db.dailyOverride.create({ data: { workerId: w.id, date, hours: 8, regularHours: 8, overtimeHours: 0 } });
}

const server = spawn('node', ['dist/index.js'], { env: { ...process.env, PORT: String(PORT) }, stdio: 'ignore' });
try {
  for (let i = 0; ; i++) {
    if (await fetch(`${U}/health`).then((r) => r.ok).catch(() => false)) break;
    assert.ok(i < 100, 'server did not start');
    await sleep(100);
  }
  const call = async (path, token, body, method) => {
    const r = await fetch(U + path, {
      method: method ?? (body ? 'POST' : 'GET'),
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await r.text();
    let json = null;
    try { json = JSON.parse(text); } catch {}
    return { status: r.status, body: json, text };
  };
  const row = async (month) => (await call(`/report/salary?month=${month}`, admin)).body.records.find((r) => r.employeeCode === 'ADV1');
  const money = (r) => [r.net, r.advanceDeducted, r.finalPay, r.advanceOwed];
  const give = (body, token = admin) => call('/advances', token, { employeeCode: 'ADV1', date: '2026-10-02', ...body });
  const finalize = (month) => call('/settings/payroll-exports', admin, { month, period: month, finalize: true });
  const list = async () => (await call('/advances', admin)).body;

  const day = (await row('2026-10')).net / 3;
  assert.ok(day > 0);
  const net = day * 3;

  // Bad input and supervisors are refused
  for (const bad of [{ amount: 0 }, { amount: -5 }, { amount: 'x' }, { amount: 100, date: '02-10-2026' },
    { amount: 100, date: '2026-02-30' }, { amount: 100, monthlyDeduction: -1 }, { amount: 100, takeFrom: 'bonus' }]) {
    assert.equal((await give(bad)).status, 400, JSON.stringify(bad));
  }
  assert.equal((await give({ amount: 100, employeeCode: 'NOPE' })).status, 404);
  assert.equal((await give({ amount: 100 }, supervisor)).status, 403);
  assert.equal(await db.advance.count(), 0);

  const made = await give({ amount: 5000, monthlyDeduction: 2000, note: 'Festival' });
  assert.equal(made.status, 201, made.text);
  assert.equal(made.body.owed, 5000);

  // Preview: the month shows it, the balance does not move, September is untouched
  assert.deepEqual(money(await row('2026-10')), [net, 2000, net - 2000, 3000]);
  assert.equal((await list())[0].owed, 5000);
  assert.equal((await row('2026-09')).advanceDeducted, 0);

  // Finalizing takes it off the balance and puts it in the CSV
  const oct = await finalize('2026-10');
  assert.equal(oct.status, 200, oct.text);
  assert.equal((await list())[0].owed, 3000);
  const csv = (await call(`/settings/payroll-exports/${oct.body.id}/download`, admin)).text;
  assert.match(csv, /net,advanceDeducted,finalPay,advanceOwed,currency/);
  assert.match(csv, new RegExp(`,${net},2000,${net - 2000},3000,INR`));

  // Finalizing the same month again does not take it twice
  assert.equal((await finalize('2026-10')).status, 200);
  assert.equal((await list())[0].owed, 3000);

  // A partly repaid advance stays
  assert.equal((await call(`/advances/${made.body.id}`, admin, undefined, 'DELETE')).status, 409);

  // An advance added later does not change the finalized month
  const late = await give({ amount: 100, date: '2026-10-20' });
  // The new 100 is owed, but nothing more is taken for October
  assert.deepEqual(money(await row('2026-10')), [net, 2000, net - 2000, 3100]);
  assert.deepEqual(money(await row('2026-11')), [net, 2100, net - 2100, 1000]);
  assert.equal((await call(`/advances/${late.body.id}`, admin, undefined, 'DELETE')).status, 200);

  // Unfinalizing puts the money back, then it can be removed
  const current = (await call('/report/salary?month=2026-10', admin)).body.finalizedExportId;
  assert.equal((await call(`/settings/payroll-exports/${current}/unfinalize`, admin, {})).status, 200);
  assert.equal((await list())[0].owed, 5000);

  // Larger than the salary: nothing to pay, the rest carries on
  await give({ amount: 100000, date: '2026-11-01' });
  const nov = await row('2026-11');
  assert.equal(nov.finalPay, 0);
  assert.equal(nov.advanceDeducted, net);
  assert.equal(nov.advanceOwed, 105000 - net);

  // An advance on overtime leaves normal salary alone
  await db.dailyOverride.create({ data: { workerId: w.id, date: '2027-01-05', hours: 10, regularHours: 8, overtimeHours: 2 } });
  await db.worker.update({ where: { id: w.id }, data: { overtimeRate: 150 } });
  await db.advance.deleteMany();
  const ot = await give({ amount: 1000, date: '2027-01-01', takeFrom: 'ot' });
  assert.equal(ot.body.takeFrom, 'ot');
  const jan = await row('2027-01');
  assert.deepEqual([jan.overtimePay, jan.advanceDeducted, jan.finalPay, jan.advanceOwed], [300, 300, jan.net - 300, 700]);
  await db.advance.deleteMany();
  await give({ amount: 105000, date: '2026-11-01' });

  // Totals add up
  const report = (await call('/report/salary?month=2026-11', admin)).body;
  assert.equal(report.totalAdvance, net);
  assert.equal(report.totalFinal, 0);

  // Supervisors see advances only while they may see salary
  assert.equal((await call('/advances', supervisor)).status, 200);
  await db.systemSetting.create({ data: { key: 'perm_supervisor_salary_view', value: 'false' } });
  assert.equal((await call('/advances', supervisor)).status, 403);
  await db.systemSetting.delete({ where: { companyId_key: { companyId: 1, key: 'perm_supervisor_salary_view' } } });

  assert.ok(await db.auditLog.findFirst({ where: { actor: 'adv-admin', action: 'Advance Added' } }));
  console.log('salary advance end to end checks passed');
} finally {
  server.kill();
  await db.$disconnect();
}
