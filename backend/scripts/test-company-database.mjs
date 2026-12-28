// Checks that the app's database client keeps companies apart.
//
// Needs a throwaway database with every migration applied, reached as a user that owns
// the tables but cannot bypass row security, holding company 1's sample data:
//   TEST_DATABASE_URL=postgresql://user:pass@127.0.0.1:5440/rehearse node scripts/test-company-database.mjs
// It adds company 2 and removes it again at the end.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const url = process.env.TEST_DATABASE_URL;
if (!url) {
  console.error('Set TEST_DATABASE_URL to a throwaway database');
  process.exit(1);
}
process.env.DATABASE_URL = url;
process.env.BIOMETRIC_ENCRYPTION_KEY ||= 'test-key-for-company-database-check';
delete process.env.MULTI_COMPANY;

const require = createRequire(import.meta.url);
const { default: prisma, companyId, settingKey, workerCode, deviceEvent } = require('../dist/db.js');
const { runAsCompany } = require('../dist/core/tenant.js');
const { encryptPhoto } = require('../dist/utils/facePhotos.js');
const { PrismaClient } = require('@prisma/client');

const admin = new PrismaClient({ datasources: { db: { url } } });
const one = { id: 1, name: 'Company 1', dbName: '', isFirst: true };
const two = { id: 2, name: 'Company 2', dbName: '', isFirst: false };
const as = (company, fn) => runAsCompany(company, async () => await fn());
const multi = (on) => (on ? (process.env.MULTI_COMPANY = 'true') : delete process.env.MULTI_COMPANY);
const pass = (name) => console.log(`PASS ${name}`);

async function cleanup() {
  multi(true);
  await as(two, async () => {
    await prisma.$transaction(async (tx) => {
      await tx.attendanceEvent.deleteMany();
      await tx.systemSetting.deleteMany();
      await tx.worker.deleteMany();
      await tx.shift.deleteMany();
    });
  }).catch(() => {});
  // The parent drops this disposable database. Company history must survive worker deletion.
}

