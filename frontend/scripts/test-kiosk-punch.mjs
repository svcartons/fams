/**
 * Regression: kiosk punch recording (online, retries, offline queue) and offline sync.
 * Needs Node 22.18+ (runs TypeScript). Run: node frontend/scripts/test-kiosk-punch.mjs
 */
import assert from 'node:assert/strict';
import { recordPunch, postWithRetry, syncQueue } from '../src/modules/kiosk/punch.ts';

const payload = { employeeCode: 'E1', eventType: 'auto', method: 'face', confidence: 90, clientEventId: 'c1', occurredAt: '2026-12-03T05:00:00.000Z' };
const err = (status, message = 'boom') => Object.assign(new Error(message), { status });

function deps({ responses = [], online = true } = {}) {
  const log = { posts: 0, waits: [], queued: [] };
  return {
    log,
    d: {
      async post() {
        const r = responses[log.posts++];
        if (r instanceof Error) throw r;
        return r;
      },
      async enqueue(e) { log.queued.push(e); },
      isOnline: () => online,
      async wait(ms) { log.waits.push(ms); },
    },
  };
}
const opts = (o = {}) => ({ retries: 0, offlineMode: false, ...o });

// Online success
let t = deps({ responses: [{ eventType: 'checked-in', worker: { name: 'Asha' } }] });
assert.deepEqual(await recordPunch(payload, 'E1 name', opts(), t.d), { kind: 'success', workerName: 'Asha', message: 'Checked in' });
t = deps({ responses: [{ result: { eventType: 'checked-out' } }] });
assert.deepEqual(await recordPunch(payload, 'Ravi', opts(), t.d), { kind: 'success', workerName: 'Ravi', message: 'Checked out' });

// Duplicate and server-queued
t = deps({ responses: [{ syncStatus: 'duplicate', eventType: 'checked-in' }] });
assert.equal((await recordPunch(payload, 'Ravi', opts(), t.d)).kind, 'duplicate');
t = deps({ responses: [{ queued: true }] });
assert.deepEqual(await recordPunch(payload, 'Ravi', opts(), t.d), { kind: 'offline', workerName: 'Ravi', queuedLocally: false });

// Retries back off 400 ms then 800 ms
t = deps({ responses: [err(500), err(500), { eventType: 'checked-in' }] });
assert.equal((await recordPunch(payload, 'Ravi', opts({ retries: 2 }), t.d)).kind, 'success');
assert.equal(t.log.posts, 3);
assert.deepEqual(t.log.waits, [400, 800]);

// Auth failure stops at once
t = deps({ responses: [err(401), { eventType: 'checked-in' }] });
assert.deepEqual(await recordPunch(payload, 'Ravi', opts({ retries: 3 }), t.d), { kind: 'auth' });
assert.equal(t.log.posts, 1);

// Device offline with offline mode: queued without posting
t = deps({ online: false });
assert.deepEqual(await recordPunch(payload, 'Ravi', opts({ offlineMode: true }), t.d), { kind: 'offline', workerName: 'Ravi', queuedLocally: true });
assert.equal(t.log.posts, 0);
assert.deepEqual(t.log.queued[0], { clientEventId: 'c1', employeeCode: 'E1', workerName: 'Ravi', eventType: 'auto', method: 'face', confidence: 90, timestamp: payload.occurredAt });
// Device offline without offline mode: still tries to post
t = deps({ online: false, responses: [{ eventType: 'checked-in' }] });
assert.equal((await recordPunch(payload, 'Ravi', opts(), t.d)).kind, 'success');

// Error: queued when offline mode is on, failed otherwise
t = deps({ responses: [err(500)] });
assert.equal((await recordPunch(payload, 'Ravi', opts({ offlineMode: true }), t.d)).kind, 'offline');
assert.equal(t.log.queued.length, 1);
t = deps({ responses: [err(500, 'Server down')] });
assert.deepEqual(await recordPunch(payload, 'Ravi', opts(), t.d), { kind: 'failed', message: 'Server down' });
t = deps({ responses: [err(500, '')] });
assert.deepEqual(await recordPunch(payload, 'Ravi', opts(), t.d), { kind: 'failed', message: 'Scan failed' });

// postWithRetry rethrows the last error
t = deps({ responses: [err(500, 'a'), err(500, 'b')] });
await assert.rejects(postWithRetry(payload, 1, t.d), /b/);

// Offline sync
const q = [{ clientEventId: 'a', employeeCode: 'E1', eventType: 'auto', method: 'face', confidence: 1, timestamp: 't' }, { clientEventId: 'b' }, { clientEventId: 'c' }];
let removed = [];
const sd = (bulk, online = true, queued = q) => ({
  getQueued: async () => queued,
  bulkSync: bulk,
  remove: async (ids) => { removed = ids; },
  isOnline: () => online,
});
assert.deepEqual(await syncQueue(sd(async () => ({ results: [] }), false)), { skipped: true });
assert.deepEqual(await syncQueue(sd(async () => ({ results: [] }), true, [])), { removed: 0 });
assert.deepEqual(
  await syncQueue(sd(async () => ({ results: [{ clientEventId: 'a', status: 'merged' }, { clientEventId: 'b', status: 'skipped' }, { clientEventId: 'c', status: 'failed' }] }))),
  { removed: 2 }
);
assert.deepEqual(removed, ['a', 'b']);
assert.deepEqual(await syncQueue(sd(async () => { throw err(401); })), { auth: true });
assert.deepEqual(await syncQueue(sd(async () => { throw err(500); })), { removed: 0 });

console.log('kiosk punch checks passed');
