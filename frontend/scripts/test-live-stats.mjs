import assert from 'node:assert/strict';
import { createLiveStats } from '../src/modules/kiosk/liveStats.ts';

const running = (step, blinksSeen = 0) => ({ status: 'running', step, blinksSeen, frontal: false });

const stats = createLiveStats();
assert.deepEqual(stats.lines(), []);

stats.frame(0, 100, 0.3, running('baseline'));
stats.frame(200, 100, 0.3, running('baseline'));
stats.frame(500, 100, 0.3, running('blink')); // the look that ends the baseline
stats.frame(700, 100, 0.24, running('blink'));
stats.frame(1600, 100, 0.15, running('blink'));
stats.frame(1800, 300, undefined, running('blink'));
stats.frame(2000, 100, 0.3, running('blink', 1));
// Turning the head squashes the eyes; that must not count as the lowest blink value
stats.frame(2200, 100, 0.03, running('turn1', 1));
stats.check(400);
stats.check(600);

let text = stats.lines().join('\n');
assert.match(text, /step turn1 · blinks counted 1/);
assert.match(text, /open-eye value 0\.30/);
assert.match(text, /lowest while blinking 50% \(needs below 60%, then above 80%\)/);
assert.match(text, /recent: 100 80 50 -- 100/);
assert.match(text, /looks 8 · one every 314 ms, worst 900 ms · detection 125 ms/);
assert.match(text, /looks without a face: 1/);
assert.match(text, /identity checks 2 · 500 ms each/);

stats.end('failed timeout');
text = stats.lines().join('\n');
assert.match(text, /result: failed timeout/);
assert.match(text, /step turn1/, 'a failed result keeps the step it happened in');

console.log('live stats checks passed');
