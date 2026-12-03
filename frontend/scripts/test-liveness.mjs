import assert from 'node:assert/strict';
import { makeChallenge, eyeOpenness, yawOffset, createLivenessTracker } from '../src/modules/kiosk/liveness.ts';

/** 68 points with a given eye openness and head turn (yaw > 0 = the worker's right, raw camera image). */
function points({ ear = 0.3, yaw = 0, x = 320 } = {}) {
  const p = Array.from({ length: 68 }, () => ({ x, y: 100 }));
  const h = ear * 20;
  for (const [start, cx] of [[36, x - 30], [42, x + 30]]) {
    p[start] = { x: cx - 10, y: 100 };
    p[start + 1] = { x: cx - 3, y: 100 - h / 2 };
    p[start + 2] = { x: cx + 3, y: 100 - h / 2 };
    p[start + 3] = { x: cx + 10, y: 100 };
    p[start + 4] = { x: cx + 3, y: 100 + h / 2 };
    p[start + 5] = { x: cx - 3, y: 100 + h / 2 };
  }
  p[30] = { x: x - yaw * 60, y: 130 };
  return p;
}
// `ear` is how open the eyes are: 1 = wide open, 0 = shut
const face = (t, o = {}) => ({ t, faces: 1, points: points(o), eyes: o.ear ?? 0.3, box: { x: (o.x ?? 320) - 60, y: 60, width: 120, height: 120 } });
const empty = (t) => ({ t, faces: 0 });

/** Feeds frames every 100 ms and remembers the last state. */
function driver(challenge, opts) {
  const tracker = createLivenessTracker(challenge, opts);
  let t = 0;
  let state;
  const run = (ms, o = {}) => {
    for (const end = t + ms; t < end; t += 100) state = tracker.update(face(t, o));
    return state;
  };
  const blink = () => {
    run(100, { ear: 0.1 });
    return run(200);
  };
  return { tracker, run, blink, get t() { return t; }, set t(v) { t = v; }, get state() { return state; } };
}
const challenge = (blinks, turns = ['left', 'right']) => ({ blinks, turns });

// makeChallenge
assert.equal(makeChallenge(() => 0).blinks, 1);
assert.equal(makeChallenge(() => 0.999).blinks, 5);
assert.deepEqual(makeChallenge(() => 0).turns, ['left', 'left']);
assert.deepEqual(makeChallenge(() => 0.999).turns, ['right', 'right']);
for (let i = 0; i < 50; i++) {
  const c = makeChallenge();
  assert.ok(c.blinks >= 1 && c.blinks <= 5 && c.turns.every((d) => d === 'left' || d === 'right'));
}

// measures
const scores = (left, right) => [
  { categoryName: 'jawOpen', score: 0.9 },
  { categoryName: 'eyeBlinkLeft', score: left },
  { categoryName: 'eyeBlinkRight', score: right },
];
assert.ok(Math.abs(eyeOpenness(scores(0.1, 0.1)) - 0.9) < 1e-9);
assert.ok(Math.abs(eyeOpenness(scores(0.8, 0.6)) - 0.3) < 1e-9);
assert.equal(eyeOpenness([]), undefined);
assert.equal(eyeOpenness(undefined), undefined);
assert.ok(Math.abs(yawOffset(points({ yaw: 0.25 }), false) - 0.25) < 0.01);
assert.ok(Math.abs(yawOffset(points({ yaw: 0.25 }), true) + 0.25) < 0.01);

// passes: baseline, 2 blinks, settle, left, centre, right
{
  const d = driver(challenge(2));
  d.run(600);
  d.blink();
  assert.equal(d.state.status, 'running');
  assert.equal(d.state.blinksSeen, 1);
  d.blink();
  d.run(1600);
  assert.equal(d.state.step, 'turn1');
  d.run(300, { yaw: -0.3 });
  assert.equal(d.state.step, 'turn2');
  d.run(300);
  d.run(300, { yaw: 0.3 });
  assert.equal(d.state.status, 'passed');
  assert.equal(d.run(2000, { yaw: -0.3 }).status, 'passed', 'a finished attempt stays finished');
}

// two turns the same way need a return to centre in between
{
  const d = driver(challenge(1, ['left', 'left']));
  d.run(600);
  d.blink();
  d.run(1600);
  assert.equal(d.run(1000, { yaw: -0.3 }).step, 'turn2', 'holding the turn does not count twice');
  d.run(300);
  assert.equal(d.run(300, { yaw: -0.3 }).status, 'passed');
}

