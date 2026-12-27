/**
 * End to end: the settings that lock people out or send alerts do what they say.
 * Needs a throwaway Postgres, as test:security does. Run: cd backend && npm run test:settings
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { asCompany, throwawayDatabase } from './lib/testDatabase.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const { PrismaClient } = require('@prisma/client');
const PORT = 3023;
const U = `http://127.0.0.1:${PORT}/api`;
const database = await throwawayDatabase('settings');
Object.assign(process.env, {
  DATABASE_URL: database.url, PORT: String(PORT), NODE_ENV: 'test', LOG_LEVEL: 'error', BREVO_API_KEY: '', SMTP_HOST: '',
  JWT_SECRET: 'settings-test-secret-settings-test-secret', BIOMETRIC_ENCRYPTION_KEY: 'settings-test-key',
});
delete process.env.MULTI_COMPANY;
delete process.env.ORIGIN_SECRET;
delete process.env.TRUST_PROXY;
const db = new PrismaClient({ datasources: { db: { url: asCompany(database.url, 1) } } });

function totp(secret) {
  const bits = [...secret].map((c) => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(c).toString(2).padStart(5, '0')).join('');
  const key = Buffer.from(bits.match(/.{8}/g).map((b) => parseInt(b, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000)));
  const d = crypto.createHmac('sha1', key).update(counter).digest();
  return String((d.readUInt32BE(d[19] & 15) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}

const server = spawn(process.execPath, ['dist/index.js'], { cwd: root, env: process.env, stdio: ['ignore', 'ignore', 'inherit'] });
try {
  for (let i = 0; !(await fetch(`${U}/health`).then((r) => r.ok).catch(() => false)); i++) {
    assert.ok(i < 100, 'server did not start');
    await new Promise((r) => setTimeout(r, 100));
  }
  // `from` is the visitor's address, as a trusted proxy reports it
  const call = async (method, url, token, body, from) => {
    const r = await fetch(U + url, {
      method, body: body && JSON.stringify(body),
      headers: { 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }), ...(from && { 'x-forwarded-for': from }) },
    });
    return { status: r.status, body: await r.json().catch(() => null) };
  };
  const status = async (...args) => (await call(...args)).status;
  const login = (username, password, otp) => call('POST', '/auth/login', null, { username, password, otp });

  assert.equal(await status('POST', '/auth/setup', null, { username: 'boss', password: 'admin-password-1' }), 200);
  const boss = (await login('boss', 'admin-password-1')).body.token;
  assert.equal(await status('POST', '/auth/users', boss, { username: 'sup', password: 'super-password-1', name: 'Sup', role: 'supervisor' }), 201);
  let sup = (await login('sup', 'super-password-1')).body.token;
  const save = (body, token = boss) => call('PUT', '/settings', token, body);

  // --- Allowed networks ---
  const FACTORY = '203.0.113.7';
  const HOME = '198.51.100.9';
  const { token: kiosk } = (await call('POST', '/settings/regenerate-kiosk-token', boss)).body;
  for (const n of [1, 2, 3]) assert.equal(await status('POST', '/workers', boss, { employeeCode: `W${n}`, name: `Worker ${n}`, department: 'Packing' }), 201);
  let n = 0;
  const event = (employeeCode) => ({ employeeCode, eventType: 'auto', method: 'face', confidence: 90, clientEventId: `e${++n}`, snapshot: 'data:image/jpeg;base64,/9j/4AAQSkZJRg==' });
  const punch = (code, from) => call('POST', '/attendance', kiosk, event(code), from);

  // An old site that saved the switch which never worked: nothing changes for its tablet
  assert.equal((await save({ sec_ip_whitelist: 'true', sec_ip_list: '192.168.1.0/24' })).status, 200);
  assert.equal((await punch('W1', FACTORY)).status, 201, 'the old switch locks nobody out');

  assert.equal((await save({ sec_network_lock: 'true', sec_ip_list: '' })).status, 409, 'an empty list');
  assert.equal((await save({ sec_network_lock: 'true', sec_ip_list: 'office wifi' })).status, 409, 'not an address');
  const wrong = await save({ sec_network_lock: 'true', sec_ip_list: HOME });
  assert.equal(wrong.status, 409);
  assert.match(wrong.body.error, /203\.0\.113\.7/, 'names the tablet that would be refused');
  assert.equal((await punch('W2', FACTORY)).status, 201, 'a refused save changes nothing');

  assert.equal((await save({ sec_network_lock: 'true', sec_ip_list: FACTORY })).status, 200);
  assert.equal((await punch('W3', FACTORY)).status, 201);
  const refused = await punch('W1', HOME);
  assert.deepEqual([refused.status, refused.body.code], [409, 'WRONG_NETWORK']);
  assert.equal(await status('POST', '/attendance/bulk-sync', kiosk, { events: [event('W1')] }, HOME), 409, 'saved punches wait');
  assert.equal(await status('GET', '/workers/faces', kiosk, undefined, HOME), 200, 'the tablet stays paired');
  assert.equal(await db.auditLog.count({ where: { action: 'Check-in Refused (network)' } }), 1, 'logged once, not on every try');
  const seen = (await call('GET', '/settings/networks', boss, undefined, HOME)).body;
  assert.deepEqual([seen.here.address, seen.tablet.address, seen.refused.address], [HOME, FACTORY, HOME]);
  assert.equal(await status('GET', '/settings/networks', sup), 403);
  assert.equal((await save({ sec_network_lock: 'false' })).status, 200);
  assert.equal((await punch('W1', HOME)).status !== 409, true, 'off again: any network');

  // --- Face registered: on the face, not on adding the worker ---
  await save({ notif_channel: 'email', notif_email: 'owner@factory.example', notif_quiet_hours: 'false', notif_enrollment: 'true' });
  // Email is not set up here, so each alert leaves one line in the audit log
  const alerts = async () => { await new Promise((r) => setTimeout(r, 300)); return db.auditLog.count({ where: { action: 'Notification Email Failed' } }); };
  const before = await alerts();
  assert.equal(await status('POST', '/workers', boss, { employeeCode: 'W9', name: 'New', department: 'Packing' }), 201);
  assert.equal(await alerts(), before);
  assert.equal(await status('PUT', '/workers/W9/check', boss, { agreedOn: '2026-12-01', adult: true }), 200);
  assert.equal(await status('PATCH', '/workers/W9/face', boss, { faceDescriptor: Array(128).fill(0.1) }), 200);
  assert.equal(await alerts(), before + 1);

  // --- Two-step sign-in ---
  const noStep = await save({ sec_mfa_enabled: 'true' });
  assert.equal(noStep.status, 409, 'an admin without it cannot require it');
  const enrol = async (token) => {
    const { secret } = (await call('POST', '/auth/mfa/setup', token)).body;
    assert.equal(await status('POST', '/auth/mfa/enable', token, { otp: totp(secret) }), 200);
    return secret;
  };
  const bossSecret = await enrol(boss);
  assert.equal(await status('GET', '/workers', sup), 200);
  assert.equal((await save({ sec_mfa_enabled: 'true' })).status, 200);
  assert.equal(await status('GET', '/workers', boss), 200, 'the admin carries on');

  // The supervisor's open session, and a new one, can only set it up
  for (const token of [sup, (await login('sup', 'super-password-1')).body.token]) {
    const stop = await call('GET', '/workers', token);
    assert.deepEqual([stop.status, stop.body.code], [403, 'TWO_STEP_SETUP']);
    assert.equal(await status('POST', '/auth/change-password', token, { currentPassword: 'x', newPassword: 'y' }), 403);
    assert.equal((await call('GET', '/auth/session', token)).body.user.mfaEnrollmentSuggested, true);
  }
  sup = (await login('sup', 'super-password-1')).body.token;
  await enrol(sup);
  assert.equal(await status('GET', '/workers', sup), 200, 'set up: straight in');
  assert.equal((await login('sup', 'super-password-1')).body.code, 'MFA_REQUIRED');
  assert.equal(await status('POST', '/auth/mfa/disable', sup, { otp: '000000' }), 409, 'cannot be turned off while required');
  assert.equal(await status('GET', '/workers/faces', kiosk), 200, 'the kiosk is not asked');

  // A password alone must not show an admin's private settings
  assert.equal(await status('POST', '/auth/users', boss, { username: 'boss2', password: 'admin-password-2', name: 'B', role: 'admin' }), 201);
  const second = (await login('boss2', 'admin-password-2')).body.token;
  assert.equal((await call('GET', '/settings', second)).body.sec_kiosk_token, undefined);
  assert.ok((await call('GET', '/settings', boss)).body.sec_kiosk_token);
  assert.equal((await login('boss', 'admin-password-1', totp(bossSecret))).status, 200);
  assert.equal((await save({ sec_mfa_enabled: 'false' })).status, 200);
  assert.equal(await status('GET', '/workers', second), 200, 'no longer required');

  // --- Shift short of workers ---
  const sent = [];
  require('../dist/utils/notifications.js').sendWebhookNotification = async (key, text) => { sent.push([key, text]); };
  const { checkShortShifts } = require('../dist/modules/punches/index.js');
  const { clearSettingsCache } = require('../dist/utils/settingsCache.js');
  await db.attendanceEvent.deleteMany();
  const shift = await db.shift.create({ data: { name: 'Day', startTime: '09:00', endTime: '17:00', capacity: 3 } });
  await db.worker.updateMany({ data: { shiftId: shift.id } });
  const at = (time, day = '2026-12-23') => new Date(`${day}T${time}:00+05:30`);
  const comeIn = async (code, time) => {
    const w = await db.worker.findFirst({ where: { employeeCode: code } });
    await db.attendanceEvent.create({ data: { workerId: w.id, eventType: 'checked-in', timestamp: at(time), workDate: '2026-12-23' } });
  };
  const set = async (key, value) => {
    await db.systemSetting.upsert({ where: { companyId_key: { companyId: 1, key } }, update: { value }, create: { key, value } });
    clearSettingsCache();
  };
  const run = async (...a) => { sent.length = 0; await checkShortShifts(at(...a)); return sent.length; };
  await set('notif_low_capacity', 'false');
  assert.equal(await run('09:45'), 0, 'switched off');
  await set('notif_low_capacity', 'true');
  await set('notif_capacity_pct', '80');
  await comeIn('W1', '09:00');
  await comeIn('W2', '09:05');
  assert.equal(await run('09:15'), 0, 'too early to say');
  assert.equal(await run('09:45'), 1);
  assert.match(sent[0][1], /2 of 3/);
  assert.equal(await run('10:00'), 0, 'once a day');
  assert.equal(await run('09:45', '2026-12-26'), 0, 'a weekly off');
  assert.equal(await run('12:00', '2026-12-24'), 0, 'too late to be news');
  assert.equal(await run('09:45', '2026-12-24'), 1, 'the next day, nobody in');
  await db.attendanceEvent.deleteMany();
  for (const [code, time] of [['W1', '09:00'], ['W2', '09:00'], ['W3', '09:10']]) await comeIn(code, time);
  const again = await db.shift.create({ data: { name: 'Full', startTime: '09:00', endTime: '17:00', capacity: 3 } });
  await db.worker.updateMany({ data: { shiftId: again.id } });
  await db.shift.delete({ where: { id: shift.id } });
  assert.equal(await run('09:45'), 0, 'a full shift is not short');

  console.log('settings end to end checks passed');
} finally {
  server.kill();
  await db.$disconnect();
  await require('../dist/db.js').default.$disconnect().catch(() => {});
  await database.drop();
}
