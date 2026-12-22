/**
 * The owner dashboard against a real server. Needs PostgreSQL reached as a superuser
 * (see scripts/lib/testDatabase.mjs):
 *   TEST_PG=postgresql://postgres:test@127.0.0.1:5440 npm run test:reports
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { throwawayDatabase } from './lib/testDatabase.mjs';

const require = createRequire(import.meta.url);
const jwt = require('jsonwebtoken');
const { scrub, normalisePath } = require('../dist/owner/scrub.js');
const { readPilot, pilotEmail } = require('../dist/owner/pilots.js');

const secrets = 'Bearer abc.def password=hunter2 fams-kiosk-2.ff00 ravi@x.com data:image/png;base64,AAAA /api/x?otp=123456 9876543210 postgres://u:p@h/db';
for (const leak of ['abc.def', 'hunter2', 'ff00', 'ravi@x.com', 'AAAA', '123456', '9876543210', 'u:p@h']) {
  assert.ok(!scrub(secrets).includes(leak), `scrub keeps ${leak}`);
}
assert.equal(normalisePath('/api/workers/EMP042/face?x=1'), '/api/workers/:id/face');

// The pilot form's answers
const pilot = { key: 'a1b2c3d4-e5f6-7890-abcd-ef1234567890', name: 'Meena', mobile: '+91 98765 43210', factory: 'Test Cartons\nBcc: x@y.z', city: 'Hosur', workers: '26 to 50', note: '' };
assert.equal(readPilot(pilot).value.mobile, '9876543210');
for (const mobile of ['919876543210', '09876543210', '98765-43210']) assert.equal(readPilot({ ...pilot, mobile }).value.mobile, '9876543210');
assert.equal(readPilot({ ...pilot, mobile: '9187654321' }).value.mobile, '9187654321', 'a number that starts with 91 keeps it');
assert.ok(!pilotEmail(readPilot(pilot).value).subject.includes('\n'), 'a name cannot add email headers');
assert.equal(readPilot({ ...pilot, shifts: '2', pay: 'Daily wage', start: 'nonsense' }).value.extras, 'Shifts a day: 2\nPay: Daily wage');
assert.match(pilotEmail(readPilot({ ...pilot, callTime: 'Evening' }).value).text, /Best time to call: Evening/);
assert.deepEqual(Object.keys(readPilot({}).fields).sort(), ['city', 'factory', 'key', 'mobile', 'name', 'workers']);
assert.deepEqual(Object.keys(readPilot({ ...pilot, mobile: '12345', workers: 'lots', note: 'x'.repeat(1001) }).fields).sort(), ['mobile', 'note', 'workers']);

const database = await throwawayDatabase('reports');
const secret = 'test-secret-test-secret-test-secret-1234';
const port = 3911;
const env = {
  ...process.env, PORT: String(port), JWT_SECRET: secret, OWNER_PASSWORD: 'owner-password-123',
  DATABASE_URL: database.url, MULTI_COMPANY: '', NODE_ENV: 'development', LOG_LEVEL: 'error', OWNER_EMAIL: '',
};
const server = spawn('node', ['dist/index.js'], { env, stdio: 'ignore' });

const call = async (method, path, { token, body } = {}) => {
  const res = await fetch(`http://127.0.0.1:${port}${path}`, {
    method,
    headers: { 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }) },
    body: body && JSON.stringify(body),
  });
  return { status: res.status, body: await res.json().catch(() => null) };
};
const settle = () => new Promise((r) => setTimeout(r, 500));

try {
  for (let i = 0; ; i++) {
    try { await call('GET', '/api/health'); break; } catch (err) { if (i > 100) throw err; await new Promise((r) => setTimeout(r, 100)); }
  }

  // A kiosk reports the same fault twice: one report, counted twice
  const fault = { message: 'Camera could not start 1', screen: '/kiosk', version: 'abc1234', device: 'Android', deviceName: 'Gate 1' };
  for (const message of [fault.message, 'Camera could not start 2']) {
    assert.equal((await call('POST', '/api/reports', { token: 'fams-kiosk-abc', body: { ...fault, message } })).status, 204);
    await settle();
  }
  assert.equal((await call('POST', '/api/reports', { body: { kind: 'person', message: 'hi' } })).status, 403);

  // Only the owner reads them
  const companyAdmin = jwt.sign({ id: 'u1', role: 'admin' }, secret);
  for (const token of [undefined, companyAdmin, 'fams-kiosk-abc']) {
    assert.equal((await call('GET', '/api/owner/reports', { token })).status, 401);
  }
  assert.equal((await call('POST', '/api/owner/login', { body: { password: 'nope' } })).status, 401);
  const { token } = (await call('POST', '/api/owner/login', { body: { password: env.OWNER_PASSWORD } })).body;
  assert.equal((await call('GET', '/api/auth/users', { token })).status, 403, 'owner token is not a company session');

  let { body } = await call('GET', '/api/owner/reports', { token });
  assert.equal(body.reports.length, 1);
  const [report] = body.reports;
  assert.equal(report.count, 2);
  assert.equal(report.severity, 'high');
  assert.equal(report.user, 'kiosk');
  assert.match(report.device, /Gate 1/);
  assert.deepEqual(body.summary, { open: 1, high: 1, today: 1 });

  // Fixed, then it happens again: it reopens
  assert.equal((await call('PATCH', `/api/owner/reports/${report.id}`, { token, body: { status: 'fixed', ownerNote: 'loose cable' } })).status, 200);
  await call('POST', '/api/reports', { token: 'fams-kiosk-abc', body: fault });
  await settle();
  ({ body } = await call('GET', '/api/owner/reports?status=new', { token }));
  assert.equal(body.reports[0].count, 3);
  assert.equal(body.reports[0].ownerNote, 'loose cable');

  // A signed-in person's own words
  await call('POST', '/api/reports', { token: companyAdmin, body: { kind: 'person', message: 'Export is slow', screen: '/reports' } });
  await settle();
  ({ body } = await call('GET', '/api/owner/reports', { token }));
  assert.ok(body.reports.some((r) => r.source === 'person' && r.user === 'admin u1' && r.severity === 'medium'));

  // A factory asks for a pilot: saved once however often it is sent, and only the owner reads it
  assert.equal((await call('POST', '/api/pilot', { body: { name: 'x' } })).body.fields.mobile, 'Enter a 10 digit mobile number.');
  assert.equal((await call('POST', '/api/pilot', { body: { ...pilot, website: 'spam' } })).status, 201);
  for (let i = 0; i < 2; i++) assert.equal((await call('POST', '/api/pilot', { body: { ...pilot, shifts: '2' } })).status, 201);
  assert.equal((await call('GET', '/api/owner/pilots', { token: companyAdmin })).status, 401);
  await settle();
  ({ body } = await call('GET', '/api/owner/pilots', { token }));
  assert.equal(body.pilots.length, 1);
  assert.equal(body.pilots[0].extras, 'Shifts a day: 2');
  assert.equal(body.pilots[0].mobile, '9876543210');
  assert.equal(body.pilots[0].email, 'OWNER_EMAIL is not set on the server', 'the owner sees why no email came');
  assert.equal((await call('PATCH', `/api/owner/pilots/${body.pilots[0].id}`, { token, body: { called: true } })).status, 200);
  assert.equal((await call('GET', '/api/owner/pilots', { token })).body.pilots[0].called, true);
  let flood;
  for (let i = 0; i < 21; i++) flood = await call('POST', '/api/pilot', { body: { ...pilot, key: `flood-flood-flood-${i}` } });
  assert.equal(flood.status, 429);

  let last;
  for (let i = 0; i < 7; i++) last = await call('POST', '/api/owner/login', { body: { password: 'wrong' } });
  assert.equal(last.status, 429);

  console.log('owner report checks passed');
} finally {
  server.kill();
  await new Promise((r) => setTimeout(r, 500));
  await database.drop();
}
