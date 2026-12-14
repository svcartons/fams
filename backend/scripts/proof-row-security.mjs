/**
 * Step 0 proof: PostgreSQL row security with Prisma's connection pool, on the Shift table.
 * Setup (throwaway database "proof" with FAMS migrations applied, as a superuser):
 *   CREATE ROLE fams_app LOGIN PASSWORD 'app' NOSUPERUSER NOBYPASSRLS;
 *   GRANT USAGE ON SCHEMA public TO fams_app; GRANT ALL ON ALL TABLES IN SCHEMA public TO fams_app;
 *   GRANT ALL ON ALL SEQUENCES IN SCHEMA public TO fams_app; ALTER TABLE "Shift" OWNER TO fams_app;
 *   ALTER TABLE "Shift" ADD COLUMN company_id int NOT NULL DEFAULT NULLIF(current_setting('app.company_id', true), '')::int;
 *   ALTER TABLE "Shift" ENABLE ROW LEVEL SECURITY; ALTER TABLE "Shift" FORCE ROW LEVEL SECURITY;
 *   CREATE POLICY company_only ON "Shift"
 *     USING (company_id = NULLIF(current_setting('app.company_id', true), '')::int)
 *     WITH CHECK (company_id = NULLIF(current_setting('app.company_id', true), '')::int);
 * Run: node scripts/proof-row-security.mjs
 */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { PrismaClient } = require('@prisma/client');
const { AsyncLocalStorage } = require('node:async_hooks');

const base = new PrismaClient({ datasources: { db: { url: 'postgresql://fams_app:app@127.0.0.1:5440/proof?connection_limit=3' } } });
const ctx = new AsyncLocalStorage();
// Prisma runs a query only when awaited, so await inside the company's context
const asCompany = (id, fn) => ctx.run(id, async () => await fn());
const setCompany = (c) => c.$executeRaw`SELECT set_config('app.company_id', ${String(ctx.getStore())}, true)`;

// Every single query runs in a short transaction that names the company first
const db = base.$extends({
  query: { $allModels: { async $allOperations({ args, query }) {
    if (ctx.getStore() === undefined) return query(args);
    const [, result] = await base.$transaction([setCompany(base), query(args)]);
    return result;
  } } },
});
// Several steps in one transaction
const inTransaction = (fn) => base.$transaction(async (tx) => { await setCompany(tx); return fn(tx); });

const shift = (name) => ({ name, startTime: '09:00', endTime: '17:00', capacity: 1 });
const results = [];
const ok = (label) => { results.push(label); console.log('PASS', label); };

await asCompany(1, () => db.shift.create({ data: shift('c1-a') }));
await asCompany(1, () => db.shift.create({ data: shift('c1-b') }));
await asCompany(2, () => db.shift.create({ data: shift('c2-a') }));
ok('companies can create rows; the database fills in the company');

assert.deepEqual((await asCompany(1, () => db.shift.findMany())).map((s) => s.name).sort(), ['c1-a', 'c1-b']);
assert.deepEqual((await asCompany(2, () => db.shift.findMany())).map((s) => s.name), ['c2-a']);
ok('each company reads only its own rows');

assert.equal((await db.shift.findMany()).length, 0);
assert.equal((await base.shift.count()), 0);
ok('with no company set, the table looks empty');

// The mistake that bit the first run: a query started for a company but awaited outside it
const lazy = ctx.run(1, () => db.shift.findMany());
assert.equal((await lazy).length, 0);
await assert.rejects(ctx.run(1, () => db.shift.create({ data: shift('c1-lost') })));
ok('a query awaited outside its company sees nothing and cannot write: it fails safe');

const c1 = await asCompany(1, () => db.shift.findFirst());
assert.equal(await asCompany(2, () => db.shift.findUnique({ where: { id: c1.id } })), null);
assert.equal((await asCompany(2, () => db.shift.updateMany({ where: { id: c1.id }, data: { name: 'hacked' } }))).count, 0);
assert.equal((await asCompany(2, () => db.shift.deleteMany({ where: { id: c1.id } }))).count, 0);
await assert.rejects(asCompany(2, () => db.shift.update({ where: { id: c1.id }, data: { name: 'hacked' } })));
assert.equal((await asCompany(1, () => db.shift.findUnique({ where: { id: c1.id } }))).name, c1.name);
ok("company 2 cannot read, change or delete company 1's row, even knowing its id");

await assert.rejects(asCompany(2, () => inTransaction((tx) => tx.$executeRaw`INSERT INTO "Shift" (id, name, "startTime", "endTime", capacity, company_id) VALUES ('x', 'sneak', '1', '2', 1, 1)`)));
await assert.rejects(asCompany(2, () => inTransaction((tx) => tx.$executeRaw`UPDATE "Shift" SET company_id = 1 WHERE name = 'c2-a'`)));
ok("company 2 cannot write a row into company 1 or move its row there, even with raw SQL");

const rows = await asCompany(2, () => inTransaction(async (tx) => {
  await tx.shift.create({ data: shift('c2-tx') });
  return tx.shift.findMany();
}));
assert.deepEqual(rows.map((s) => s.name).sort(), ['c2-a', 'c2-tx']);
ok('multi-step transactions keep the company');

await asCompany(2, () => inTransaction(async (tx) => { await tx.shift.create({ data: shift('c2-rollback') }); throw new Error('stop'); })).catch(() => {});
assert.equal((await asCompany(2, () => db.shift.findMany({ where: { name: 'c2-rollback' } }))).length, 0);
ok('a failed transaction leaves nothing behind');

// 600 mixed requests on 3 pooled connections: does a company ever see another's rows?
let checks = 0;
await Promise.all(Array.from({ length: 600 }, (_, i) => {
  const company = (i % 2) + 1;
  return asCompany(company, async () => {
    await new Promise((r) => setTimeout(r, Math.random() * 5));
    const names = (i % 3 === 0)
      ? (await inTransaction((tx) => tx.shift.findMany())).map((s) => s.name)
      : (await db.shift.findMany()).map((s) => s.name);
    assert.ok(names.length > 0 && names.every((n) => n.startsWith(`c${company}-`)), `leak on request ${i}`);
    checks += 1;
  });
}));
assert.equal(checks, 600);
assert.equal((await db.shift.findMany()).length, 0);
ok('600 mixed requests on a pool of 3 never crossed; connections carry nothing over afterwards');

const time = async (fn) => { const t = Date.now(); for (let i = 0; i < 300; i++) await fn(); return (Date.now() - t) / 300; };
const plain = await time(() => base.$queryRaw`SELECT 1`);
const guarded = await asCompany(1, () => time(() => db.shift.findMany()));
console.log(`TIME per query: plain ${plain.toFixed(2)} ms, guarded ${guarded.toFixed(2)} ms (local machine)`);
console.log(`${results.length} checks passed`);
await base.$disconnect();
