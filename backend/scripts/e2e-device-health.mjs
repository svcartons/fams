/** Browser kiosk health, permissions and company isolation on a throwaway database. */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { randomUUID } from 'node:crypto';
import { asCompany, throwawayDatabase } from './lib/testDatabase.mjs';

const require = createRequire(import.meta.url);
const { PrismaClient } = require('@prisma/client');
const database = await throwawayDatabase('device_health');
Object.assign(process.env, { DATABASE_URL: database.url, MULTI_COMPANY: 'true', PORT: '3046', NODE_ENV: 'test',
  LOG_LEVEL: 'error', JWT_SECRET: 'device-health-test-secret-device-health-test', BIOMETRIC_ENCRYPTION_KEY: 'device-health-test-key' });
const { createCompany } = require('../dist/core/createCompany.js');
const oneId = await createCompany({ name: 'Factory One', username: 'healthboss1', password: 'boss-password-1' });
const twoId = await createCompany({ name: 'Factory Two', username: 'healthboss2', password: 'boss-password-2' });
const one = new PrismaClient({ datasources: { db: { url: asCompany(database.url, oneId) } } });
const two = new PrismaClient({ datasources: { db: { url: asCompany(database.url, twoId) } } });
const oneToken = `fams-kiosk-${oneId}.health-one`;
const twoToken = `fams-kiosk-${twoId}.health-two`;
for (const [db, token] of [[one, oneToken], [two, twoToken]]) {
  await db.systemSetting.upsert({ where: { companyId_key: { companyId: token === oneToken ? oneId : twoId, key: 'sec_kiosk_token' } },
    update: { value: token }, create: { key: 'sec_kiosk_token', value: token } });
}
const server = spawn(process.execPath, ['dist/index.js'], { env: process.env, stdio: ['ignore', 'ignore', 'inherit'] });
const U = 'http://127.0.0.1:3046/api';
try {
  for (let i = 0; !(await fetch(`${U}/health`).then(r => r.ok).catch(() => false)); i++) {
    assert.ok(i < 100, 'server did not start');
    await sleep(100);
  }
  const call = async (method, path, token, body) => {
    const response = await fetch(U + path, { method, headers: { 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }) },
      body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: response.status, body: await response.json().catch(() => null) };
  };
  const admin1 = (await call('POST', '/auth/login', null, { username: 'healthboss1', password: 'boss-password-1' })).body.token;
  const admin2 = (await call('POST', '/auth/login', null, { username: 'healthboss2', password: 'boss-password-2' })).body.token;
  const id = randomUUID();
  const report = { deviceId: id, name: 'Gate tablet', pendingQueueSize: 3, syncProblem: true };
  assert.equal((await call('POST', '/device-health', oneToken, report)).status, 200);
  assert.equal((await call('POST', '/device-health', admin1, report)).status, 403);
  assert.equal((await call('POST', '/device-health', oneToken, { ...report, pendingQueueSize: -1 })).status, 400);
  assert.equal((await call('GET', '/device-health', oneToken)).status, 403);
  const first = await call('GET', '/device-health', admin1);
  assert.equal(first.status, 200);
  assert.equal(first.body.devices.length, 1);
  assert.equal(first.body.devices[0].pendingQueueSize, 3);
  assert.equal(first.body.devices[0].networkQuality, 'sync_error');
  assert.ok(Date.parse(first.body.devices[0].lastSeenAt));
  assert.equal((await call('GET', '/device-health', admin2)).body.devices.length, 0);
  assert.equal(await two.mobileTerminal.count(), 0);
  assert.equal((await call('POST', '/device-health', oneToken, { ...report, pendingQueueSize: 0, syncProblem: false })).status, 200);
  assert.equal((await call('GET', '/device-health', admin1)).body.devices[0].networkQuality, 'online');
  assert.equal(await one.mobileTerminal.count(), 1);
  assert.equal((await call('POST', '/device-health', twoToken, { ...report, deviceId: randomUUID(), name: '' })).status, 200);
  const otherDevices = (await call('GET', '/device-health', admin2)).body.devices;
  assert.equal(otherDevices.length, 1);
  assert.match(otherDevices[0].name, /^Entrance tablet [0-9a-f]{6}$/);
  await one.mobileTerminal.createMany({ data: Array.from({ length: 99 }, (_, n) => ({
    id: randomUUID(), name: `Tablet ${n}`, deviceModel: 'Browser kiosk', pairingCode: `web:test-${n}`, status: 'active',
  })) });
  assert.equal((await call('POST', '/device-health', oneToken, { ...report, deviceId: randomUUID() })).status, 429);
  assert.equal((await call('POST', '/device-health', oneToken, report)).status, 200, 'existing tablets may still report at the limit');
  console.log('device health end to end passed');
} finally {
  server.kill();
  await one.$disconnect();
  await two.$disconnect();
  await database.drop();
}
