/**
 * Regression: kiosk threshold and scan timing. Needs Node 22.18+ (runs TypeScript).
 * Run: node frontend/scripts/test-kiosk-rules.mjs
 */
import assert from 'node:assert/strict';
import { clampThreshold, confirmWindowMs, nextScanDelayMs } from '../src/app/utils/kioskRules.ts';

assert.equal(clampThreshold('0.99'), 0.6);
assert.equal(clampThreshold('0.1'), 0.3);
assert.equal(clampThreshold('0.48'), 0.48);
assert.equal(clampThreshold(undefined), 0.55);
assert.equal(clampThreshold('junk'), 0.55);
for (const interval of [800, 1600, 5000]) assert.ok(confirmWindowMs(interval) > interval);
assert.equal(nextScanDelayMs(800, false), 800);
assert.equal(nextScanDelayMs(800, true), 2000);
assert.equal(nextScanDelayMs(5000, true), 5000);

console.log('kiosk rule checks passed');
