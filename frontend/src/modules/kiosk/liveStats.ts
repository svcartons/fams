/**
 * Numbers behind one live-check attempt, shown on the kiosk with ?livedebug to tune the
 * thresholds on a real camera. Only eye and timing figures; nothing is stored or sent.
 */
import { BLINK_CLOSE, BLINK_OPEN, eyeAspectRatio, type LivenessState, type Pt } from './liveness.ts';

const RECENT = 24;

const average = (n: number[]) => (n.length ? Math.round(n.reduce((a, b) => a + b, 0) / n.length) : 0);
const percent = (share: number) => Math.round(share * 100);

export function createLiveStats() {
  let step = 'baseline';
  let blinks = 0;
  let lastT: number | null = null;
  let missing = 0;
  let lowest: number | null = null;
  let result = '';
  const open: number[] = [];
  const gaps: number[] = [];
  const detections: number[] = [];
  const checks: number[] = [];
  const recent: string[] = [];

  /** `t`: when the look started; `ms`: how long detection took; no points: no single face. */
  function frame(t: number, ms: number, points: Pt[] | undefined, state: LivenessState) {
    const learning = step === 'baseline';
    if (state.status === 'running') {
      step = state.step;
      blinks = state.blinksSeen;
    }
    if (lastT !== null) gaps.push(t - lastT);
    lastT = t;
    detections.push(ms);

    const ear = points ? eyeAspectRatio(points) : null;
    if (ear === null) missing += 1;
    else if (learning) open.push(ear);

    if (step !== 'blink') return;
    const base = open.reduce((a, b) => a + b, 0) / open.length;
    const share = ear === null || !open.length ? null : ear / base;
    if (share !== null) lowest = lowest === null ? share : Math.min(lowest, share);
    recent.push(share === null ? '--' : String(percent(share)));
    if (recent.length > RECENT) recent.shift();
  }

  function lines(): string[] {
    if (!detections.length) return [];
    const base = open.length ? (open.reduce((a, b) => a + b, 0) / open.length).toFixed(2) : '?';
    return [
      `step ${step} · blinks counted ${blinks}`,
      `eyes: open-eye value ${base}`,
      `lowest while blinking ${lowest === null ? '?' : `${percent(lowest)}%`} (needs below ${percent(BLINK_CLOSE)}%, then above ${percent(BLINK_OPEN)}%)`,
      `recent: ${recent.join(' ')}`,
      `looks ${detections.length} · one every ${average(gaps)} ms, worst ${Math.round(Math.max(0, ...gaps))} ms · detection ${average(detections)} ms`,
      `looks without a face: ${missing}`,
      `identity checks ${checks.length} · ${average(checks)} ms each`,
      ...(result ? [`result: ${result}`] : []),
    ];
  }

  return {
    frame,
    lines,
    check: (ms: number) => void checks.push(ms),
    end: (text: string) => void (result = text),
  };
}
