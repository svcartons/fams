/**
 * Enrolment photos are encrypted in the database and plain through the API. Needs PostgreSQL
 * reached as a superuser (see scripts/lib/testDatabase.mjs):
 *   TEST_PG=postgresql://postgres:test@127.0.0.1:5440 npm run test:photos
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { asCompany, throwawayDatabase } from './lib/testDatabase.mjs';

const require = createRequire(import.meta.url);
const jwt = require('jsonwebtoken');
const { PrismaClient } = require('@prisma/client');

const port = 3912;
const database = await throwawayDatabase('photos');
const env = {
  ...process.env, PORT: String(port), JWT_SECRET: 'test-secret-test-secret-test-secret-1234', BIOMETRIC_ENCRYPTION_KEY: 'test-biometric-key-for-face-photos', MULTI_COMPANY: '',
  DATABASE_URL: database.url, NODE_ENV: 'development', LOG_LEVEL: 'error',
};

// A photo saved by the old code, before the server starts
const raw = new PrismaClient({ datasources: { db: { url: asCompany(database.url) } } });
const oldPhoto = 'data:image/jpeg;base64,T0xE';
const old = await raw.worker.create({ data: { employeeCode: 'OLD1', name: 'Old', department: 'x', avatarPhoto: oldPhoto } });

const server = spawn('node', ['dist/index.js'], { env, stdio: 'ignore' });
try {
  for (let i = 0; ; i++) {
    try { await fetch(`http://127.0.0.1:${port}/api/health`); break; } catch (err) { if (i > 100) throw err; await new Promise((r) => setTimeout(r, 100)); }
  }
  await new Promise((r) => setTimeout(r, 1500));
  const call = async (method, path, token, body) => {
    const res = await fetch(`http://127.0.0.1:${port}${path}`, {
      method,
      headers: { 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }) },
      body: body && JSON.stringify(body),
    });
    assert.ok(res.ok, `${method} ${path} ${res.status}`);
    return res.json();
  };
  const stored = async (code) => (await raw.worker.findFirst({ where: { employeeCode: code } }));

  const migrated = await stored('OLD1');
  assert.match(migrated.avatarPhoto, /^enc:v1:/, 'old photo is encrypted at start');
  assert.equal(migrated.updatedAt.getTime(), old.updatedAt.getTime(), 'retention date is unchanged');

  await call('POST', '/api/auth/setup', undefined, { username: 'boss', password: 'boss-password-1', name: 'Boss' });
  const { token } = await call('POST', '/api/auth/login', undefined, { username: 'boss', password: 'boss-password-1' });
  await call('POST', '/api/workers', token, { employeeCode: 'NEW1', name: 'New', department: 'x' });
  const photo = 'data:image/jpeg;base64,TkVX';
  const descriptor = Array.from({ length: 128 }, (_, i) => (i % 7) / 10);
  await call('PUT', '/api/workers/NEW1/check', token, { agreedOn: '2026-12-01', adult: true });
  await call('PATCH', '/api/workers/NEW1/face', token, { faceDescriptor: descriptor, avatarPhoto: photo });
  assert.match((await stored('NEW1')).avatarPhoto, /^enc:v1:/, 'new photo is encrypted');

  assert.equal((await call('GET', '/api/workers/NEW1', token)).avatarPhoto, photo);
  const list = await call('GET', '/api/workers', token);
  assert.deepEqual(list.map((w) => w.avatarPhoto).sort(), [photo, oldPhoto].sort());

  // Reads that reach the worker through another record
  const { withFacePhotos } = require('../dist/utils/facePhotos.js');
  process.env.JWT_SECRET = env.JWT_SECRET;
  process.env.BIOMETRIC_ENCRYPTION_KEY = env.BIOMETRIC_ENCRYPTION_KEY;
  const app = withFacePhotos(raw);
  const worker = await stored('NEW1');
  await raw.attendanceEvent.create({ data: { workerId: worker.id, eventType: 'CHECK_IN', workDate: '2026-12-10' } });
  const nested = await app.attendanceEvent.findFirst({ include: { worker: true } });
  assert.equal(nested.worker.avatarPhoto, photo);
  const selected = await app.attendanceEvent.findFirst({ select: { worker: { select: { avatarPhoto: true } } } });
  assert.equal(selected.worker.avatarPhoto, photo);

  console.log('face photo checks passed');
} finally {
  server.kill();
  await raw.$disconnect();
  await new Promise((r) => setTimeout(r, 500));
  await database.drop();
}
