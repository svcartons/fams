// The shared database keeps companies apart, and stays that way as tables are added.
// Needs TEST_PG (see scripts/lib/testDatabase.mjs). Run: npm run test:shared
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { asCompany, throwawayDatabase } from './lib/testDatabase.mjs';

const require = createRequire(import.meta.url);
const { Prisma, PrismaClient } = require('@prisma/client');

/** Tables outside row security: the company list, the username list, the owner's error reports. */
const OWNER_TABLES = ['companies', 'logins', 'error_reports', 'pilot_requests', '_prisma_migrations'];
const OWNER_MODELS = ['Company', 'Login'];
/** Links Prisma cannot declare, kept in SQL (see schema.prisma). */
const SQL_ONLY_LINKS = [
  'User_company_worker_fkey',
  'Worker_company_shift_fkey',
  'AttendanceEvent_company_terminal_fkey',
  'PunchSnapshot_company_event_fkey',
];

const pass = (name) => console.log(`PASS ${name}`);
const database = await throwawayDatabase('shared');
const client = (url) => new PrismaClient({ datasources: { db: { url } } });
const plain = client(database.url);
const one = client(asCompany(database.url, 1));
const three = client(asCompany(database.url, 3));

try {
  // Every company model, and every company table, is covered
  const models = Prisma.dmmf.datamodel.models;
  const missing = models.filter((m) => !OWNER_MODELS.includes(m.name) && !m.fields.some((f) => f.name === 'companyId'));
  assert.deepEqual(missing.map((m) => m.name), [], 'models without companyId');
  const companyTables = models.filter((m) => !OWNER_MODELS.includes(m.name)).map((m) => m.dbName ?? m.name).sort();

  // error_reports is made by the server when first needed; make it now so it is checked too
  await plain.$executeRawUnsafe('CREATE TABLE IF NOT EXISTS error_reports (id serial PRIMARY KEY)');
  const tables = await plain.$queryRaw`
    SELECT c.relname AS name, c.relrowsecurity AS enabled, c.relforcerowsecurity AS forced,
      EXISTS (SELECT 1 FROM information_schema.columns k WHERE k.table_schema = 'public' AND k.table_name = c.relname AND k.column_name = 'company_id') AS "hasCompany",
      EXISTS (SELECT 1 FROM pg_policies p WHERE p.tablename = c.relname AND p.policyname = 'company_only'
        AND p.qual LIKE '%app.company_id%' AND p.with_check LIKE '%app.company_id%') AS "hasPolicy"
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind = 'r' ORDER BY 1`;
  const guarded = tables.filter((t) => !OWNER_TABLES.includes(t.name));
  assert.deepEqual(guarded.map((t) => t.name).sort(), companyTables, 'every table is a known company table or an owner table');
  for (const t of guarded) {
    assert.ok(t.hasCompany && t.enabled && t.forced && t.hasPolicy, `${t.name} lacks company_id or forced row security`);
  }
  pass(`all ${guarded.length} company tables have company_id and forced row security`);

  const links = await plain.$queryRaw`SELECT conname FROM pg_constraint WHERE contype = 'f'`;
  for (const name of SQL_ONLY_LINKS) assert.ok(links.some((l) => l.conname === name), `missing ${name}`);
  pass('the links Prisma cannot declare are in the database');

  // Company 1's data
  const shift = await one.shift.create({ data: { name: 'Day', startTime: '09:00', endTime: '17:00', capacity: 10 } });
  const terminal = await one.mobileTerminal.create({ data: { name: 'Gate', pairingCode: '111111', status: 'active' } });
  const e1 = await one.worker.create({ data: { employeeCode: 'E1', name: 'First', department: 'x', shiftId: shift.id } });
  const e2 = await one.worker.create({ data: { employeeCode: 'E2', name: 'Second', department: 'x' } });
  await one.user.create({ data: { username: 'boss', name: 'Boss', role: 'admin', workerId: e1.id, email: 'boss@first.example' } });
  const punch = await one.attendanceEvent.create({ data: { workerId: e1.id, eventType: 'CHECK_IN', clientEventId: 'c1', terminalId: terminal.id } });
  await one.punchSnapshot.create({ data: { workerId: e1.id, eventId: punch.id, kind: 'punch', takenAt: new Date(), image: 'enc:v1:x' } });
  const loose = await one.attendanceEvent.create({ data: { workerId: e1.id, eventType: 'CHECK_OUT' } });
  await one.systemSetting.create({ data: { key: 'sec_jwt_expiry', value: '8h' } });
  await one.dailyOverride.create({ data: { workerId: e1.id, date: '2026-12-01', hours: 8 } });
  await one.manualCorrection.create({ data: { workerId: e1.id, requestedBy: 'boss', reason: 'forgot' } });
  await one.auditLog.create({ data: { actor: 'boss', action: 'x', target: 'y', details: 'z' } });
  await one.payrollExport.create({ data: { period: '2026-11', format: 'csv', workerCount: 2 } });
  const advance = await one.advance.create({ data: { workerId: e1.id, date: '2026-12-01', amount: 500 } });
  await one.advanceRepayment.create({ data: { advanceId: advance.id, period: '2026-11', amount: 100 } });
  await one.advanceAgreement.create({ data: { advanceId: advance.id, agreed: true, amount: 500, takeFrom: 'salary', totalOwed: 400, language: 'en', liveCheck: true } });
  const plan = await one.festivalPlan.create({ data: { name: 'Pongal', askFrom: '2026-12-28', closedFrom: '2027-01-14', closedTo: '2027-01-15', needed: 5 } });
  await one.festivalAnswer.create({ data: { planId: plan.id, workerId: e1.id, going: false } });

  // With no company set, every company table is empty and cannot be written
  for (const table of companyTables) {
    const [{ n }] = await plain.$queryRawUnsafe(`SELECT count(*)::int AS n FROM "${table}"`);
    assert.equal(n, 0, `${table} shows rows with no company set`);
  }
  await assert.rejects(plain.shift.create({ data: { name: 'x', startTime: '1', endTime: '2', capacity: 1 } }));
  pass('with no company set, every company table reads as empty and refuses writes');

  // Company 3 may use the same names as company 1
  await plain.$executeRaw`INSERT INTO companies (id, name) VALUES (3, 'Third')`;
  const w3 = await three.worker.create({ data: { employeeCode: 'E1', name: 'Other', department: 'x' } });
  await three.shift.create({ data: { name: 'Day', startTime: '08:00', endTime: '16:00', capacity: 5 } });
  await three.systemSetting.create({ data: { key: 'sec_jwt_expiry', value: '1h' } });
  await three.attendanceEvent.create({ data: { workerId: w3.id, eventType: 'CHECK_IN', clientEventId: 'c1' } });
  // Emails are unique within a company only: another company cannot test or claim them
  await three.user.create({ data: { username: 'boss3', name: 'Boss', role: 'admin', email: 'boss@first.example' } });
  await assert.rejects(three.user.create({ data: { username: 'boss3b', name: 'Boss', role: 'admin', email: 'boss@first.example' } }));
  assert.equal((await three.systemSetting.findFirst()).value, '1h');
  assert.equal((await one.systemSetting.findFirst()).value, '8h');
  pass('two companies use the same employee code, shift name, setting, device event id and email');

  // Not even direct SQL links company 3's rows to company 1's
  const refused = async (label, sql) => {
    await assert.rejects(three.$executeRawUnsafe(sql), (e) => /23503|foreign key/i.test(`${e.message} ${e.meta?.code}`), label);
    pass(`refused: ${label}`);
  };
  await refused('a punch for company 1 worker', `INSERT INTO "AttendanceEvent" (id, "workerId", "eventType") VALUES ('x1', '${e1.id}', 'CHECK_IN')`);
  await refused('a login linked to company 1 worker', `INSERT INTO "User" (id, username, name, "workerId", "updatedAt") VALUES ('x2', 'x2', 'x', '${e2.id}', now())`);
  await refused('own worker moved onto company 1 shift', `UPDATE "Worker" SET "shiftId" = '${shift.id}' WHERE id = '${w3.id}'`);
  await refused('a punch from company 1 kiosk', `INSERT INTO "AttendanceEvent" (id, "workerId", "eventType", "terminalId") VALUES ('x3', '${w3.id}', 'CHECK_IN', '${terminal.id}')`);
  await refused('a photo attached to company 1 punch', `INSERT INTO "PunchSnapshot" (id, "workerId", kind, "takenAt", image, "eventId") VALUES ('x4', '${w3.id}', 'punch', now(), 'x', '${loose.id}')`);
  await refused('a correction for company 1 worker', `INSERT INTO "ManualCorrection" (id, "workerId", "requestedBy", reason, "updatedAt") VALUES ('x5', '${e1.id}', 'x', 'y', now())`);
  await refused('an override for company 1 worker', `INSERT INTO "DailyOverride" (id, "workerId", date, hours, "updatedAt") VALUES ('x6', '${e1.id}', '2026-12-02', 8, now())`);
  await refused('an advance for company 1 worker', `INSERT INTO "Advance" (id, "workerId", date, amount) VALUES ('x8', '${e1.id}', '2026-12-01', 5)`);
  await refused('a repayment of company 1 advance', `INSERT INTO "AdvanceRepayment" (id, "advanceId", period, amount) VALUES ('x9', '${advance.id}', '2026-12', 5)`);
  await refused('an answer about company 1 advance', `INSERT INTO "AdvanceAgreement" (id, "advanceId", agreed, amount, "takeFrom", "totalOwed", language, "liveCheck") VALUES ('x11', '${advance.id}', false, 5, 'salary', 5, 'en', true)`);
  await refused('an answer in company 1 festival plan', `INSERT INTO "FestivalAnswer" (id, "planId", "workerId", going) VALUES ('x10', '${plan.id}', '${w3.id}', true)`);
  await assert.rejects(three.$executeRawUnsafe(`INSERT INTO "Worker" (id, company_id, "workerId", name, department, "updatedAt") VALUES ('x7', 1, 'E9', 'x', 'x', now())`));
  assert.equal(await three.$executeRawUnsafe(`UPDATE "Worker" SET company_id = 1 WHERE id = '${w3.id}'`).catch(() => 'refused'), 'refused');
  assert.equal(await three.$executeRawUnsafe(`DELETE FROM "Worker" WHERE id = '${e2.id}'`), 0);
  pass('refused: writing a row as company 1, moving a row to it, deleting its rows');

  assert.deepEqual((await three.worker.findMany()).map((w) => w.id), [w3.id]);
  assert.equal(await one.worker.count(), 2);
  pass('each company sees only its own workers');

  // The app's own database client, on the same database
  execFileSync(process.execPath, ['scripts/test-company-database.mjs'], {
    env: { ...process.env, TEST_DATABASE_URL: database.url }, stdio: 'inherit',
  });
  console.log('shared database checks passed');
} finally {
  await Promise.all([plain, one, three].map((c) => c.$disconnect()));
  await database.drop();
}
