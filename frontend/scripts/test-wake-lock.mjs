/**
 * Regression: the screen wake-lock helper never throws and never double-requests.
 * Needs Node 22.18+ (runs TypeScript). Run: node frontend/scripts/test-wake-lock.mjs
 */
import assert from 'node:assert/strict';
import { createWakeLock } from '../src/modules/kiosk/wakeLock.ts';

function fakeNav() {
  const state = { requests: 0, releases: 0, onRelease: null };
  const nav = {
    wakeLock: {
      async request(type) {
        assert.equal(type, 'screen');
        state.requests++;
        return {
          async release() { state.releases++; },
          addEventListener(name, fn) { if (name === 'release') state.onRelease = fn; },
        };
      },
    },
  };
  return { nav, state };
}

let { nav, state } = fakeNav();
let lock = createWakeLock(nav);
await lock.hold();
await lock.hold();
assert.equal(state.requests, 1, 'second hold reuses the lock');
await lock.release();
assert.equal(state.releases, 1);
await lock.release();
assert.equal(state.releases, 1, 'release without a lock does nothing');
await lock.hold();
assert.equal(state.requests, 2, 'hold after release asks again');

// Browser drops the lock (tab hidden): the next hold asks again
state.onRelease();
await lock.hold();
assert.equal(state.requests, 3);

// No API, or a refused request, never throws
lock = createWakeLock({});
await lock.hold();
await lock.release();
lock = createWakeLock({ wakeLock: { request: () => Promise.reject(new Error('NotAllowedError')) } });
await lock.hold();
await lock.release();

console.log('wake lock checks passed');
