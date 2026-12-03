/**
 * Regression: kiosk runtime settings parsing. Needs Node 22.18+ (runs TypeScript).
 * Run: node frontend/scripts/test-kiosk-settings.mjs
 */
import assert from 'node:assert/strict';
import { parseRuntimeSettings, defaultRuntime } from '../src/modules/kiosk/settings.ts';

assert.deepEqual(parseRuntimeSettings({}), defaultRuntime);
assert.equal(defaultRuntime.screenOffMs, 300_000);
assert.equal(parseRuntimeSettings({ ai_scan_interval: 'junk' }).scanIntervalMs, 800);
assert.equal(parseRuntimeSettings({ ai_model: 'tiny_face' }).useTinyDetector, true);
assert.equal(parseRuntimeSettings({ ai_auto_retry: '-2' }).autoRetry, 0);
assert.equal(parseRuntimeSettings({ ai_multiface_alert: 'false' }).multifaceAlert, false);
assert.equal(parseRuntimeSettings({ kiosk_offline_mode: 'true' }).offlineMode, true);
assert.equal(parseRuntimeSettings({ ai_threshold: '0.9' }).threshold, 0.6);

console.log('kiosk settings checks passed');
