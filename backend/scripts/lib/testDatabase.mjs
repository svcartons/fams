// Throwaway databases for the tests, set up like the hosted one: owned by a user that cannot
// bypass row security. Needs a Postgres reached as a superuser through TEST_PG, such as
//   docker run -d --rm --name fams-test-db -e POSTGRES_PASSWORD=test -p 127.0.0.1:5440:5432 postgres:15-alpine
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const require = createRequire(path.join(root, 'package.json'));
const { PrismaClient } = require('@prisma/client');

export const PG = process.env.TEST_PG || 'postgresql://postgres:test@127.0.0.1:5440';
const ROLE = 'fams_test_app';

async function asSuperuser(sql) {
  const admin = new PrismaClient({ datasources: { db: { url: `${PG}/postgres` } } });
  try {
    await admin.$executeRawUnsafe(sql);
  } finally {
    await admin.$disconnect();
  }
}

/** Makes an empty, migrated database. Returns its address as the restricted user. */
export async function throwawayDatabase(prefix) {
  const name = `${prefix}_${Date.now()}`;
  await asSuperuser(`DO $$ BEGIN
    IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = '${ROLE}') THEN
      CREATE ROLE ${ROLE} LOGIN PASSWORD 'test' NOSUPERUSER NOBYPASSRLS;
    END IF; END $$`);
  await asSuperuser(`CREATE DATABASE ${name} OWNER ${ROLE}`);
  const url = new URL(PG);
  url.username = ROLE;
  url.password = 'test';
  url.pathname = `/${name}`;
  execFileSync(process.execPath, [require.resolve('prisma/build/index.js'), 'migrate', 'deploy'], {
    cwd: root, env: { ...process.env, DATABASE_URL: url.toString() }, stdio: 'pipe',
  });
  return { url: url.toString(), superuserUrl: `${PG}/${name}`, drop: () => asSuperuser(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`) };
}

/** The same database, with every connection seeing company `id`: for a test's own setup and checks. */
export function asCompany(url, id = 1) {
  const u = new URL(url);
  u.searchParams.set('options', `-c app.company_id=${id}`);
  return u.toString();
}
