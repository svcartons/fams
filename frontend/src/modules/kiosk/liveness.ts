/**
 * The live check: blink an exact number of times, then turn the head twice, within a time limit.
 * Pure: it is fed the face points and eye openness frame by frame, so it is unit-tested without
 * a camera.
 */
export type Turn = 'left' | 'right';
export type Challenge = { blinks: number; turns: [Turn, Turn] };
export type Pt = { x: number; y: number };
/** `eyes`: how open they are, 1 = wide open, 0 = shut. */
export type Frame = { t: number; faces: number; points?: Pt[]; eyes?: number; box?: { x: number; y: number; width: number; height: number } };
export type FailReason = 'timeout' | 'extra_blink' | 'wrong_turn' | 'face_lost' | 'face_jump' | 'multiple_faces';
export type LivenessState =
  /** `frontal`: straight on with eyes open, so the face can be identified */
  | { status: 'running'; step: 'baseline' | 'blink' | 'turn1' | 'turn2'; blinksSeen: number; frontal: boolean }
  | { status: 'passed' }
  | { status: 'failed'; reason: FailReason };

/** Eye openness, as a share of the open-eye baseline. Not yet tuned on real cameras. */
export const BLINK_CLOSE = 0.6;
export const BLINK_OPEN = 0.8;
export const BASELINE_MS = 500;
/** Wait after the last asked blink, to catch extra ones. */
export const SETTLE_MS = 1500;
/** Change in head turn from the starting pose that counts as a turn. */
export const TURN_MIN = 0.18;
/** How close to the starting pose the head must come back between turns. */
export const CENTRE_MAX = 0.08;
export const FACE_LOST_MS = 1000;
/** Allowed movement of the face box between frames, as a share of its width. */
export const JUMP_RATIO = 0.5;
/** Allowed change of the face box width between frames from the same detector. */
export const RESIZE_RATIO = 1.5;
export const TIMEOUT_MS = 15000;

export function makeChallenge(rand: () => number = Math.random): Challenge {
  const turn = (): Turn => (rand() < 0.5 ? 'left' : 'right');
  return { blinks: 1 + Math.floor(rand() * 5), turns: [turn(), turn()] };
}

const dist = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y);

/** Eye openness from MediaPipe's blink scores (0 = open, 1 = shut), averaged over both eyes. */
export function eyeOpenness(scores: { categoryName: string; score: number }[] | undefined): number | undefined {
  const blink = (side: string) => scores?.find((c) => c.categoryName === `eyeBlink${side}`)?.score;
  const left = blink('Left');
  const right = blink('Right');
  return left === undefined || right === undefined ? undefined : 1 - (left + right) / 2;
}

const eyeCentre = (points: Pt[], s: number): Pt => ({
  x: (points[s].x + points[s + 3].x) / 2,
  y: (points[s].y + points[s + 3].y) / 2,
});

/**
 * Nose offset from between the eyes, relative to the eye distance. Positive = turned to the
 * worker's own right. `mirrored` says the frame the points came from is flipped; raw camera
 * frames are not (a CSS mirror on the preview does not change them).
 */
export function yawOffset(points: Pt[], mirrored: boolean): number {
  const a = eyeCentre(points, 36);
  const b = eyeCentre(points, 42);
  const offset = ((a.x + b.x) / 2 - points[30].x) / dist(a, b);
  return mirrored ? -offset : offset;
}

type Box = NonNullable<Frame['box']>;

/** The face moved too far between two looks to be sure it is the same person. */
export function faceJumped(from: Box, to: Box): boolean {
  const moved = Math.hypot(to.x + to.width / 2 - (from.x + from.width / 2), to.y + to.height / 2 - (from.y + from.height / 2));
  return moved > JUMP_RATIO * from.width;
}

/** The face box changed size too suddenly. Only compare boxes from the same detector. */
export function faceResized(from: Box, to: Box): boolean {
  const ratio = to.width / from.width;
  return ratio > RESIZE_RATIO || ratio < 1 / RESIZE_RATIO;
}

/** `extraBlinks`: natural blinks forgiven beyond the number asked. Each one restarts the wait, so nonstop blinking still fails. */
export type LivenessRules = { timeoutMs?: number; extraBlinks?: number };

export function createLivenessTracker(c: Challenge, opts: LivenessRules & { mirrored?: boolean } = {}) {
  const timeoutMs = opts.timeoutMs ?? TIMEOUT_MS;
  const mostBlinks = c.blinks + (opts.extraBlinks ?? 0);
  let startT: number | null = null;
  let lastFaceT = 0;
  let lastBox: Frame['box'];
  const base = { n: 0, eyes: 0, yaw: 0 };
  let step: 'baseline' | 'blink' | 'turn1' | 'turn2' = 'baseline';
  let blinks = 0;
  let closed = false;
  let lastBlinkT = 0;
  let centred = true;
  let done: LivenessState | null = null;
  let missed = 0;
  let frontal = false;

  const fail = (reason: FailReason): LivenessState => (done = { status: 'failed', reason });
  const running = (): LivenessState => ({ status: 'running', step, blinksSeen: blinks, frontal });

  function update(f: Frame): LivenessState {
    if (done) return done;
    if (startT === null) startT = lastFaceT = f.t;
    if (f.t - startT > timeoutMs) return fail('timeout');
    if (f.faces > 1) return fail('multiple_faces');
    frontal = false;
    if (f.faces === 0 || !f.points || !f.box || f.eyes === undefined) {
      // Needs two misses in a row: on a slow tablet one frame can take over a second
      missed += 1;
      return missed >= 2 && f.t - lastFaceT > FACE_LOST_MS ? fail('face_lost') : running();
    }
    missed = 0;

    if (lastBox && (faceJumped(lastBox, f.box) || faceResized(lastBox, f.box))) return fail('face_jump');
    lastBox = f.box;
    lastFaceT = f.t;

    const eyes = f.eyes;
    const yaw = yawOffset(f.points, opts.mirrored ?? false);

    const straight = () => eyes > BLINK_OPEN * base.eyes && Math.abs(yaw - base.yaw) <= CENTRE_MAX;

    if (step === 'baseline') {
      base.n += 1;
      base.eyes += (eyes - base.eyes) / base.n;
      base.yaw += (yaw - base.yaw) / base.n;
      if (f.t - startT >= BASELINE_MS) {
        step = 'blink';
        frontal = straight();
      }
      return running();
    }

    if (step === 'blink') {
      if (!closed && eyes < BLINK_CLOSE * base.eyes) {
        if (blinks >= mostBlinks) return fail('extra_blink');
        closed = true;
      } else if (closed && eyes > BLINK_OPEN * base.eyes) {
        closed = false;
        blinks += 1;
        lastBlinkT = f.t;
      }
      if (!closed && blinks >= c.blinks && f.t - lastBlinkT >= SETTLE_MS) step = 'turn1';
      frontal = !closed && straight();
      return running();
    }

    const delta = yaw - base.yaw;
    if (!centred) {
      centred = Math.abs(delta) <= CENTRE_MAX;
      frontal = centred && straight();
      return running();
    }
    if (Math.abs(delta) < TURN_MIN) {
      frontal = straight();
      return running();
    }
    const turned: Turn = delta > 0 ? 'right' : 'left';
    if (turned !== c.turns[step === 'turn1' ? 0 : 1]) return fail('wrong_turn');
    if (step === 'turn2') return (done = { status: 'passed' });
    step = 'turn2';
    centred = false;
    frontal = false;
    return running();
  }

  return { update };
}
