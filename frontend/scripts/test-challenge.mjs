/**
 * Regression: retry limits for the live check, and one challenge run from first frame to the
 * final same-person check. Needs Node 22.18+ (runs TypeScript).
 */
import assert from 'node:assert/strict';
import { createChallengeGate } from '../src/modules/kiosk/challengeGate.ts';
import { runChallenge } from '../src/modules/kiosk/runChallenge.ts';

// Three failures in a row refuse the punch, then the worker waits 30 s
let g = createChallengeGate();
assert.deepEqual(g.begin('A', 0), { attempt: 1 });
assert.equal(g.failed(1000), 'retry');
g.touch(2500);
assert.deepEqual(g.begin('A', 3000), { attempt: 2 });
assert.equal(g.failed(4000), 'retry');
assert.deepEqual(g.begin('A', 5000), { attempt: 3 });
assert.equal(g.failed(6000), 'refused');
assert.deepEqual(g.begin('A', 35999), { wait: true });
assert.deepEqual(g.begin('A', 36000), { attempt: 1 });
assert.deepEqual(g.begin('B', 6100), { attempt: 1 }, 'another worker is not made to wait');

// The count restarts after the face is gone for more than 3 s, or another worker matches
g = createChallengeGate();
g.begin('A', 0);
g.failed(1000);
g.faceSeen(4000);
assert.deepEqual(g.begin('A', 4100), { attempt: 2 });
g.failed(5000);
g.faceSeen(8001);
assert.deepEqual(g.begin('A', 8100), { attempt: 1 });
g.failed(9000);
g.begin('B', 9100);
assert.deepEqual(g.begin('A', 9200), { attempt: 1 });
g.failed(9300);
g.passed(9350);
assert.deepEqual(g.begin('A', 9400), { attempt: 1 });

// A pass soon after a failure is reported as a retry, even if the count restarted
g = createChallengeGate();
g.begin('A', 0);
assert.equal(g.passed(100), 1);
g.begin('A', 1000);
g.failed(2000);
g.begin('A', 20_000);
assert.equal(g.passed(21_000), 2, 'stepping away does not clear the history');
g.begin('B', 22_000);
assert.equal(g.passed(23_000), 1);
g.begin('A', 700_000);
assert.equal(g.passed(700_100), 1, 'forgotten after ten minutes');
g.begin('A', 800_000);
g.failed(800_100);
g.failed(800_200);
g.begin('A', 800_300);
assert.equal(g.passed(800_400), 3);

// A challenge run
function points({ ear = 0.3, yaw = 0 } = {}) {
  const p = Array.from({ length: 68 }, () => ({ x: 320, y: 100 }));
  const h = ear * 20;
  for (const [s, cx] of [[36, 290], [42, 350]]) {
    p[s] = { x: cx - 10, y: 100 };
    p[s + 1] = { x: cx - 3, y: 100 - h / 2 };
    p[s + 2] = { x: cx + 3, y: 100 - h / 2 };
    p[s + 3] = { x: cx + 10, y: 100 };
    p[s + 4] = { x: cx + 3, y: 100 + h / 2 };
    p[s + 5] = { x: cx - 3, y: 100 + h / 2 };
  }
  p[30] = { x: 320 - yaw * 60, y: 130 };
  return p;
}
const box = { x: 260, y: 60, width: 120, height: 120 };
const one = (o) => ({ faces: 1, points: points(o), eyes: o?.ear ?? 0.3, box });
const repeat = (n, f) => Array.from({ length: n }, () => f);
const passing = [...repeat(7, one()), one({ ear: 0.1 }), ...repeat(20, one()), ...repeat(3, one({ yaw: -0.3 })), ...repeat(3, one()), one({ yaw: 0.3 })];

const me = { faces: 1, box, label: 'A', distance: 0.4 };
const unknown = { faces: 1, box, label: 'unknown', distance: 0.7 };
function deps({ frames = passing, checks, during = [me], cancelAfter = Infinity, slow = 0 }) {
  let t = 0, f = 0, v = 0, q = 0;
  const states = [];
  const calls = { quick: 0 };
  return {
    states,
    calls,
    d: {
      now: () => t,
      wait: async (ms) => { t += ms; },
      detectFrame: async () => frames[Math.min(f++, frames.length - 1)],
      verify: async (quick) => {
        if (quick) { calls.quick++; return during[Math.min(q++, during.length - 1)]; }
        t += slow;
        return checks[Math.min(v++, checks.length - 1)];
      },
      cancelled: () => f >= cancelAfter,
      onState: (s) => states.push(s),
    },
  };
}
const c = { blinks: 1, turns: ['left', 'right'] };

