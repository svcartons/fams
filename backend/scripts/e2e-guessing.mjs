/**
 * Guessing passwords and codes is slow and soon refused, however it is tried.
 *   TEST_PG=postgresql://postgres:test@127.0.0.1:5440 npm run test:guessing
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { throwawayDatabase } from './lib/testDatabase.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const bcrypt = require('bcryptjs');
const { PrismaClient } = require('@prisma/client');
const PORT = 3990;
const BASE = `http://127.0.0.1:${PORT}`;
const ORIGIN_SECRET = 'o'.repeat(64);
const database = await throwawayDatabase('guessing');
const env = {
  ...process.env, PORT: String(PORT), NODE_ENV: 'test', LOG_LEVEL: 'error', DATABASE_URL: database.url,
  JWT_SECRET: 'guessing-test-secret-guessing-test-secret', BIOMETRIC_ENCRYPTION_KEY: 'guessing-test-key', ORIGIN_SECRET,
};
delete env.MULTI_COMPANY;
const db = new PrismaClient({ datasources: { db: { url: database.superuserUrl } } });
const server = spawn(process.execPath, ['dist/index.js'], { cwd: root, env, stdio: ['ignore', 'ignore', 'inherit'] });

/** Each call comes through the website from its own address, unless one is given. */
let next = 0;
async function post(url, body, { token, from = `203.0.113.${(next++ % 250) + 1}` } = {}) {
  const began = Date.now();
  const res = await fetch(BASE + url, {
    method: 'POST',
    headers: {
      'content-type': 'application/json', 'x-origin-secret': ORIGIN_SECRET, 'x-forwarded-for': `${from}, 198.51.100.7`,
      ...(token && { authorization: `Bearer ${token}` }),
    },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: await res.json().catch(() => null), ms: Date.now() - began };
}
const login = (username, password, options) => post('/api/auth/login', { username, password }, options);
const count = (results, status) => results.filter((r) => r.status === status).length;

function totp(secret) {
  let bits = '';
  for (const c of secret) bits += 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(c).toString(2).padStart(5, '0');
  const key = Buffer.from(bits.match(/.{8}/g).map((b) => parseInt(b, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000)));
  const d = crypto.createHmac('sha1', key).update(counter).digest();
  return String((d.readUInt32BE(d[19] & 15) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}

try {
  for (let i = 0; i < 150; i++) {
    try { if ((await fetch(`${BASE}/api/health`)).ok) break; } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  const PASSWORD = 'correct-password-1';
  assert.equal((await post('/api/auth/setup', { username: 'boss', password: PASSWORD })).status, 200);
  const admin = (await login('boss', PASSWORD)).body.token;
  const names = ['slow', 'burst', 'old', 'thief', 'coder', 'near1', 'near2'];
  await Promise.all(names.map(async (username) => {
    const made = await post('/api/auth/users', { username, password: PASSWORD, name: username, role: 'supervisor' }, { token: admin });
    assert.ok(made.status < 300, `${username}: ${made.status}`);
  }));
  const hashOf = async (username) => (await db.user.findUnique({ where: { username } })).passwordHash;
  assert.equal(bcrypt.getRounds(await hashOf('slow')), 12);

  // An older, cheaper hash is replaced when its owner signs in, and the password still works
  await db.user.update({ where: { username: 'old' }, data: { passwordHash: await bcrypt.hash(PASSWORD, 10) } });
  assert.equal((await login('old', 'wrong')).status, 401);
  assert.equal(bcrypt.getRounds(await hashOf('old')), 10, 'a wrong password changes nothing');
  assert.equal((await login('old', PASSWORD)).status, 200);
  assert.equal(bcrypt.getRounds(await hashOf('old')), 12);
  assert.equal((await login('old', PASSWORD)).status, 200);
  console.log('ok  older passwords are stored more strongly at the next sign-in');

  // One after another, from a new address each time: slower and slower, then refused
  const waits = [];
  for (let i = 0; i < 5; i++) {
    const r = await login('slow', `wrong-${i}`);
    assert.equal(r.status, 401);
    waits.push(r.ms);
  }
  [500, 1000, 2000, 4000, 5000].forEach((least, i) => assert.ok(waits[i] >= least - 20, `guess ${i + 1} took ${waits[i]} ms`));
  assert.equal((await login('slow', PASSWORD)).status, 429, 'locked, even with the right password');
  console.log(`ok  wrong passwords are answered after ${waits.map((ms) => (ms / 1000).toFixed(1)).join(', ')} s, then refused`);

  // All at the same moment: no more are checked than the limit allows
  const burst = await Promise.all(Array.from({ length: 40 }, (_, i) => login('burst', `wrong-${i}`)));
  assert.equal(count(burst, 401), 5);
  assert.equal(count(burst, 429), 35);
  console.log('ok  of 40 guesses sent at once, 5 are checked');

  // One visitor being locked out leaves the others alone
  const bad = '192.0.2.10';
  await Promise.all(Array.from({ length: 5 }, (_, i) => login(`nobody-${i}`, 'wrong', { from: bad })));
  assert.equal((await login('near1', PASSWORD, { from: bad })).status, 429);
  assert.equal((await login('near2', PASSWORD, { from: '192.0.2.11' })).status, 200);
  console.log('ok  a locked visitor does not lock out others who come through the website');

  // A stolen session: the current password and the code cannot be guessed either
  const thief = (await login('thief', PASSWORD)).body.token;
  const tries = await Promise.all(Array.from({ length: 20 }, (_, i) =>
    post('/api/auth/change-password', { currentPassword: `wrong-${i}`, newPassword: 'taken-over-password' }, { token: thief })));
  assert.equal(count(tries, 401), 5);
  assert.equal(count(tries, 429), 15);
  assert.equal((await login('thief', PASSWORD)).status, 200, 'the owner can still sign in');

  const coder = (await login('coder', PASSWORD)).body.token;
  const { secret } = (await post('/api/auth/mfa/setup', {}, { token: coder })).body;
  assert.equal((await post('/api/auth/mfa/enable', { otp: totp(secret) }, { token: coder })).status, 200);
  assert.equal((await post('/api/auth/mfa/setup', {}, { token: coder })).status, 409, 'starting again must not switch it off');
  assert.equal((await db.user.findUnique({ where: { username: 'coder' } })).mfaEnabled, true);
  const codes = await Promise.all(Array.from({ length: 20 }, () => post('/api/auth/mfa/disable', { otp: 'abcdef' }, { token: coder })));
  assert.equal(count(codes, 401), 5);
  assert.equal(count(codes, 429), 15);
  const withCode = await post('/api/auth/login', { username: 'coder', password: PASSWORD, otp: totp(secret) });
  assert.equal(withCode.status, 200, 'the owner still signs in with password and code');
  console.log('ok  a stolen session cannot guess the password or code, or restart two-step to remove it');

  console.log('guessing checks passed');
} finally {
  const done = new Promise((r) => server.once('exit', r));
  server.kill('SIGTERM');
  await done;
  await db.$disconnect();
  await database.drop();
}
