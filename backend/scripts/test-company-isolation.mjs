/**
 * Two companies on one server: neither can read, write or hear anything of the other's.
 * Needs a throwaway Postgres reached as a superuser, which makes a database and a user that
 * cannot bypass row security for the server, and the frontend's node_modules for the socket client:
 *   docker run -d --rm --name fams-test-db -e POSTGRES_PASSWORD=test -p 127.0.0.1:5440:5432 postgres:15-alpine
 *   TEST_PG=postgresql://postgres:test@127.0.0.1:5440 npm run test:isolation
 */
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { throwawayDatabase } from './lib/testDatabase.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const { io } = require('socket.io-client');
const jwt = require('jsonwebtoken');

const PORT = 3999;
const BASE = `http://127.0.0.1:${PORT}`;
const env = {
  ...process.env,
  PORT: String(PORT),
  NODE_ENV: 'test',
  LOG_LEVEL: 'error',
  JWT_SECRET: 'isolation-test-secret-isolation-test-secret',
  BIOMETRIC_ENCRYPTION_KEY: 'isolation-test-biometric-key',
};
delete env.MULTI_COMPANY;
const multi = { ...env, MULTI_COMPANY: 'true' };

// Owned by a user that, like the hosted one, cannot bypass row security
const database = await throwawayDatabase('isolation');
env.DATABASE_URL = multi.DATABASE_URL = database.url;

const node = (args, e) => execFileSync(process.execPath, args, { cwd: root, env: e, encoding: 'utf8', stdio: 'pipe' });
const company = (args, password) => node(['dist/cli/company.js', ...args], { ...multi, COMPANY_PASSWORD: password || '' });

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

async function call(method, url, { token, body, headers } = {}) {
  const res = await fetch(BASE + url, {
    method,
    headers: { 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }), ...headers },
    body: body && JSON.stringify(body),
  });
  const text = await res.text();
  let json;
  try { json = JSON.parse(text); } catch { json = text; }
  return { status: res.status, body: json };
}
const ok = async (...args) => {
  const r = await call(...args);
  assert.ok(r.status < 300, `${args[0]} ${args[1]} -> ${r.status} ${JSON.stringify(r.body)}`);
  return r.body;
};
const signIn = (username, password) => call('POST', '/api/auth/login', { body: { username, password } });
const face = Array.from({ length: 128 }, (_, i) => i / 1000);
const worker = (employeeCode, name) => ({ employeeCode, name, department: 'Floor', dailyWage: 500 });
const addWithFace = async (token, employeeCode, name) => {
  await ok('POST', '/api/workers', { token, body: worker(employeeCode, name) });
  await ok('PUT', `/api/workers/${employeeCode}/check`, { token, body: { agreedOn: '2026-12-01', adult: true } });
  await ok('PATCH', `/api/workers/${employeeCode}/face`, { token, body: { faceDescriptor: face } });
};
const codes = (list) => list.map((w) => w.employeeCode).sort();

