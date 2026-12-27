/**
 * End to end: forgotten passwords and recovery emails, with two companies and a mail server that keeps
 * everything. Needs a throwaway Postgres, as test:isolation does. Run: cd backend && npm run test:recovery
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { mailbox } from './lib/mailbox.mjs';
import { asCompany, throwawayDatabase } from './lib/testDatabase.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const { PrismaClient } = require('@prisma/client');
const PORT = 3035;
const U = `http://127.0.0.1:${PORT}/api/auth`;
const database = await throwawayDatabase('recovery');
const post = await mailbox();
Object.assign(process.env, {
  DATABASE_URL: database.url, MULTI_COMPANY: 'true', PORT: String(PORT), NODE_ENV: 'test', LOG_LEVEL: 'error', TRUST_PROXY: '1',
  JWT_SECRET: 'recovery-test-secret-recovery-test-secret', BIOMETRIC_ENCRYPTION_KEY: 'k', APP_URL: 'https://fams.example',
  BREVO_API_KEY: '', SMTP_HOST: '127.0.0.1', SMTP_PORT: String(post.port), SMTP_USER: '', EMAIL_FROM: 'fams@fams.example',
});
delete process.env.ORIGIN_SECRET;
const { createCompany } = require('../dist/core/createCompany.js');
const { ownerDatabase } = require('../dist/db.js');
const make = async (n) => {
  const id = await createCompany({ name: `Factory ${n}`, username: `boss${n}`, password: `boss-password-${n}` });
  return { id, db: new PrismaClient({ datasources: { db: { url: asCompany(database.url, id) } } }) };
};
const one = await make(1);
const two = await make(2);
const server = spawn(process.execPath, ['dist/index.js'], { cwd: root, env: process.env, stdio: ['ignore', 'ignore', 'inherit'] });
let visitor = 10;
try {
  for (let i = 0; !(await fetch(`${U}/config`).then((r) => r.ok).catch(() => false)); i++) {
    assert.ok(i < 100, 'server did not start');
    await new Promise((r) => setTimeout(r, 100));
  }
  // Each call comes from its own address unless one is given, so the limits are tested on purpose only
  const call = async (method, url, body, { token, from = `203.0.113.${visitor++ % 250}`, headers } = {}) => {
    const r = await fetch(U + url, { method, headers: { 'content-type': 'application/json', 'x-forwarded-for': from, ...(token && { authorization: `Bearer ${token}` }), ...headers }, body: body && JSON.stringify(body) });
    return { status: r.status, body: await r.json().catch(() => null) };
  };
  const signIn = (username, password, from) => call('POST', '/login', { username, password }, { from });
  const forgot = (username, o) => call('POST', '/forgot-password', { username }, o);
  const reset = (token, password, o) => call('POST', '/reset-password', { token, password }, o);
  const linkIn = (mail, page) => new RegExp(`https://fams\\.example/${page}#(\\S+)`).exec(mail.text)[1];
  const user = (who = one) => who.db.user.findFirst({ where: { role: 'admin' } });
  let boss = (await signIn('boss1', 'boss-password-1')).body.token;

  // --- Adding an email: the password, then a link to that address ---
  const addEmail = (email, currentPassword = 'boss-password-1', token = boss) => call('POST', '/email', { email, currentPassword }, { token });
  assert.equal((await addEmail('boss@one.example', 'boss-password-1', null)).status, 401);
  assert.equal((await addEmail('boss@one.example', 'wrong')).body.code, 'WRONG_PASSWORD');
  assert.equal((await addEmail('nonsense')).status, 400);
  assert.equal((await addEmail('Boss@One.example')).status, 200);
  assert.equal((await user()).email, null, 'not saved until the link is opened');
  const confirm = await post.next('boss@one.example');
  assert.ok(!/boss1/.test(confirm.text), 'a mistyped address is told no username');
  const emailLink = linkIn(confirm, 'confirm-email');
  assert.equal((await call('POST', '/confirm-email', { token: `${emailLink}x` })).body.code, 'GONE');
  assert.equal((await call('POST', '/confirm-email', { token: boss })).body.code, 'GONE', 'a session is not a link');
  assert.equal((await call('POST', '/confirm-email', { token: emailLink })).status, 200);
  assert.equal((await user()).email, 'boss@one.example');
  assert.equal((await user(two)).email, null);
  assert.equal((await call('GET', '/session', null, { token: boss })).body.user.email, 'boss@one.example');
  assert.equal((await fetch(`${U}/email`, { method: 'POST', headers: { authorization: `Bearer ${emailLink}` } })).status, 403, 'nor a link a session');

  // --- Forgotten: the same answer for everyone, and a mail only for the right one ---
  const answers = await Promise.all(['boss1', 'BOSS1 ', 'boss2', 'nobody'].map((u) => forgot(u)));
  for (const a of answers) assert.deepEqual([a.status, a.body], [200, { ok: true }]);
  const first = await post.next('boss@one.example');
  const second = await post.next('boss@one.example');
  assert.equal(await post.next('boss@one.example', 300), null);
  assert.equal(post.mails.length, 0, 'nobody else was written to');
  // The link never follows the visitor's own site
  assert.equal((await forgot('boss1', { headers: { origin: 'https://evil.vercel.app' } })).status, 500, 'another site may not ask');
  await forgot('boss1', { headers: { referer: 'https://evil.vercel.app/', 'x-forwarded-host': 'evil.example', 'x-original-host': 'evil.example' } });
  const third = await post.next('boss@one.example');
  assert.ok(!/evil/.test(third.text));
  // Three an hour for one name, silently
  assert.deepEqual((await forgot('boss1')).body, { ok: true });
  assert.equal(await post.next('boss@one.example', 400), null);

  // --- The newest link works once ---
  const [old, link] = [linkIn(first, 'reset-password'), linkIn(third, 'reset-password')];
  assert.notEqual(old, link);
  assert.ok(!JSON.stringify(await user()).includes(link), 'the link itself is not stored');
  assert.equal((await reset(old, 'a-new-password-1')).body.code, 'GONE', 'only the newest');
  assert.equal((await reset(link.replace(/^\d+/, String(two.id)), 'a-new-password-1')).body.code, 'GONE', 'not for another company');
  const check = (token) => call('POST', '/reset-password/check', { token });
  assert.deepEqual((await check(link)).body, { minLen: 12 }, 'says what is needed, and nothing about whose it is');
  for (const dead of [old, link.replace(/^\d+/, String(two.id)), null, 'x']) assert.equal((await check(dead)).body.code, 'GONE');
  assert.equal((await reset(link, 'short')).body.code, 'SHORT');
  assert.equal((await reset(link, 'x'.repeat(73))).body.code, 'LONG');
  assert.equal((await reset(link, 'boss-password-1')).body.code, 'SAME', 'the old password is refused, and the link still works');
  // Locked out by wrong guesses, as someone who forgot usually is
  for (let i = 0; i < 5; i++) await signIn('boss1', 'wrong', '198.51.100.7');
  assert.equal((await signIn('boss1', 'boss-password-1', '198.51.100.8')).status, 429);
  const both = await Promise.all([reset(link, 'a-new-password-1', { from: '198.51.100.7' }), reset(link, 'a-new-password-2', { from: '198.51.100.7' })]);
  assert.deepEqual(both.map((r) => r.status).sort(), [200, 400], 'used once, even at the same moment');
  const now = both[0].status === 200 ? 'a-new-password-1' : 'a-new-password-2';
  assert.equal(both.find((r) => r.status === 200).body.username, 'boss1');
  assert.equal((await reset(link, 'a-new-password-3')).body.code, 'GONE');
  assert.match((await post.next('boss@one.example')).subject, /password was changed/);
  assert.equal((await call('GET', '/session', null, { token: boss })).status, 401, 'signed out everywhere');
  assert.equal((await signIn('boss1', 'boss-password-1')).status, 401, 'the old password is gone');
  boss = (await signIn('boss1', now)).body.token;
  assert.ok(boss, 'and the lock was lifted');
  assert.equal((await signIn('boss2', 'boss-password-2')).status, 200, 'the other company is untouched');

  // --- Too old, two-step, and people who have left ---
  const put = (data) => one.db.user.update({ where: { username: 'boss1' }, data });
  const { hashOf, newResetToken } = require('../dist/modules/recovery/links.js');
  const plant = async (ms, extra = {}) => { const t = newResetToken(one.id); await put({ resetToken: hashOf(t), resetTokenExpiry: new Date(Date.now() + ms), ...extra }); return t; };
  assert.equal((await reset(await plant(-1000), 'a-new-password-4')).body.code, 'GONE');
  assert.equal((await reset(await plant(60_000, { mfaEnabled: true, mfaSecret: 'JBSWY3DPEHPK3PXP' }), 'a-new-password-5')).status, 200);
  assert.equal((await signIn('boss1', 'a-new-password-5')).body.code, 'MFA_REQUIRED', 'two-step sign-in stays on');
  const w = await one.db.worker.create({ data: { employeeCode: 'W1', name: 'Left', department: 'x', isActive: false } });
  assert.equal((await reset(await plant(60_000, { workerId: w.id }), 'a-new-password-6')).body.code, 'GONE');
  await put({ workerId: null, mfaEnabled: false, mfaSecret: null });

  // --- An admin sets one for someone else: older links stop, and the lock is lifted ---
  const admin = (await signIn('boss1', 'a-new-password-5')).body.token;
  assert.equal((await call('POST', '/users', { username: 'sup1', password: 'super-password-1', name: 'Sup', role: 'supervisor' }, { token: admin })).status, 201);
  const sup = await one.db.user.findUnique({ where: { username: 'sup1' } });
  const inbox = newResetToken(one.id);
  await one.db.user.update({ where: { id: sup.id }, data: { resetToken: hashOf(inbox), resetTokenExpiry: new Date(Date.now() + 60_000) } });
  for (let i = 0; i < 5; i++) await signIn('sup1', 'wrong', '198.51.100.30');
  assert.equal((await signIn('sup1', 'super-password-1', '198.51.100.31')).status, 429);
  assert.equal((await call('PUT', `/users/${sup.id}`, { password: 'super-password-2' }, { token: admin })).status, 200);
  const supToken = (await signIn('sup1', 'super-password-2', '198.51.100.32')).body.token;
  assert.ok(supToken);
  assert.equal((await reset(inbox, 'a-new-password-8')).body.code, 'GONE');
  assert.equal((await call('PUT', `/users/${sup.id}`, { password: 'super-password-3' }, { token: supToken })).status, 403, 'only an admin');
  const after = await one.db.user.findUnique({ where: { username: 'sup1' } });
  assert.deepEqual([after.name, after.role], ['Sup', 'supervisor'], 'nothing else about them changed');
  assert.ok((await call('GET', '/users', null, { token: admin })).body.every((u) => !('passwordHash' in u) && !('resetToken' in u)));

  // --- Changing it while signed in: not to the same one either ---
  const change = (newPassword) => call('POST', '/change-password', { currentPassword: 'super-password-2', newPassword }, { token: supToken });
  const same = await change('super-password-2');
  assert.deepEqual([same.status, same.body.error], [400, 'That is your old password. Choose a different one.']);
  assert.equal((await call('GET', '/session', null, { token: supToken })).status, 200, 'nothing changed');
  assert.equal((await change('super-password-4')).status, 200);

  // --- An email link asked for before a password change is dead ---
  const again = (await signIn('boss1', 'a-new-password-5')).body.token;
  await addEmail('other@one.example', 'a-new-password-5', again);
  const stale = linkIn(await post.next('other@one.example'), 'confirm-email');
  await put({ sessionVersion: { increment: 1 } });
  assert.equal((await call('POST', '/confirm-email', { token: stale })).body.code, 'GONE');
  // A switched-off company
  const last = await plant(60_000);
  await ownerDatabase.company.update({ where: { id: one.id }, data: { status: 'disabled' } });
  await new Promise((r) => setTimeout(r, 30_500));
  assert.equal((await reset(last, 'a-new-password-7')).body.code, 'GONE');

  // --- One address asking again and again ---
  const flood = [];
  for (let i = 0; i < 12; i++) flood.push((await forgot(`guess${i}`, { from: '192.0.2.1' })).status);
  assert.deepEqual(flood.slice(-2), [429, 429]);

  const log = (await one.db.auditLog.findMany()).map((l) => l.action);
  for (const action of ['Email Changed', 'Password Reset Asked', 'Password Reset']) assert.ok(log.includes(action), action);
  console.log('password reset end to end: ok');
} finally {
  server.kill('SIGKILL');
  post.close();
  await Promise.all([one.db.$disconnect(), two.db.$disconnect(), ownerDatabase.$disconnect()]);
  await database.drop();
}
