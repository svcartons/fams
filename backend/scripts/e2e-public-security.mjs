/**
 * The parts of the server anyone on the internet can reach: the sign-in door, the pilot
 * request form and the owner's dashboard. Run against a throwaway database:
 *   TEST_PG=postgresql://postgres:test@127.0.0.1:5440 npm run test:public   (after npm run build)
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { throwawayDatabase } from './lib/testDatabase.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 3992;
const BASE = `http://127.0.0.1:${PORT}`;
const database = await throwawayDatabase('public');
const env = {
  ...process.env,
  PORT: String(PORT),
  NODE_ENV: 'test',
  LOG_LEVEL: 'error',
  DATABASE_URL: database.url,
  JWT_SECRET: 'public-test-secret-public-test-secret',
  BIOMETRIC_ENCRYPTION_KEY: 'public-test-biometric-key',
  OWNER_PASSWORD: 'owner-test-password-1',
};
delete env.MULTI_COMPANY;
delete env.BREVO_API_KEY;
delete env.SMTP_HOST;

const server = spawn(process.execPath, ['dist/index.js'], { cwd: root, env, stdio: ['ignore', 'ignore', 'inherit'] });

async function call(method, url, { token, body, headers = {} } = {}) {
  const res = await fetch(BASE + url, {
    method,
    headers: { 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }), ...headers },
    body: body && JSON.stringify(body),
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch {}
  return { status: res.status, json, text, headers: res.headers };
}
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const newKey = () => crypto.randomBytes(12).toString('hex');

try {
  for (let i = 0; i < 150; i++) {
    try { if ((await fetch(`${BASE}/api/health`)).ok) break; } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }

  // --- the door
  assert.equal((await call('GET', '/api/workers')).status, 401, 'no token');
  assert.equal((await call('GET', '/api/workers', { token: 'made-up' })).status, 403, 'made-up token');
  const unsigned = `${b64({ alg: 'none', typ: 'JWT' })}.${b64({ id: 'x', role: 'admin' })}.`;
  assert.notEqual((await call('GET', '/api/auth/users', { token: unsigned })).status, 200, 'unsigned token');
  const elsewhere = crypto.createHmac('sha256', 'another-secret').update('x').digest('base64url');
  assert.notEqual((await call('GET', '/api/auth/users', { token: `${b64({ alg: 'HS256' })}.${b64({ id: 'x', role: 'admin' })}.${elsewhere}` })).status, 200, 'wrong secret');
  const open = await call('GET', '/api/settings');
  assert.ok(!Object.keys(open.json ?? {}).some((k) => k.startsWith('sec_')), 'settings before sign-in keep the secret keys back');
  const headers = await call('GET', '/api/health');
  assert.ok(headers.headers.get('x-content-type-options'), 'browser protection headers');
  assert.ok(!headers.headers.get('x-powered-by'), 'no server banner');
  const outsider = await call('GET', '/api/health', { headers: { origin: 'https://not-ours.example' } });
  assert.notEqual(outsider.headers.get('access-control-allow-origin'), 'https://not-ours.example', 'another site is not allowed');
  console.log('ok  the door turns away tokens that prove nothing');

  // --- the pilot request form
  const good = { name: 'Asha', mobile: '9876543210', factory: 'Acme Cartons', city: 'Hosur', workers: 'Up to 25' };
  assert.equal((await call('POST', '/api/pilot', { body: { ...good, key: newKey(), name: '' } })).status, 400, 'no name');
  assert.equal((await call('POST', '/api/pilot', { body: { ...good, key: newKey(), mobile: '123' } })).status, 400, 'short mobile');
  assert.equal((await call('POST', '/api/pilot', { body: { ...good, key: 'short' } })).status, 400, 'bad key');
  assert.equal((await call('POST', '/api/pilot', { body: { ...good, key: newKey(), note: 'x'.repeat(1001) } })).status, 400, 'long note');
  // Robots tick the hidden box; they are answered politely and nothing is kept
  assert.equal((await call('POST', '/api/pilot', { body: { ...good, key: newKey(), website: 'http://spam' } })).status, 201, 'honeypot');
  const quoted = await call('POST', '/api/pilot', { body: { ...good, key: newKey(), factory: "Rob'); DROP TABLE pilot_requests; --" } });
  assert.equal(quoted.status, 201, 'a quote is text, not a command');
  const owner = (await call('POST', '/api/owner/login', { body: { password: 'owner-test-password-1' } })).json?.token;
  assert.ok(owner, 'the owner password signs in');
  const after = await call('GET', '/api/owner/pilots', { token: owner });
  assert.equal(after.status, 200, 'the pilot table is still there');
  assert.ok(after.text.includes('DROP TABLE'), 'the quote was kept as plain text');
  console.log('ok  the pilot form checks every answer and keeps quotes harmless');

  let limited = false;
  for (let i = 0; i < 30 && !limited; i++) {
    limited = (await call('POST', '/api/pilot', { body: { ...good, key: newKey() } })).status === 429;
  }
  assert.ok(limited, 'the pilot form stops a flood from one address');
  console.log('ok  the pilot form stops a flood');

  // --- the owner's dashboard
  assert.equal((await call('GET', '/api/owner/pilots')).status, 401, 'no owner token');
  assert.equal((await call('GET', '/api/owner/reports')).status, 401, 'no owner token for reports');
  await call('POST', '/api/auth/setup', { body: { username: 'boss', password: 'admin-password-1' } });
  const admin = (await call('POST', '/api/auth/login', { body: { username: 'boss', password: 'admin-password-1' } })).json.token;
  assert.equal((await call('GET', '/api/owner/pilots', { token: admin })).status, 401, 'a company admin is not the owner');
  assert.equal((await call('PATCH', '/api/owner/pilots/1', { token: admin, body: { called: true } })).status, 401, 'nor can one mark a request called');
  let ownerLimited = false;
  for (let i = 0; i < 10 && !ownerLimited; i++) {
    ownerLimited = (await call('POST', '/api/owner/login', { body: { password: `guess-${i}` } })).status === 429;
  }
  assert.ok(ownerLimited, 'guessing the owner password is rate limited');
  console.log('ok  the owner dashboard is its own door, and guessing it is slowed');

  console.log('public surface checks passed');
} finally {
  const done = new Promise((r) => server.once('exit', r));
  server.kill('SIGTERM');
  await done;
  await database.drop();
}