try {
  // The company that was using FAMS before: one database, no registry
  await start(env);
  await ok('POST', '/api/auth/setup', { body: { username: 'boss', password: 'boss-password-1', name: 'Boss' } });
  const oldSession = (await signIn('boss', 'boss-password-1')).body.token;
  await addWithFace(oldSession, 'F1', 'First Worker');
  await addWithFace(oldSession, 'F2', 'Only First');
  const oldKiosk = (await ok('GET', '/api/settings/kiosk-bootstrap')).token;
  // A malformed cookie from anyone must not take the server down
  assert.equal((await call('GET', '/api/auth/session', { headers: { cookie: 'fams_session=%' } })).status, 401);
  await ok('GET', '/api/health');

  // Usernames differing only in capitals cannot be told apart at sign-in, even with one company
  const clash = { username: 'Boss', password: 'staff-password-1', name: 'Clash', role: 'supervisor' };
  assert.equal((await call('POST', '/api/auth/users', { token: oldSession, body: clash })).status, 409);
  await stop();

  // Several companies refuse to start for a database user that could see them all
  const bypass = spawn(process.execPath, ['dist/index.js'], { cwd: root, env: { ...multi, DATABASE_URL: database.superuserUrl }, stdio: 'ignore' });
  assert.equal(await new Promise((r) => bypass.once('exit', r)), 1);

  assert.match(company(['name', 'First Co']), /Company 1 is now called "First Co"/);
  assert.match(company(['add', 'Acme', 'acme'], 'acme-password-1'), /company 2/);
  assert.throws(() => company(['add', 'Copycat', 'BOSS'], 'copy-password-1'), /already taken/);
  assert.doesNotMatch(company(['list']), /Copycat/);
  await start(multi);

  // Nothing changes for the company that was already there
  assert.equal((await ok('GET', '/api/auth/session', { token: oldSession })).user.companyName, 'First Co');
  assert.deepEqual(codes(await ok('GET', '/api/workers/faces', { token: oldKiosk })), ['F1', 'F2']);
  const boss = (await signIn('boss', 'boss-password-1')).body.token;
  assert.ok(boss, 'existing user signs in');

  const acmeLogin = await signIn('ACME', 'acme-password-1');
  assert.equal(acmeLogin.status, 401, 'the stored username is exact, as before');
  const acme = (await signIn('acme', 'acme-password-1')).body.token;
  assert.ok(acme);

  // Unknown username and wrong password look the same
  const unknown = await signIn('nobody', 'whatever-password');
  const wrong = await signIn('acme', 'whatever-password');
  assert.deepEqual([unknown.status, unknown.body], [wrong.status, wrong.body]);

  // Workers
  assert.deepEqual(await ok('GET', '/api/workers', { token: acme }).then((w) => codes(w.workers ?? w)), []);
  await addWithFace(acme, 'A1', 'Acme Worker');
  await addWithFace(acme, 'F1', 'Same code, other company');
  const firstList = await ok('GET', '/api/workers', { token: boss });
  assert.deepEqual(codes(firstList.workers ?? firstList), ['F1', 'F2']);
  assert.equal((await ok('GET', '/api/workers/F1', { token: boss })).name, 'First Worker');
  assert.equal((await ok('GET', '/api/workers/F1', { token: acme })).name, 'Same code, other company');
  for (const [method, body] of [['GET'], ['PUT', { name: 'Taken over' }], ['DELETE']]) {
    const r = await call(method, '/api/workers/F2', { token: acme, body });
    assert.ok(r.status >= 400, `${method} another company's worker -> ${r.status}`);
  }
  assert.equal((await ok('GET', '/api/workers/F2', { token: boss })).name, 'Only First');

  // Salary advances: each company sees, adds to and removes only its own
  const advance = await ok('POST', '/api/advances', { token: boss, body: { employeeCode: 'F2', amount: 500 } });
  assert.deepEqual(await ok('GET', '/api/advances', { token: acme }), []);
  assert.equal((await call('POST', '/api/advances', { token: acme, body: { employeeCode: 'F2', amount: 5 } })).status, 404);
  assert.equal((await call('DELETE', `/api/advances/${advance.id}`, { token: acme })).status, 404);
  await ok('POST', '/api/advances', { token: acme, body: { employeeCode: 'F1', amount: 70 } });
  assert.deepEqual((await ok('GET', '/api/advances', { token: boss })).map((a) => [a.employeeCode, a.amount]), [['F2', 500]]);

  // A header or query naming a company is ignored
  const spoof = await ok('GET', '/api/workers?company=1', { token: acme, headers: { 'x-company': '1' } });
  assert.deepEqual(codes(spoof.workers ?? spoof), ['A1', 'F1']);

  // Kiosks
  const unlock = await ok('POST', '/api/auth/kiosk-unlock', { body: { username: 'acme', password: 'acme-password-1' } });
  assert.equal(unlock.companyName, 'Acme');
  assert.match(unlock.token, /^fams-kiosk-2\./);
  assert.deepEqual(codes(await ok('GET', '/api/workers/faces', { token: unlock.token })), ['A1', 'F1']);
  const forged = unlock.token.replace('kiosk-2.', 'kiosk-1.');
  assert.equal((await call('GET', '/api/workers/faces', { token: forged })).status, 403);
  assert.ok((await call('GET', '/api/settings/kiosk-bootstrap')).status === 403, 'no anonymous pairing');
  assert.ok((await call('GET', '/api/workers', { token: unlock.token })).status >= 400);

  // Sessions cannot be moved to another company
  const claims = jwt.decode(acme);
  const [head, , signature] = acme.split('.');
  const edited = `${head}.${Buffer.from(JSON.stringify({ ...claims, company: 1 })).toString('base64url')}.${signature}`;
  assert.equal((await call('GET', '/api/workers', { token: edited })).status, 403);

  // Live updates stay inside the company
  const heard = { boss: 0, acme: 0 };
  const sockets = await Promise.all(
    Object.entries({ boss, acme }).map(([who, token]) => new Promise((resolve, reject) => {
      const s = io(BASE, { auth: { token }, transports: ['websocket'] });
      s.on('worker_scanned', () => { heard[who] += 1; });
      s.on('connect', () => resolve(s));
      s.on('connect_error', reject);
    })),
  );
  await ok('POST', '/api/attendance', { token: unlock.token, body: { workerId: 'A1', employeeCode: 'A1', eventType: 'checked-in' } });
  await new Promise((r) => setTimeout(r, 500));
  sockets.forEach((s) => s.close());
  assert.deepEqual(heard, { boss: 0, acme: 1 });
  const crossPunch = await call('POST', '/api/attendance', { token: unlock.token, body: { workerId: 'NOPE', employeeCode: 'NOPE', eventType: 'checked-in' } });
  assert.ok(crossPunch.status >= 400);
  assert.equal((await ok('GET', '/api/attendance/worker/F1/today', { token: boss })).length ?? 0, 0);

  // Settings
  await ok('PUT', '/api/settings', { token: acme, body: { perm_supervisor_worker_view: 'false' } });
  assert.equal((await ok('GET', '/api/settings', { token: acme })).perm_supervisor_worker_view, 'false');
  assert.equal((await ok('GET', '/api/settings', { token: boss })).perm_supervisor_worker_view, 'true');
  assert.equal((await ok('GET', '/api/settings', { token: acme })).sys_db_url, '');

  // Usernames are one list across companies, and removing a user frees the name
  const newUser = (username) => ({ username, password: 'staff-password-1', name: 'Staff', role: 'supervisor' });
  assert.equal((await call('POST', '/api/auth/users', { token: acme, body: newUser('Boss') })).status, 409);
  await ok('POST', '/api/auth/users', { token: acme, body: newUser('ravi.acme') });
  const staff = (await signIn('ravi.acme', 'staff-password-1')).body;
  assert.equal(staff.user.companyName, 'Acme');
  assert.equal((await call('POST', '/api/auth/users', { token: boss, body: newUser('ravi.acme') })).status, 409);
  const users = await ok('GET', '/api/auth/users', { token: acme });
  assert.deepEqual(users.map((u) => u.username).sort(), ['acme', 'ravi.acme']);
  await ok('DELETE', `/api/auth/users/${users.find((u) => u.username === 'ravi.acme').id}`, { token: acme });
  await ok('POST', '/api/auth/users', { token: boss, body: newUser('ravi.acme') });

  assert.equal((await call('POST', '/api/auth/setup', { body: newUser('intruder') })).status, 403);
  assert.ok((await call('GET', '/api/workers', {})).status === 401);

  // Nothing a company admin saves may crash the server the others share
  await ok('PUT', '/api/settings', { token: acme, body: { sec_jwt_expiry: 'x' } });
  assert.ok((await signIn('acme', 'acme-password-1')).body.token, 'bad lifetime falls back to the default');
  await ok('PUT', '/api/settings', { token: acme, body: { sec_jwt_expiry: '99999999' } });
  const lifetime = jwt.decode((await signIn('acme', 'acme-password-1')).body.token);
  assert.ok(lifetime.exp - lifetime.iat <= 30 * 86400, 'lifetime is capped');
  await ok('POST', '/api/auth/users', { token: acme, body: newUser('gone.acme') });
  const gone = (await signIn('gone.acme', 'staff-password-1')).body.token;
  const goneUser = (await ok('GET', '/api/auth/users', { token: acme })).find((u) => u.username === 'gone.acme');
  await ok('DELETE', `/api/auth/users/${goneUser.id}`, { token: acme });
  for (const action of ['setup', 'enable', 'disable']) {
    assert.ok((await call('POST', `/api/auth/mfa/${action}`, { token: gone, body: {} })).status < 600);
    await ok('GET', '/api/health');
  }
  assert.equal((await call('GET', '/api/auth/session', { headers: { cookie: 'fams_session=%' } })).status, 401);

  // Naming a company in a made-up kiosk token reveals nothing of it
  const anonymous = await ok('GET', '/api/settings', { token: 'fams-kiosk-2.junk' });
  assert.equal(anonymous.perm_supervisor_worker_view, 'true');

  // A webhook cannot be used to reach this server's own network
  let hits = 0;
  const internal = createServer((_req, res) => res.end());
  internal.on('connection', () => { hits += 1; });
  await new Promise((r) => internal.listen(0, '127.0.0.1', r));
  for (const [scheme, host] of ['http', 'https'].flatMap((s) => ['127.0.0.1', 'localhost', '[::1]'].map((h) => [s, h]))) {
    await ok('PUT', '/api/settings', { token: acme, body: { notif_webhook_url: `${scheme}://${host}:${internal.address().port}/x`, notif_quiet_hours: 'false', notif_channel: 'webhook' } });
    await new Promise((r) => setTimeout(r, 100));
    await ok('POST', '/api/workers', { token: acme, body: worker(`W-${scheme}-${host}`, 'Alert me') });
    await new Promise((r) => setTimeout(r, 300));
  }
  internal.close();
  assert.equal(hits, 0, 'no request to an internal address');
  const { isPublicAddress } = require('../dist/utils/outbound.js');
  for (const a of ['10.1.2.3', '172.16.0.1', '192.168.1.1', '169.254.169.254', '100.64.0.1', '::ffff:127.0.0.1', 'fd00::1', 'fe80::1', '::', '2002:7f00:1::']) {
    assert.equal(isPublicAddress(a), false, a);
  }
  for (const a of ['8.8.8.8', '2606:4700:4700::1111']) assert.equal(isPublicAddress(a), true, a);

  // Guessing which names other companies use runs out
  let refused;
  for (let i = 0; i < 15; i++) refused = await call('POST', '/api/auth/users', { token: acme, body: newUser('boss') });
  assert.equal(refused.status, 429);

  // A disabled company is shut out; the other carries on
  await stop();
  company(['disable', '2']);
  await start(multi);
  assert.equal((await call('GET', '/api/workers', { token: acme })).status, 403);
  assert.equal((await call('GET', '/api/workers/faces', { token: unlock.token })).status, 403);
  assert.equal((await signIn('acme', 'acme-password-1')).status, 401);
  const withCompany = (await signIn('boss', 'boss-password-1')).body.token;
  assert.ok(withCompany);

  // Turning the setting off again: no session from the shared server is accepted
  await stop();
  await start(env);
  for (const token of [acme, withCompany]) {
    assert.equal((await call('GET', '/api/auth/users', { token })).status, 403);
    assert.equal((await ok('GET', '/api/settings', { token })).notif_webhook_url, undefined);
  }
  assert.ok((await signIn('boss', 'boss-password-1')).body.token, 'signing in again works');

  console.log('company isolation checks passed');
} finally {
  server?.kill('SIGKILL');
  await new Promise((r) => setTimeout(r, 500));
  await database.drop();
}
