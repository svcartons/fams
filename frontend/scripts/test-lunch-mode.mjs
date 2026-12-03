/**
 * Regression: the kiosk's Lunch selection. Needs Node 22.18+ (runs TypeScript).
 * Run: node frontend/scripts/test-lunch-mode.mjs
 */
import assert from 'node:assert/strict';
import { createLunchMode, LUNCH_SELECT_MS } from '../src/modules/kiosk/lunchMode.ts';

assert.equal(LUNCH_SELECT_MS, 20_000);
const m = createLunchMode();
assert.equal(m.take(0), 'auto');
m.select(0);
assert.equal(m.selected(19_999), true);
assert.equal(m.take(19_999), 'lunch-break');
assert.equal(m.take(20_000), 'auto', 'used once');
m.select(0);
assert.equal(m.selected(20_000), false);
assert.equal(m.take(20_000), 'auto', 'expired');
m.select(0);
m.cancel();
assert.equal(m.take(1), 'auto');

console.log('lunch mode checks passed');
