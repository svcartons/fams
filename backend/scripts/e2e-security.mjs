/**
 * The security fixes, against the real server and a throwaway database:
 * wages are admin-only, turning off two-step sign-in needs a code, and logout,
 * password and role changes end old sessions.
 *   TEST_PG=postgresql://postgres:test@127.0.0.1:5440 node scripts/e2e-security.mjs   (after npm run build)
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { throwawayDatabase } from './lib/testDatabase.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 3997;
const BASE = `http://127.0.0.1:${PORT}`;
const database = await throwawayDatabase('security');
const env = {
  ...process.env,
  PORT: String(PORT),
  NODE_ENV: 'test',
  LOG_LEVEL: 'error',
  JWT_SECRET: 'security-test-secret-security-test-secret',
  BIOMETRIC_ENCRYPTION_KEY: 'security-test-biometric-key',
  DATABASE_URL: database.url,
};
delete env.MULTI_COMPANY;

const server = spawn(process.execPath, ['dist/index.js'], { cwd: root, env, stdio: ['ignore', 'ignore', 'inherit'] });
const stop = async () => {
  const done = new Promise((r) => server.once('exit', r));
  server.kill('SIGTERM');
  await done;
};

async function call(method, url, { token, body } = {}) {
  const res = await fetch(BASE + url, {
    method,
    headers: { 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }) },
    body: body && JSON.stringify(body),
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}

/** The 6-digit code an authenticator app would show now. */
function totp(secret) {
  const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = 0, value = 0;
  const bytes = [];
  for (const c of secret) {
    value = (value << 5) | ALPHABET.indexOf(c);
    bits += 5;
    if (bits >= 8) { bytes.push((value >>> (bits - 8)) & 255); bits -= 8; }
  }
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000)));
  const d = crypto.createHmac('sha1', Buffer.from(bytes)).update(counter).digest();
  const i = d[d.length - 1] & 15;
  const n = ((d[i] & 127) << 24) | (d[i + 1] << 16) | (d[i + 2] << 8) | d[i + 3];
  return String(n % 1_000_000).padStart(6, '0');
}

const login = async (username, password, otp) => {
  const r = await call('POST', '/api/auth/login', { body: { username, password, otp } });
  assert.equal(r.status, 200, `sign-in as ${username}: ${JSON.stringify(r.body)}`);
  return r.body.token;
};

