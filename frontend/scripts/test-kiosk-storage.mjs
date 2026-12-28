import assert from 'node:assert/strict';
import { readQueueState, enqueueOfflinePunch, getQueuedEvents, markRejected, removeQueuedByClientEventIds } from '../src/modules/kiosk/offlineQueue.ts';
import { recordPunch, syncQueue } from '../src/modules/kiosk/punch.ts';

Object.defineProperty(globalThis, 'navigator', { configurable: true, value: {} });
const key = 'fams_kiosk_offline_queue';
const data = new Map([['fams_kiosk_token', 'fams-kiosk-2.test']]);
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
  getItem: k => data.get(k) ?? null,
  setItem: (k, v) => data.set(k, v),
}});
const payload = { employeeCode: 'A', method: 'face', eventType: 'auto', confidence: 90,
  occurredAt: new Date().toISOString(), clientEventId: 'first' };
const opts = { offlineMode: true, retries: 0 };
const deps = {
  enqueue: enqueueOfflinePunch, remove: removeQueuedByClientEventIds, isOnline: () => true,
  async post() {
    assert.equal((await getQueuedEvents())[0].clientEventId, 'first');
    await syncQueue({ getQueued: getQueuedEvents, isOnline: () => true,
      bulkSync: () => assert.fail('In-flight punch sent twice') });
    throw new Error('Lost acknowledgement');
  }
};
assert.equal((await recordPunch(payload, 'Worker', opts, deps)).kind, 'offline');
assert.equal((await getQueuedEvents()).length, 1);

// IndexedDB comes back after a fallback save. Both stores must remain visible.
const primary = new Map();
globalThis.indexedDB = { open() {
  const req = { result: { close() {}, transaction() {
    const tx = { objectStore: () => ({
      getAll() {
        const read = { result: [...primary.values()] };
        queueMicrotask(() => read.onsuccess());
        return read;
      },
      put(item) { primary.set(item.localId, item); queueMicrotask(() => tx.oncomplete()); },
      delete(id) { primary.delete(id); queueMicrotask(() => tx.oncomplete()); },
    }) };
    return tx;
  } } };
  queueMicrotask(() => req.onsuccess());
  return req;
} };
await enqueueOfflinePunch({ ...payload, clientEventId: 'second' });
assert.equal((await getQueuedEvents()).length, 2);
await markRejected([{ clientEventId: 'first', reason: 'Review' }]);
assert.equal((await getQueuedEvents()).find(e => e.clientEventId === 'first').rejectedReason, 'Review');
assert.equal(primary.size, 1);
await removeQueuedByClientEventIds(['first', 'second']);
assert.deepEqual(await getQueuedEvents(), []);

// Damage to one store must not suppress valid events in the other.
await enqueueOfflinePunch({ ...payload, clientEventId: 'healthy' });
data.set(key, 'broken');
assert.equal((await readQueueState()).damaged, true);
assert.equal((await getQueuedEvents())[0].clientEventId, 'healthy');
await removeQueuedByClientEventIds(['healthy']);
assert.equal(primary.size, 0);
assert.equal(data.get(key), 'broken');
delete globalThis.indexedDB;
for (const raw of ['broken', '{}', '[null]', '[{"localId":"bad"}]']) {
  data.set(key, raw);
  await assert.rejects(getQueuedEvents());
  await assert.rejects(enqueueOfflinePunch(payload));
  assert.equal(data.get(key), raw);
}
data.delete(key);
const write = localStorage.setItem;
localStorage.setItem = () => { throw new Error('Quota exhausted'); };
assert.equal((await recordPunch(payload, 'A', opts, { ...deps, isOnline: () => false })).kind, 'failed');
localStorage.setItem = write;
const success = { ...payload, eventType: 'checked-in', syncStatus: 'accepted' };
assert.equal((await recordPunch(payload, 'A', opts, { ...deps, post: async () => success })).kind, 'success');
assert.deepEqual(await getQueuedEvents(), []);
assert.equal((await recordPunch(payload, 'A', opts, { ...deps, post: async () => ({}) })).kind, 'offline');
await syncQueue({ ...deps, getQueued: getQueuedEvents, bulkSync: async () => ({ results: [
  { clientEventId: 'other', status: 'merged' }, { clientEventId: 'first', status: 'failed' },
  { clientEventId: 'first', status: 'merged' },
] }) });
assert.equal((await getQueuedEvents()).length, 1);
console.log('kiosk storage checks passed');

// Seven days of 250 workers, four scans each, including an interrupted delivery.
const week = Array.from({ length: 7000 }, (_, i) => ({
  employeeCode: 'E' + (i % 250), clientEventId: String(i), method: 'face',
  eventType: 'auto', timestamp: new Date(Date.UTC(2026, 0, 1) + i * 86400).toISOString(),
}));
const pending = new Map(week.map(e => [e.clientEventId, e]));
const committed = new Set();
let interrupted = false;
const replay = async () => syncQueue({
  getQueued: async () => [...pending.values()].reverse(), isOnline: () => true,
  remove: async ids => ids.forEach(id => pending.delete(id)), reject: async () => assert.fail(),
  bulkSync: async events => {
    const results = events.map(e => {
      const status = committed.has(e.clientEventId) ? 'skipped' : 'merged';
      committed.add(e.clientEventId);
      return { clientEventId: e.clientEventId, status };
    });
    if (!interrupted) { interrupted = true; return { results: [] }; }
    return { results };
  },
});
await replay();
assert.equal(pending.size, 10);
await replay();
assert.equal(pending.size, 0);
assert.equal(committed.size, 7000);
console.log('Seven-day replay simulation passed');
