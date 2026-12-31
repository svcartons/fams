/**
 * Regression: kiosk punch recording (online, retries, offline queue) and offline sync.
 * Needs Node 22.18+ (runs TypeScript). Run: node frontend/scripts/test-kiosk-punch.mjs
 */
import assert from 'node:assert/strict';
import { recordPunch, postWithRetry, syncQueue, chunk, trimPhotos } from '../src/modules/kiosk/punch.ts';

const payload = { employeeCode: 'E1', eventType: 'auto', method: 'face', confidence: 90, clientEventId: 'c1', occurredAt: '2026-12-03T05:00:00.000Z' };
const err = (status, message = 'boom') => Object.assign(new Error(message), { status });

function deps({ responses = [], online = true } = {}) {
  const log = { posts: 0, waits: [], queued: [], removed: [] };
  return {
    log,
    d: {
      async post() {
        const r = responses[log.posts++];
        if (r instanceof Error) throw r;
        return r;
      },
      async enqueue(e) { log.queued.push(e); },
      async remove(ids) { log.removed.push(...ids); },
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

// A refused punch shows the reason at once and is never queued
t = deps({ responses: [err(409, 'Worker is deactivated'), { eventType: 'checked-in' }] });
assert.deepEqual(await recordPunch(payload, 'Ravi', opts({ retries: 3, offlineMode: true }), t.d), { kind: 'failed', message: 'Worker is deactivated' });
assert.equal(t.log.posts, 1);
assert.deepEqual(t.log.removed, ["c1"]);

// Lunch: the request, the messages and the offline copy
t = deps({ responses: [{ eventType: 'lunch-break', lunch: 'started' }] });
assert.equal((await recordPunch({ ...payload, eventType: 'lunch-break' }, 'Ravi', opts(), t.d)).message, 'Lunch started');
t = deps({ responses: [{ eventType: 'checked-in', lunch: 'ended' }] });
assert.equal((await recordPunch(payload, 'Ravi', opts(), t.d)).message, 'Lunch ended');
t = deps({ online: false });
await recordPunch({ ...payload, eventType: 'lunch-break' }, 'Ravi', opts({ offlineMode: true }), t.d);
assert.equal(t.log.queued[0].eventType, 'lunch-break');

// postWithRetry rethrows the last error
t = deps({ responses: [err(500, 'a'), err(500, 'b')] });
await assert.rejects(postWithRetry(payload, 1, t.d), /b/);

// Offline sync
const warn = console.warn;
const q = [{ clientEventId: 'a', employeeCode: 'E1', eventType: 'auto', method: 'face', confidence: 1, timestamp: 't' }, { clientEventId: 'b' }, { clientEventId: 'c' }];
let removed = [];
let refused = [];
const sd = (bulk, online = true, queued = q) => ({
  getQueued: async () => queued,
  bulkSync: bulk,
  remove: async (ids) => { removed = ids; },
  reject: async (items) => { refused = items; },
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
console.warn = () => {};
let reportedFailure = false;
assert.deepEqual(await syncQueue({ ...sd(async () => { throw err(500); }), onFailure: () => { reportedFailure = true; } }), { removed: 0 });
assert.equal(reportedFailure, true);
console.warn = warn;

// What the server will never take is set aside with its reason, and not sent again
await syncQueue(sd(async () => ({ results: [{ clientEventId: 'a', status: 'merged' }, { clientEventId: 'b', status: 'rejected', reason: 'Worker not found' }, { clientEventId: 'c', status: 'failed' }] })));
assert.deepEqual(removed, ['a']);
assert.deepEqual(refused, [{ clientEventId: 'b', reason: 'Worker not found' }]);
let sent = null;
await syncQueue(sd(async (events) => { sent = events; return { results: [] }; }, true, [{ clientEventId: 'x', rejectedReason: 'no' }, { clientEventId: 'y' }]));
assert.deepEqual(sent.map((e) => e.clientEventId), ['y']);

// A queued punch keeps its photo and flag fields
const evidence = { snapshot: 'data:image/jpeg;base64,x', livenessAttempts: 2, matchDistance: 0.4, threshold: 0.55, livenessEnabled: true };
t = deps({ online: false });
await recordPunch({ ...payload, ...evidence }, 'Ravi', opts({ offlineMode: true }), t.d);
assert.deepEqual(t.log.queued[0], { clientEventId: 'c1', employeeCode: 'E1', workerName: 'Ravi', eventType: 'auto', method: 'face', confidence: 90, timestamp: payload.occurredAt, ...evidence });

// batches of 10, oldest punch first
assert.deepEqual(chunk(Array.from({ length: 25 }, (_, i) => i), 10).map((c) => c.length), [10, 10, 5]);
assert.deepEqual(chunk([], 10), []);
const many = Array.from({ length: 25 }, (_, i) => ({ clientEventId: `p${i}`, timestamp: new Date(Date.UTC(2026, 0, 1, 0, i)).toISOString(), ...evidence }));
const shuffled = [...many].reverse();
let calls = [];
const gone = [];
const batching = (fail) => ({
  getQueued: async () => shuffled,
  bulkSync: async (events) => {
    calls.push(events);
    const e = fail(calls.length);
    if (e) throw e;
    return { results: events.map((x) => ({ clientEventId: x.clientEventId, status: 'merged' })) };
  },
  remove: async (ids) => { gone.push(...ids); },
  reject: async () => {},
  isOnline: () => true,
});
const warnings = [];
console.warn = (...args) => warnings.push(args);
assert.deepEqual(await syncQueue(batching((n) => n === 2 && err(500))), { removed: 15 });
assert.equal(warnings.length, 1, 'the failed batch is logged');
console.warn = warn;
assert.deepEqual(calls.map((c) => c.length), [10, 10, 5]);
assert.equal(calls[0][0].clientEventId, 'p0', 'oldest first, whatever order storage returns');
assert.equal(calls[2][4].clientEventId, 'p24');
assert.equal(calls[0][0].snapshot, evidence.snapshot);
assert.equal(calls[0][0].livenessAttempts, 2);
assert.equal(calls[0][0].threshold, 0.55);
assert.ok(gone.includes('p0') && gone.includes('p24') && !gone.includes('p10'), 'a failed batch does not block the rest');
calls = [];
assert.deepEqual(await syncQueue(batching((n) => n === 2 && err(401))), { auth: true });
assert.equal(calls.length, 2, 'nothing more is sent after the token is refused');

// Near-full storage drops the oldest photos, never the punches
const photos = [{ id: 1, snapshot: 'aaaa' }, { id: 2, snapshot: 'bbbb' }, { id: 3 }, { id: 4, snapshot: 'cccc' }];
assert.deepEqual(trimPhotos(photos, 8), [{ id: 1 }, { id: 2, snapshot: 'bbbb' }, { id: 3 }, { id: 4, snapshot: 'cccc' }]);
assert.deepEqual(trimPhotos(photos, 0).map((p) => p.snapshot), [undefined, undefined, undefined, undefined]);
assert.deepEqual(trimPhotos(photos, 12), photos);
assert.equal(photos[0].snapshot, 'aaaa', 'the input is not changed');

console.log('kiosk punch checks passed');

// A tablet moved to another company never sends the old company's punches
const { companyOfKioskToken, splitByCompany } = await import('../src/modules/kiosk/punch.ts');
assert.equal(companyOfKioskToken('fams-kiosk-abc123'), 1);
assert.equal(companyOfKioskToken('fams-kiosk-7.abc123'), 7);
assert.equal(companyOfKioskToken(null), 1);
assert.deepEqual(splitByCompany([{ id: 1 }, { id: 2, company: 1 }, { id: 3, company: 2 }], 2), { mine: [{ id: 3, company: 2 }], held: 2 });
assert.deepEqual(splitByCompany([{ id: 1 }, { id: 3, company: 2 }], 1), { mine: [{ id: 1 }], held: 1 });

const away = deps({ responses: [Object.assign(err(409), { code: 'WRONG_NETWORK' })] });
assert.equal((await recordPunch(payload, 'A', opts({ offlineMode: true }), away.d)).kind, 'offline');
assert.deepEqual(away.log.removed, []);
