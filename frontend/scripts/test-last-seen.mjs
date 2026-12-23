// A reload may show the last figures, but never another person's or another day's.
import assert from 'node:assert/strict';
import { forgetAll, recall, remember } from '../src/app/utils/lastSeen.ts';

const m = new Map([['other', 'kept']]);
const store = { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), removeItem: (k) => m.delete(k), key: (i) => [...m.keys()][i] ?? null, get length() { return m.size; } };
const at = (s) => new Date(`2026-12-22T${s}:00+05:30`).getTime();

remember('today', 'priya', { present: 34 }, store, at('09:00'));
assert.deepEqual(recall('today', 'priya', store, at('09:05')).value, { present: 34 });
assert.equal(recall('today', 'priya', store, at('09:05')).at.getTime(), at('09:00'), 'it says when it is from');
assert.equal(recall('today', 'ravi', store, at('09:05')), null, 'another person');
assert.equal(recall('today', 'priya', store, at('21:30')), null, 'more than 12 hours old');
remember('today', 'priya', 1, store, at('23:58'));
assert.equal(recall('today', 'priya', store, at('23:58') + 5 * 60_000), null, 'yesterday in India');
m.set('fams_last_today', '{broken');
assert.equal(recall('today', 'priya', store), null);
remember('a', 'priya', 1, store); remember('b', 'priya', 1, store);
forgetAll(store);
assert.deepEqual([...m.keys()], ['other']);
const blocked = { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('full'); } };
remember('today', 'priya', 1, blocked);
assert.equal(recall('today', 'priya', blocked), null);

console.log('last seen: ok');
