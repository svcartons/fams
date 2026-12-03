/**
 * Regression: kiosk threshold, scan timing, double-tap and screen-off rules. Needs Node 22.18+ (runs TypeScript).
 * Run: node frontend/scripts/test-kiosk-rules.mjs
 */
import assert from 'node:assert/strict';
import { clampThreshold, confirmWindowMs, isDoubleTap, screenOffDelayMs } from '../src/app/utils/kioskRules.ts';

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

console.log('kiosk rule checks passed');
