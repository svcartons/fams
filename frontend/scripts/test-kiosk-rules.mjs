/**
 * Regression: kiosk threshold, scan timing, double-tap and screen-off rules. Needs Node 22.18+ (runs TypeScript).
 * Run: node frontend/scripts/test-kiosk-rules.mjs
 */
import assert from 'node:assert/strict';
import { clampThreshold, confirmWindowMs, isDoubleTap, screenOffDelayMs, nextConfirm, isAuthFailure, isRefusal, AWAKE_STATES, CAMERA_STATES } from '../src/modules/kiosk/rules.ts';

assert.equal(clampThreshold('0.99'), 0.6);
assert.equal(clampThreshold('0.1'), 0.3);
assert.equal(clampThreshold('0.48'), 0.48);
assert.equal(clampThreshold(undefined), 0.55);
assert.equal(clampThreshold('junk'), 0.55);
for (const interval of [800, 1600, 5000]) assert.ok(confirmWindowMs(interval) > interval);
const tap = (t, x = 100, y = 100) => ({ t, x, y });
assert.equal(isDoubleTap(null, tap(0)), false);
assert.equal(isDoubleTap(tap(0), tap(300)), true);
assert.equal(isDoubleTap(tap(0), tap(400)), true);
assert.equal(isDoubleTap(tap(0), tap(401)), false, 'too slow');
assert.equal(isDoubleTap(tap(0), tap(200, 200, 100)), false, 'too far apart');
assert.equal(isDoubleTap(tap(500), tap(400)), false, 'out of order');
assert.equal(screenOffDelayMs('5'), 300_000);
assert.equal(screenOffDelayMs('0'), 0);
assert.equal(screenOffDelayMs(undefined), 300_000);
assert.equal(screenOffDelayMs('junk'), 300_000);
assert.equal(screenOffDelayMs('-3'), 0);

// Two matching scans of the same worker within scanInterval + 3000 ms confirm a punch
let r = nextConfirm(null, 'A', 0, 800);
assert.deepEqual(r, { pending: { employeeCode: 'A', count: 1, at: 0 }, confirmed: false });
r = nextConfirm(r.pending, 'A', 1000, 800);
assert.equal(r.pending.count, 2);
assert.equal(r.confirmed, true);
assert.equal(nextConfirm({ employeeCode: 'A', count: 1, at: 0 }, 'A', 3801, 800).pending.count, 1, 'outside the window');
assert.equal(nextConfirm({ employeeCode: 'A', count: 1, at: 0 }, 'A', 3799, 800).confirmed, true, 'inside the window');
assert.equal(nextConfirm({ employeeCode: 'A', count: 1, at: 0 }, 'B', 100, 800).pending.count, 1, 'different worker restarts');
assert.equal(isAuthFailure({ status: 401 }), true);
assert.equal(isAuthFailure({ status: 403 }), true);
assert.equal(isAuthFailure({ status: 500 }), false);
assert.equal(isAuthFailure(null), false);
assert.ok(AWAKE_STATES.includes('challenge') && CAMERA_STATES.includes('challenge'), 'a live check keeps screen and camera on');
assert.ok(CAMERA_STATES.every((s) => AWAKE_STATES.includes(s)), 'camera states are awake states');

// A refusal is the server's final answer; anything else may work later
assert.deepEqual([400, 404, 409, 422].map((status) => isRefusal({ status })), [true, true, true, true]);
assert.deepEqual([401, 403, 408, 429, 500, undefined].map((status) => isRefusal({ status })), [false, false, false, false, false, false]);

console.log('kiosk rule checks passed');
