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

const secrets = 'Bearer abc.def password=hunter2 fams-kiosk-2.ff00 ravi@x.com data:image/png;base64,AAAA /api/x?otp=123456 9876543210 postgres://u:p@h/db';
for (const leak of ['abc.def', 'hunter2', 'ff00', 'ravi@x.com', 'AAAA', '123456', '9876543210', 'u:p@h']) {
  assert.ok(!scrub(secrets).includes(leak), `scrub keeps ${leak}`);
}
assert.equal(normalisePath('/api/workers/EMP042/face?x=1'), '/api/workers/:id/face');

const database = await throwawayDatabase('reports');
const secret = 'test-secret-test-secret-test-secret-1234';
const port = 3911;
const env = {
  ...process.env, PORT: String(port), JWT_SECRET: secret, OWNER_PASSWORD: 'owner-password-123',
  DATABASE_URL: database.url, MULTI_COMPANY: '', NODE_ENV: 'development', LOG_LEVEL: 'error',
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

  let last;
  for (let i = 0; i < 7; i++) last = await call('POST', '/api/owner/login', { body: { password: 'wrong' } });
  assert.equal(last.status, 429);

  console.log('owner report checks passed');
} finally {
  server.kill();
  await new Promise((r) => setTimeout(r, 500));
  await database.drop();
}