await cleanup(); // a run that crashed may have left company 2 behind
try {
  await admin.$executeRaw`INSERT INTO companies (id, name, status, is_first) VALUES (2, 'Company 2', 'active', false) ON CONFLICT DO NOTHING`;

  multi(false);
  const ownWorkers = await prisma.worker.count();
  assert.ok(ownWorkers > 0, 'sample data needed');
  assert.equal(companyId(), 1);
  pass(`one company: no context means company 1 (${ownWorkers} workers)`);

  multi(true);
  await assert.rejects(prisma.worker.count(), /No company/);
  assert.throws(() => prisma.$transaction(async () => 1), /No company/);
  pass('several companies: no context is refused');

  const created = await as(two, () =>
    prisma.worker.create({
      data: { employeeCode: 'E1', name: 'Two', department: 'x', avatarPhoto: encryptPhoto('data:image/png;base64,AAAA') },
    }),
  );
  assert.equal(created.companyId, 2);
  assert.equal(created.avatarPhoto, 'data:image/png;base64,AAAA');
  assert.equal(await as(two, () => prisma.worker.count()), 1);
  assert.equal(await as(one, () => prisma.worker.count()), ownWorkers);
  pass('company 2 writes its own rows, reuses code E1, and sees only them');

  const stored = await as(two, () => prisma.$queryRaw`SELECT "avatarPhoto" FROM "Worker"`);
  assert.equal(stored.length, 1);
  assert.match(stored[0].avatarPhoto, /^enc:v1:/);
  const viaInclude = await as(two, () => prisma.shift.create({ data: { name: 'S', startTime: '09:00', endTime: '17:00', capacity: 5, workers: { connect: { id: created.id } } }, include: { workers: true } }));
  assert.equal(viaInclude.workers[0].avatarPhoto, 'data:image/png;base64,AAAA');
  pass('face photos stay encrypted on disk and plain to the app, nested reads too');

  assert.equal(Number((await as(two, () => prisma.$queryRawUnsafe('SELECT count(*) AS n FROM "Worker"')))[0].n), 1);
  assert.equal(Number((await as(one, () => prisma.$queryRaw`SELECT count(*) AS n FROM "Worker"`))[0].n), ownWorkers);
  pass('raw SQL sees only its own company');

  const someoneElse = await as(one, () => prisma.worker.findFirst());
  assert.equal(await as(two, () => prisma.worker.findUnique({ where: { id: someoneElse.id } })), null);
  assert.equal((await as(two, () => prisma.worker.updateMany({ data: { name: 'x' } }))).count, 1);
  await assert.rejects(as(two, () => prisma.worker.update({ where: { id: someoneElse.id }, data: { name: 'stolen' } })));
  assert.equal((await as(two, () => prisma.worker.deleteMany({ where: { id: someoneElse.id } }))).count, 0);
  assert.equal(await as(two, () => prisma.$executeRaw`UPDATE "Worker" SET name = 'stolen' WHERE id = ${someoneElse.id}`), 0);
  assert.equal((await as(one, () => prisma.worker.findUnique({ where: { id: someoneElse.id } }))).name, someoneElse.name);
  pass("company 2 cannot read, change or delete company 1's worker");

  await assert.rejects(as(two, () => prisma.attendanceEvent.create({ data: { workerId: someoneElse.id, eventType: 'check_in', method: 'manual', timestamp: new Date() } })));
  pass("company 2 cannot punch for company 1's worker");

  const inTx = await as(two, () =>
    prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${created.id}))`;
      await tx.worker.update({ where: { id: created.id }, data: { name: 'Locked' } });
      return tx.worker.count();
    }),
  );
  assert.equal(inTx, 1);
  await assert.rejects(
    as(two, () =>
      prisma.$transaction(async (tx) => {
        await tx.worker.update({ where: { id: created.id }, data: { name: 'Lost' } });
        throw new Error('stop');
      }),
    ),
    /stop/,
  );
  assert.equal((await as(two, () => prisma.worker.findUnique({ where: { id: created.id } }))).name, 'Locked');
  pass('transactions keep the company, take locks, and roll back');

  await assert.rejects(as(two, () => prisma.$transaction([prisma.worker.count()])), /Pass a function/);
  pass('list-style transactions are refused');

  // made inside the company, awaited outside it
  const early = runAsCompany(two, () => prisma.worker.count());
  await assert.rejects(early, /No company/);
  pass('a query awaited outside its company fails without running');

  const oneE1 = await as(one, () => prisma.worker.findUnique({ where: workerCode('E1') }));
  assert.ok(oneE1 && oneE1.id !== created.id);
  assert.equal((await as(two, () => prisma.worker.findUnique({ where: workerCode('E1') }))).id, created.id);
  await as(two, () => prisma.worker.update({ where: workerCode('E1'), data: { name: 'Renamed' } }));
  assert.equal((await as(one, () => prisma.worker.findUnique({ where: workerCode('E1') }))).name, oneE1.name);
  const oneKey = await as(one, () => prisma.systemSetting.findFirst());
  await as(two, () => prisma.systemSetting.upsert({ where: settingKey(oneKey.key), update: { value: 'two' }, create: { key: oneKey.key, value: 'two' } }));
  assert.equal((await as(two, () => prisma.systemSetting.findUnique({ where: settingKey(oneKey.key) }))).value, 'two');
  assert.equal((await as(one, () => prisma.systemSetting.findUnique({ where: settingKey(oneKey.key) }))).value, oneKey.value);
  await as(two, () => prisma.attendanceEvent.create({ data: { workerId: created.id, eventType: 'check_in', method: 'face', timestamp: new Date(), clientEventId: 'device-1' } }));
  await as(one, () => prisma.attendanceEvent.create({ data: { workerId: oneE1.id, eventType: 'check_in', method: 'face', timestamp: new Date(), clientEventId: 'device-1' } }));
  assert.equal((await as(two, () => prisma.attendanceEvent.findUnique({ where: deviceEvent('device-1') }))).workerId, created.id);
  assert.equal((await as(one, () => prisma.attendanceEvent.findUnique({ where: deviceEvent('device-1') }))).workerId, oneE1.id);
  await as(one, () => prisma.attendanceEvent.delete({ where: deviceEvent('device-1') }));
  pass('employee code, setting and device event lookups find each company its own');

  const jobs = [];
  for (let i = 0; i < 400; i++) {
    const company = i % 2 ? one : two;
    jobs.push(as(company, async () => ({ company: company.id, n: await prisma.worker.count() })));
  }
  for (const { company, n } of await Promise.all(jobs)) assert.equal(n, company === 1 ? ownWorkers : 1);
  pass('400 mixed requests on one pool never crossed');
} finally {
  await cleanup();
  assert.ok(await as(two, () => prisma.punchHistory.count({ where: { operation: "DELETE" } })));
  await prisma.$disconnect();
  await admin.$disconnect();
}