try {
  for (let i = 0; i < 100; i++) {
    try { if ((await fetch(`${BASE}/api/health`)).ok) break; } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }

  // An admin, a supervisor and a worker
  assert.equal((await call('POST', '/api/auth/setup', { body: { username: 'boss', password: 'admin-password-1' } })).status, 200);
  const admin = await login('boss', 'admin-password-1');
  assert.equal((await call('POST', '/api/auth/users', {
    token: admin, body: { username: 'sup', password: 'super-password-1', name: 'Sup', role: 'supervisor' },
  })).status, 201);
  const users = (await call('GET', '/api/auth/users', { token: admin })).body;
  const supId = users.find((u) => u.username === 'sup').id;
  assert.equal((await call('POST', '/api/workers', {
    token: admin, body: { employeeCode: 'W1', name: 'Ravi', department: 'Packing', dailyWage: 600, overtimeRate: 90 },
  })).status, 201);

  // 1. Wages: a supervisor edits a name, but cannot change pay
  let sup = await login('sup', 'super-password-1');
  const same = { name: 'Ravi K', department: 'Packing', dailyWage: 600, overtimeRate: 90 };
  const face = { faceDescriptor: Array.from({ length: 128 }, () => 0.1) };

  // With nothing saved in Settings, only an admin may change a worker
  assert.equal((await call('PUT', '/api/workers/W1', { token: sup, body: same })).status, 403, 'no answer saved: supervisor edits');
  assert.equal((await call('PATCH', '/api/workers/W1/face', { token: sup, body: face })).status, 403, 'no answer saved: supervisor face');

  const permit = (value) => call('PUT', '/api/settings', { token: admin, body: { perm_supervisor_enroll_workers: value } });
  assert.equal((await permit('true')).status, 200);
  assert.equal((await call('PUT', '/api/workers/W1', { token: sup, body: same })).status, 200, 'supervisor edits a name');
  assert.equal((await call('PUT', '/api/workers/W1/check', { token: sup, body: { agreedOn: '2026-12-01', adult: true } })).status, 200, 'supervisor records consent');
  assert.equal((await call('PATCH', '/api/workers/W1/face', { token: sup, body: face })).status, 200, 'supervisor updates a face');

  // Turned off, the same supervisor is refused again
  assert.equal((await permit('false')).status, 200);
  assert.equal((await call('PUT', '/api/workers/W1', { token: sup, body: same })).status, 403, 'turned off: supervisor edits');
  assert.equal((await call('PATCH', '/api/workers/W1/face', { token: sup, body: face })).status, 403, 'turned off: supervisor face');
  assert.equal((await call('POST', '/api/workers', { token: sup, body: { employeeCode: 'W9', name: 'X', department: 'D' } })).status, 403, 'turned off: supervisor adds');
  assert.equal((await permit('true')).status, 200);
  assert.equal((await call('PUT', '/api/workers/W1', { token: sup, body: { ...same, dailyWage: 900 } })).status, 403, 'supervisor raises a wage');
  assert.equal((await call('PUT', '/api/workers/W1', { token: sup, body: { ...same, overtimeRate: 200 } })).status, 403, 'supervisor raises OT');
  assert.equal((await call('PUT', '/api/workers/W1', { token: admin, body: { ...same, dailyWage: 650 } })).status, 200, 'admin changes a wage');
  const worker = (await call('GET', '/api/workers/W1', { token: admin })).body;
  assert.equal(Number(worker.dailyWage), 650);
  assert.equal(worker.name, 'Ravi K');

  // The edit form sends empty boxes as '', which is no change to a worker who has none
  assert.equal((await call('PUT', '/api/workers/W1', {
    token: admin, body: { ...same, dailyWage: 650, email: '', phone: '', shiftId: '', role: 'Packer' },
  })).status, 200);
  const [entry] = (await call('GET', '/api/audit', { token: admin })).body;
  assert.equal(entry.details, 'Updated role to Packer', 'only what changed is logged');
  console.log('ok  wages are admin-only; worker and face changes follow the Settings switch');

  // 2. Turning off two-step sign-in needs a current code
  const { secret } = (await call('POST', '/api/auth/mfa/setup', { token: sup })).body;
  assert.equal((await call('POST', '/api/auth/mfa/enable', { token: sup, body: { otp: totp(secret) } })).status, 200);
  assert.equal((await call('POST', '/api/auth/mfa/disable', { token: sup })).status, 401, 'no code');
  assert.equal((await call('POST', '/api/auth/mfa/disable', { token: sup, body: { otp: '000000' } })).status, 401, 'wrong code');
  assert.equal((await call('POST', '/api/auth/mfa/disable', { token: sup, body: { otp: totp(secret) } })).status, 200, 'right code');
  console.log('ok  turning off two-step sign-in needs the code');

  // 3. Logout ends the user's sessions on every device
  const phone = await login('sup', 'super-password-1');
  const laptop = await login('sup', 'super-password-1');
  assert.equal((await call('GET', '/api/auth/session', { token: laptop })).status, 200);
  await call('POST', '/api/auth/logout', { token: phone });
  assert.equal((await call('GET', '/api/auth/session', { token: phone })).status, 401, 'signed-out device');
  assert.equal((await call('GET', '/api/auth/session', { token: laptop })).status, 401, 'other device');
  assert.equal((await call('GET', '/api/auth/session', { token: admin })).status, 200, 'other users unaffected');
  console.log('ok  logout ends the sessions everywhere, only for that user');

  // 4. A password change keeps this device signed in and ends the others
  const a = await login('sup', 'super-password-1');
  const b = await login('sup', 'super-password-1');
  const changed = await call('POST', '/api/auth/change-password', {
    token: a, body: { currentPassword: 'super-password-1', newPassword: 'super-password-2' },
  });
  assert.equal(changed.status, 200);
  assert.ok(changed.body.token, 'fresh session returned');
  assert.equal((await call('GET', '/api/auth/session', { token: changed.body.token })).status, 200, 'this device');
  assert.equal((await call('GET', '/api/auth/session', { token: a })).status, 401, 'old token on this device');
  assert.equal((await call('GET', '/api/auth/session', { token: b })).status, 401, 'other device');
  console.log('ok  password change keeps this device, ends the rest');
  sup = changed.body.token;

  // Audit export is admin-only
  assert.equal((await call('GET', '/api/settings/audit-export', { token: sup })).status, 403, 'supervisor audit export');
  console.log('ok  audit export is admin-only');

  // 5. An admin changing the role, or removing the user, ends their sessions
  sup = await login('sup', 'super-password-2');
  assert.equal((await call('PUT', `/api/auth/users/${supId}`, { token: admin, body: { name: 'Sup', role: 'hr' } })).status, 200);
  assert.equal((await call('GET', '/api/auth/session', { token: sup })).status, 401, 'after role change');
  sup = await login('sup', 'super-password-2');
  assert.equal((await call('DELETE', `/api/auth/users/${supId}`, { token: admin })).status, 200);
  assert.equal((await call('GET', '/api/auth/session', { token: sup })).status, 401, 'after removal');
  console.log('ok  role change and removal end sessions');

  console.log('security checks passed');
} finally {
  await stop();
  await database.drop();
}