let r = deps({ checks: [{ faces: 1, box, label: 'unknown', distance: 0.7 }, me] });
assert.deepEqual(await runChallenge(c, 'A', r.d), { kind: 'passed', distance: 0.4 });
assert.equal(r.states.at(-1).status, 'passed');

r = deps({ checks: [{ ...me, label: 'B' }] });
assert.deepEqual(await runChallenge(c, 'A', r.d), { kind: 'failed', reason: 'face_jump' }, 'someone else did the check');
r = deps({ checks: [{ faces: 1, box, label: 'unknown', distance: 0.8 }] });
assert.deepEqual(await runChallenge(c, 'A', r.d), { kind: 'failed', reason: 'not_recognised' });
r = deps({ checks: [{ faces: 2 }] });
assert.deepEqual(await runChallenge(c, 'A', r.d), { kind: 'failed', reason: 'multiple_faces' });
r = deps({ checks: [{ ...me, box: { ...box, x: 400 } }] });
assert.deepEqual(await runChallenge(c, 'A', r.d), { kind: 'failed', reason: 'face_jump' }, 'a photo held up after the turns');
r = deps({ checks: [{ faces: 0 }] });
assert.deepEqual(await runChallenge(c, 'A', r.d), { kind: 'failed', reason: 'face_lost' });
r = deps({ frames: [one()], checks: [me] });
assert.deepEqual(await runChallenge(c, 'A', r.d), { kind: 'failed', reason: 'timeout' });
// Identity is checked during the challenge, not only at the end
r = deps({ checks: [me] });
await runChallenge(c, 'A', r.d);
assert.ok(r.calls.quick >= 3, `after the baseline, the blink and the return to centre (${r.calls.quick})`);
r = deps({ checks: [me], during: [me, unknown] });
assert.deepEqual(await runChallenge(c, 'A', r.d), { kind: 'failed', reason: 'not_recognised' }, 'a photo shown only at the start and end');
r = deps({ checks: [me], during: [me, { ...me, label: 'B' }] });
assert.deepEqual(await runChallenge(c, 'A', r.d), { kind: 'failed', reason: 'face_jump' });
r = deps({ checks: [me], during: [me, unknown, me] });
assert.equal((await runChallenge(c, 'A', r.d)).kind, 'passed', 'one unclear look is forgiven');
r = deps({ checks: [me], during: [{ faces: 0 }] });
assert.deepEqual(await runChallenge(c, 'A', r.d), { kind: 'failed', reason: 'not_recognised' }, 'never identified during the check');
r = deps({ checks: [me], during: [me, { ...me, box: { ...box, x: 230, width: 200 } }] });
assert.deepEqual(await runChallenge(c, 'A', r.d), { kind: 'failed', reason: 'face_jump' });

// The phone app forgives one natural blink; the web kiosk does not, and nonstop blinking never passes
const twoBlinks = [...repeat(7, one()), one({ ear: 0.1 }), ...repeat(4, one()), one({ ear: 0.1 }), ...passing.slice(8)];
r = deps({ frames: twoBlinks, checks: [me] });
assert.deepEqual(await runChallenge(c, 'A', r.d), { kind: 'failed', reason: 'extra_blink' });
r = deps({ frames: twoBlinks, checks: [me] });
assert.equal((await runChallenge(c, 'A', r.d, { extraBlinks: 1 })).kind, 'passed');
for (const blinks of [1, 2]) {
  const nonstop = Array.from({ length: 200 }, (_, i) => one({ ear: i > 6 && i % 12 === 0 ? 0.1 : 0.3 }));
  r = deps({ frames: nonstop, checks: [me] });
  assert.deepEqual(await runChallenge({ ...c, blinks }, 'A', r.d, { extraBlinks: 1 }), { kind: 'failed', reason: 'extra_blink' });
}

// A slow tablet still gets several looks after the turns
r = deps({ checks: [{ faces: 0 }, unknown, me], slow: 2000 });
assert.deepEqual(await runChallenge(c, 'A', r.d), { kind: 'passed', distance: 0.4 });

r = deps({ checks: [me], cancelAfter: 3 });
assert.deepEqual(await runChallenge(c, 'A', r.d), { kind: 'cancelled' });

// Time already spent looking is not waited again, so slow devices do not miss blinks
r = deps({ checks: [me], cancelAfter: 3 });
const waits = [];
const plain = r.d.detectFrame;
const wait = r.d.wait;
r.d.detectFrame = async () => { await wait(150); return plain(); };
r.d.wait = async (ms) => { waits.push(ms); await wait(ms); };
await runChallenge(c, 'A', r.d);
assert.ok(waits.length > 0 && waits.every((ms) => ms === 20), `waits ${waits}`);

console.log('challenge checks passed');
