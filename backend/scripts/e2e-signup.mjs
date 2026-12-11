/**
 * A company signs itself up. Needs a throwaway Postgres reached as a superuser, which makes a
 * database and a user that cannot bypass row security for the server:
 *   TEST_PG=postgresql://postgres:test@127.0.0.1:5440 node scripts/e2e-signup.mjs   (after npm run build)
 */
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const PG = process.env.TEST_PG || 'postgresql://postgres:test@127.0.0.1:5440';
const { PrismaClient } = require('@prisma/client');
const PORT = 3998;
const BASE = `http://127.0.0.1:${PORT}`;
const stamp = Date.now();
const env = {
  ...process.env,
  PORT: String(PORT),
  NODE_ENV: 'test',
  LOG_LEVEL: 'error',
  JWT_SECRET: 'signup-test-secret-signup-test-secret',
  BIOMETRIC_ENCRYPTION_KEY: 'signup-test-biometric-key',
  SIGNUP_DAILY_LIMIT: '2',
};
delete env.MULTI_COMPANY;

const admin = new PrismaClient({ datasources: { db: { url: `${PG}/postgres` } } });
await admin.$executeRawUnsafe(`DO $$ BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'fams_isolation') THEN
    CREATE ROLE fams_isolation LOGIN PASSWORD 'isolation' NOSUPERUSER NOBYPASSRLS;
  END IF; END $$`);
await admin.$executeRawUnsafe(`CREATE DATABASE su_first_${stamp} OWNER fams_isolation`);
await admin.$disconnect();
const pg = new URL(PG);
pg.username = 'fams_isolation';
pg.password = 'isolation';
pg.pathname = `/su_first_${stamp}`;
env.DATABASE_URL = pg.toString();
const multi = { ...env, MULTI_COMPANY: 'true' };
const node = (args, e) => execFileSync(process.execPath, args, { cwd: root, env: e, encoding: 'utf8', stdio: 'pipe' });

let server;
async function start(e) {
  server = spawn(process.execPath, ['dist/index.js'], { cwd: root, env: e, stdio: ['ignore', 'ignore', 'inherit'] });
  for (let i = 0; i < 100; i++) {
    try {
      if ((await fetch(`${BASE}/api/health`)).ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('server did not start');
}
async function stop() {
  const done = new Promise((r) => server.once('exit', r));
  server.kill('SIGTERM');
  await done;
}
async function call(method, url, { token, body } = {}) {
  const res = await fetch(BASE + url, {
    method,
    headers: { 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }) },
    body: body && JSON.stringify(body),
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}
const form = (username, extra = {}) => ({
  companyName: 'Acme Cartons', name: 'Asha', mobile: '9876543210', username, password: 'long-password-1',
  shifts: [{ name: 'Day', startTime: '09:00', endTime: '18:00', workers: 40 }],
  lunchMinutes: 45, weeklyOff: [0], offDayPay: 2, holidayPay: 2, holidays: ['2027-01-26'], ...extra,
});
const signUp = (body) => call('POST', '/api/signup', { body });

try {
  node([require.resolve('prisma/build/index.js'), 'migrate', 'deploy'], env);

  // One company: there is no sign-up
  await start(env);
  assert.equal((await call('GET', '/api/auth/config')).body.signupOpen, false);
  assert.equal((await signUp(form('asha.acme'))).status, 403);
  await call('POST', '/api/auth/setup', { body: { username: 'boss', password: 'boss-password-1', name: 'Boss' } });
  await stop();

  node(['dist/cli/company.js', 'name', 'First Co'], multi);

  await start(multi);
  assert.equal((await call('GET', '/api/auth/config')).body.signupOpen, true);
  assert.equal((await signUp(form('asha.acme', { password: 'short' }))).status, 400);
  assert.equal((await signUp(form('BOSS'))).status, 409, 'a username taken anywhere is refused');
  assert.equal((await signUp(form('asha.acme', { answers: { payType: 'Monthly', under18: 'No' } }))).status, 201);

  const login = await call('POST', '/api/auth/login', { body: { username: 'asha.acme', password: 'long-password-1' } });
  assert.equal(login.status, 200);
  assert.equal(login.body.user.role, 'admin');
  assert.equal(login.body.user.hasSeenOnboarding, true);
  const token = login.body.token;

  const shifts = (await call('GET', '/api/shifts', { token })).body;
  assert.deepEqual(shifts.map((s) => [s.name, s.startTime, s.endTime, s.capacity]), [['Day', '09:00', '18:00', 40]]);
  const settings = (await call('GET', '/api/settings', { token })).body;
  assert.equal(settings.lunchBreakDuration, '45');
  assert.equal(settings.weekly_off_days, '0');
  assert.equal(settings.payroll_tax_rate, '0', 'nothing is deducted unless the company says so');
  assert.equal(settings.holiday_calendar, '["2027-01-26"]');
  // The tablet pairs with the company account
  const unlock = await call('POST', '/api/auth/kiosk-unlock', { body: { username: 'asha.acme', password: 'long-password-1' } });
  assert.equal(unlock.status, 200, JSON.stringify(unlock.body));
  const dashboard = (await call('GET', '/api/dashboard', { token })).body;
  assert.deepEqual(dashboard.setup, { hasWorkers: false, hasFaces: false, hasScans: false });
  assert.deepEqual((await call('GET', '/api/workers', { token })).body, [], 'nothing of the first company');

  // Two a day from one network, then no more
  assert.equal((await signUp(form('second.co'))).status, 201);
  assert.equal((await signUp(form('third.co'))).status, 429);
  await stop();

  const list = node(['dist/cli/company.js', 'list'], multi);
  assert.equal(list.trim().split('\n').length, 3, list);
  assert.ok(list.includes('9876543210'), 'the owner can reach a company that signed up');

  const saved = node(['dist/cli/company.js', 'answers', '2'], multi);
  assert.match(saved, /How are workers paid\?\s+Monthly/);
  assert.match(saved, /under 18\?\s+No/);

  await start({ ...multi, MAX_COMPANIES: '3' });
  assert.equal((await signUp(form('over.cap'))).status, 403);
  await stop();
  await start({ ...multi, SIGNUP: 'off' });
  assert.equal((await call('GET', '/api/auth/config')).body.signupOpen, false);
  assert.equal((await signUp(form('closed.co'))).status, 403);

  console.log('sign-up end to end checks passed');
} finally {
  server?.kill('SIGKILL');
}