// extra blink fails
{
  const d = driver(challenge(2));
  d.run(600);
  d.blink();
  d.blink();
  d.blink();
  assert.deepEqual(d.state, { status: 'failed', reason: 'extra_blink' });
}

// wrong turn fails, for the first and the second turn
{
  const d = driver(challenge(1));
  d.run(600);
  d.blink();
  d.run(1600);
  assert.deepEqual(d.run(200, { yaw: 0.3 }), { status: 'failed', reason: 'wrong_turn' });
  const e = driver(challenge(1));
  e.run(600);
  e.blink();
  e.run(1600);
  e.run(300, { yaw: -0.3 });
  e.run(300);
  assert.deepEqual(e.run(200, { yaw: -0.3 }), { status: 'failed', reason: 'wrong_turn' });
}

// timeout
{
  const t = createLivenessTracker(challenge(1));
  for (let ms = 0; ms < 15000; ms += 500) t.update(face(ms));
  assert.equal(t.update(face(15000)).status, 'running');
  assert.deepEqual(t.update(face(15001)), { status: 'failed', reason: 'timeout' });
}

// face lost: 900 ms is forgiven, more than 1 s is not
{
  const t = createLivenessTracker(challenge(1));
  t.update(face(0));
  assert.equal(t.update(empty(900)).status, 'running');
  assert.equal(t.update(face(950)).status, 'running');
  t.update(empty(1500));
  assert.deepEqual(t.update(empty(1951)), { status: 'failed', reason: 'face_lost' });
  const u = createLivenessTracker(challenge(1));
  u.update(face(0));
  assert.equal(u.update(face(1700)).status, 'running', 'a slow frame with the face still there is not a lost face');
  assert.equal(u.update(empty(2900)).status, 'running', 'one missed frame after a slow one is forgiven');
  assert.deepEqual(u.update(empty(3000)), { status: 'failed', reason: 'face_lost' });
}

// face jump fails
{
  const t = createLivenessTracker(challenge(1));
  t.update(face(0));
  assert.equal(t.update(face(100, { x: 370 })).status, 'running');
  assert.deepEqual(t.update(face(200, { x: 440 })), { status: 'failed', reason: 'face_jump' });
}

// a face that keeps blinking, as a looping clip would, never gets past the blink step
for (const n of [1, 2, 5]) {
  const d = driver(challenge(n));
  d.run(600);
  for (let i = 0; i < 8 && d.state?.status !== 'failed'; i++) {
    d.blink();
    d.run(900);
  }
  assert.deepEqual(d.state, { status: 'failed', reason: 'extra_blink' }, `blinking every 1.2 s with ${n} asked`);
}

// a face that suddenly changes size is not the same face
for (const width of [60, 200]) {
  const t = createLivenessTracker(challenge(1));
  t.update(face(0));
  const other = { ...face(100), box: { x: 320 - width / 2, y: 120 - width / 2, width, height: width } };
  assert.deepEqual(t.update(other), { status: 'failed', reason: 'face_jump' });
}

// the tracker says when the face is straight on and can be identified
{
  const d = driver(challenge(1));
  assert.equal(d.run(200).frontal, false, 'not before the baseline');
  assert.equal(d.run(500).frontal, true);
  assert.equal(d.run(100, { ear: 0.1 }).frontal, false, 'eyes closed');
  d.run(1700);
  assert.equal(d.run(100, { yaw: -0.3 }).frontal, false, 'head turned');
  assert.equal(d.run(100).frontal, true);
}

// a look without an eye reading counts as a missed face, never as open or shut eyes
{
  const t = createLivenessTracker(challenge(1));
  const noEyes = (ms) => ({ ...face(ms), eyes: undefined });
  t.update(face(0));
  t.update(face(600));
  assert.equal(t.update(noEyes(700)).blinksSeen, 0);
  assert.deepEqual(t.update(noEyes(1700)), { status: 'failed', reason: 'face_lost' });
}

// multiple faces
{
  const t = createLivenessTracker(challenge(1));
  assert.deepEqual(t.update({ ...face(0), faces: 2 }), { status: 'failed', reason: 'multiple_faces' });
}

console.log('liveness checks passed');
