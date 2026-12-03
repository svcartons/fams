/**
 * One live-check attempt: feed camera frames to the tracker, then confirm the same worker is
 * still the face in front. Camera and face models are passed in, so this is unit-tested.
 */
import {
  createLivenessTracker,
  faceJumped,
  FACE_LOST_MS,
  type Challenge,
  type FailReason,
  type Frame,
  type LivenessState,
} from './liveness.ts';

export const FRAME_GAP_MS = 100;
/** Time to look back at the camera after the last turn. */
export const VERIFY_MS = 3000;

export type FaceCheck = { faces: number; box?: Frame['box']; label?: string; distance?: number };

export type ChallengeDeps = {
  now(): number;
  wait(ms: number): Promise<void>;
  detectFrame(): Promise<Omit<Frame, 't'>>;
  /** Detects with a descriptor and matches it against the roster. */
  verify(): Promise<FaceCheck>;
  cancelled(): boolean;
  onState(s: LivenessState): void;
};

export type ChallengeResult =
  | { kind: 'passed'; distance: number }
  | { kind: 'failed'; reason: FailReason | 'not_recognised' }
  | { kind: 'cancelled' };

export async function runChallenge(c: Challenge, employeeCode: string, deps: ChallengeDeps): Promise<ChallengeResult> {
  const tracker = createLivenessTracker(c, { mirrored: false }); // raw camera frames
  let box: Frame['box'];

  for (;;) {
    const t = deps.now();
    const frame = await deps.detectFrame();
    if (deps.cancelled()) return { kind: 'cancelled' };
    if (frame.faces === 1 && frame.box) box = frame.box;
    const state = tracker.update({ t, ...frame });
    deps.onState(state);
    if (state.status === 'failed') return { kind: 'failed', reason: state.reason };
    if (state.status === 'passed') break;
    await deps.wait(FRAME_GAP_MS);
    if (deps.cancelled()) return { kind: 'cancelled' };
  }

  const start = deps.now();
  let lastFace = start;
  while (deps.now() - start < VERIFY_MS) {
    if (deps.now() - lastFace > FACE_LOST_MS) return { kind: 'failed', reason: 'face_lost' };
    const check = await deps.verify();
    if (deps.cancelled()) return { kind: 'cancelled' };
    if (check.faces > 1) return { kind: 'failed', reason: 'multiple_faces' };
    if (check.faces === 1 && check.box) {
      if (box && faceJumped(box, check.box)) return { kind: 'failed', reason: 'face_jump' };
      box = check.box;
      lastFace = deps.now();
      if (check.label === employeeCode) return { kind: 'passed', distance: check.distance ?? 0 };
      if (check.label && check.label !== 'unknown') return { kind: 'failed', reason: 'face_jump' };
    }
    await deps.wait(FRAME_GAP_MS);
    if (deps.cancelled()) return { kind: 'cancelled' };
  }
  return { kind: 'failed', reason: 'not_recognised' };
}
