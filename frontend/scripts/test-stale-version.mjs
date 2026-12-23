// A tab left open across an update reloads once into the new version, never in a loop.
import assert from 'node:assert/strict';
import { isReloading, isStaleVersionError, reloadForNewVersion } from '../src/app/utils/staleVersion.ts';

assert.equal(isStaleVersionError(new TypeError('Failed to fetch dynamically imported module: https://x/assets/WorkerDirectory-CS4myan2.js')), true);
assert.equal(isStaleVersionError(new TypeError('Importing a module script failed.')), true); // Safari
assert.equal(isStaleVersionError(new Error('error loading dynamically imported module')), true); // Firefox
assert.equal(isStaleVersionError(new Error('Unable to preload CSS for /assets/a.css')), true);
assert.equal(isStaleVersionError(new Error('Cannot read properties of undefined')), false);
assert.equal(isStaleVersionError(undefined), false);

const memory = () => {
  const m = new Map();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)) };
};
const store = memory();
let reloads = 0;
const reload = () => (reloads += 1);
const t = 1_000_000;
assert.equal(isReloading(), false);
assert.equal(reloadForNewVersion(store, reload, t), true);
assert.equal(isReloading(), true); // so the same failure is not also reported as a crash
assert.equal(reloads, 1);
// Fails again straight after the reload: a real problem, so no second reload
assert.equal(reloadForNewVersion(store, reload, t + 5_000), false);
assert.equal(reloads, 1);
// A later update, more than a minute on, reloads again
assert.equal(reloadForNewVersion(store, reload, t + 61_000), true);
assert.equal(reloads, 2);
// Storage blocked: leave the page alone
const blocked = { getItem: () => { throw new Error('blocked'); }, setItem: () => {} };
assert.equal(reloadForNewVersion(blocked, reload, t), false);
assert.equal(reloads, 2);

console.log('stale version: ok');
