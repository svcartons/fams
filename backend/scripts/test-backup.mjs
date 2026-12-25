// A backup file cannot be read, changed or cut short without being noticed.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createGzip } from 'node:zlib';
import { Writable } from 'node:stream';
const require = createRequire(import.meta.url);
process.env.BIOMETRIC_ENCRYPTION_KEY = 'backup-test-key';
const { BadBackup, inspect, isLate, lock, unlock } = require('../dist/modules/backup/rules.js');

async function make(lines) {
  const parts = [];
  await pipeline(Readable.from(lines.map((l) => `${JSON.stringify(l)}\n`)), createGzip(), lock(), new Writable({ write(c, _e, d) { parts.push(c); d(); } }));
  return Buffer.concat(parts);
}
const heading = { version: 1, company: 7, name: 'Test Mills', createdAt: '2026-12-25T10:00:00.000Z' };
const file = await make([heading, { table: 'Worker', rows: [{ id: 'a', name: 'Secret Name' }] }, { done: { Worker: 1 } }]);

assert.equal((await inspect(unlock(file))).company, 7);
assert.deepEqual((await inspect(unlock(file))).counts, { Worker: 1 });
assert.ok(!file.includes('Secret') && !file.includes('Test Mills'), 'nothing readable in the file');

assert.throws(() => unlock(Buffer.from('hello')), BadBackup);
assert.throws(() => unlock(file.subarray(0, -20)), /not complete/);
for (const at of [10, 30, file.length - 12]) {
  const changed = Buffer.from(file);
  changed[at] ^= 1;
  assert.throws(() => unlock(changed), BadBackup, `one changed byte at ${at}`);
}
process.env.BIOMETRIC_ENCRYPTION_KEY = 'another-key';
assert.throws(() => unlock(file), BadBackup, 'another server');
process.env.BIOMETRIC_ENCRYPTION_KEY = 'backup-test-key';
await assert.rejects(inspect(unlock(await make([heading, { table: 'Worker', rows: [{ id: 'a' }] }]))), BadBackup, 'no last line');
await assert.rejects(inspect(unlock(await make([heading, { done: { Worker: 1 } }]))), BadBackup, 'fewer rows than it says');

const now = new Date('2026-12-25T10:00:00Z');
const ago = (days, action) => ({ action, createdAt: new Date(now.getTime() - days * 86_400_000) });
assert.equal(isLate(null, now), false, 'backups never switched on');
assert.equal(isLate(ago(2, 'Backup Saved'), now), false);
assert.equal(isLate(ago(4, 'Backup Saved'), now), true);
assert.equal(isLate(ago(4, 'Backup Late'), now), false, 'already told');
assert.equal(isLate(ago(9, 'Backup Turned Off'), now), false);
console.log('backup file: ok');
