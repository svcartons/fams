/**
 * One live-check attempt: feed camera frames to the tracker, then confirm the same worker is
 * still the face in front. Camera and face models are passed in, so this is unit-tested.
 */
import {
  createLivenessTracker,
  faceJumped,
  faceResized,
  FACE_LOST_MS,
  type Challenge,
  type FailReason,
  type Frame,
  type LivenessRules,
  type LivenessState,
} from './liveness.ts';

export const FRAME_GAP_MS = 100;
/** Shortest pause between looks, so the screen can redraw on a slow device. */
const MIN_GAP_MS = 20;
/** How often a face that stays straight on is identified again. */
export const IDENTITY_EVERY_MS = 800;
const MIN_IDENTIFIED = 2;
const MAX_UNCLEAR_IN_ROW = 2;
const MAX_UNCLEAR = 3;
/** Time to look back at the camera after the last turn, with a minimum number of looks. */
export const TURN_BACK_MS = 400;
export const VERIFY_MS = 4000;
const MIN_LOOKS = 3;

export type FaceCheck = { faces: number; box?: Frame['box']; label?: string; distance?: number };

export type ChallengeDeps = {
  now(): number;
  wait(ms: number): Promise<void>;
  detectFrame(): Promise<Omit<Frame, 't'>>;
  /** Detects with a descriptor and matches it against the roster. `quick` uses the frame detector. */
  verify(quick: boolean): Promise<FaceCheck>;
  cancelled(): boolean;
  onState(s: LivenessState): void;
};

export type ChallengeResult =
  | { kind: 'passed'; distance: number }
  | { kind: 'failed'; reason: FailReason | 'not_recognised' }
  | { kind: 'cancelled' };

export async function runChallenge(c: Challenge, employeeCode: string, deps: ChallengeDeps, rules: LivenessRules = {}): Promise<ChallengeResult> {
  const tracker = createLivenessTracker(c, { ...rules, mirrored: false }); // raw camera frames
  const fail = (reason: FailReason | 'not_recognised'): ChallengeResult => ({ kind: 'failed', reason });
  const cancelled: ChallengeResult = { kind: 'cancelled' };
  let box: Frame['box'];
  let identified = 0;
  let unclear = 0;
  let unclearInRow = 0;
  let lastMoment = '';
  let lastCheck = 0;

  for (;;) {
    const t = deps.now();
    const frame = await deps.detectFrame();
    if (deps.cancelled()) return cancelled;
    if (frame.faces === 1 && frame.box) box = frame.box;
    const state = tracker.update({ t, ...frame });
    deps.onState(state);
    if (state.status === 'failed') return fail(state.reason);
    if (state.status === 'passed') break;

    // Who is doing the blinking? Checked after each step and blink, and while the face stays straight,
    // so a photo shown only to be recognised cannot be swapped for the helper's own face.
    if (state.frontal) {
      const moment = `${state.step}:${state.blinksSeen}`;
      if (moment !== lastMoment || deps.now() - lastCheck >= IDENTITY_EVERY_MS) {
        const check = await deps.verify(true);
        if (deps.cancelled()) return cancelled;
        lastMoment = moment;
        lastCheck = deps.now();
        if (check.faces === 1 && check.box) {
          if (box && (faceJumped(box, check.box) || faceResized(box, check.box))) return fail('face_jump');
          if (check.label === employeeCode) {
            identified += 1;
            unclearInRow = 0;
          } else if (check.label && check.label !== 'unknown') {
            return fail('face_jump');
          } else {
            unclear += 1;
            unclearInRow += 1;
            if (unclearInRow >= MAX_UNCLEAR_IN_ROW || unclear >= MAX_UNCLEAR) return fail('not_recognised');
          }
        }
      }
    }
    // Only wait out what is left of the gap: detection time already counts
    await deps.wait(Math.max(MIN_GAP_MS, FRAME_GAP_MS - (deps.now() - t)));
    if (deps.cancelled()) return cancelled;
  }

  if (identified < MIN_IDENTIFIED) return fail('not_recognised');

  await deps.wait(TURN_BACK_MS);
  if (deps.cancelled()) return cancelled;
  const start = deps.now();
  let lastFace = start;
  let missed = 0;
  for (let looks = 0; looks < MIN_LOOKS || deps.now() - start < VERIFY_MS; looks++) {
    const check = await deps.verify(false);
    if (deps.cancelled()) return cancelled;
    if (check.faces > 1) return fail('multiple_faces');
    if (check.faces === 1 && check.box) {
      // Another detector may size the box differently, so only its position is compared
      if (box && faceJumped(box, check.box)) return fail('face_jump');
      box = check.box;
      lastFace = deps.now();
      missed = 0;
      if (check.label === employeeCode) return { kind: 'passed', distance: check.distance ?? 0 };
      if (check.label && check.label !== 'unknown') return fail('face_jump');
    } else {
      missed += 1;
      if (missed >= 2 && deps.now() - lastFace > FACE_LOST_MS) return fail('face_lost');
    }
    await deps.wait(FRAME_GAP_MS);
    if (deps.cancelled()) return cancelled;
  }
  return fail('not_recognised');
}
