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
g.passed();
assert.deepEqual(g.begin('A', 9400), { attempt: 1 });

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
const one = (o) => ({ faces: 1, points: points(o), box });
const repeat = (n, f) => Array.from({ length: n }, () => f);
const passing = [...repeat(7, one()), one({ ear: 0.1 }), ...repeat(11, one()), ...repeat(3, one({ yaw: -0.3 })), ...repeat(3, one()), one({ yaw: 0.3 })];

function deps({ frames = passing, checks, cancelAfter = Infinity }) {
  let t = 0, f = 0, v = 0;
  const states = [];
  return {
    states,
    d: {
      now: () => t,
      wait: async (ms) => { t += ms; },
      detectFrame: async () => frames[Math.min(f++, frames.length - 1)],
      verify: async () => checks[Math.min(v++, checks.length - 1)],
      cancelled: () => f >= cancelAfter,
      onState: (s) => states.push(s),
    },
  };
}
const c = { blinks: 1, turns: ['left', 'right'] };
const me = { faces: 1, box, label: 'A', distance: 0.4 };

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
r = deps({ checks: [me], cancelAfter: 3 });
assert.deepEqual(await runChallenge(c, 'A', r.d), { kind: 'cancelled' });

console.log('challenge checks passed');
