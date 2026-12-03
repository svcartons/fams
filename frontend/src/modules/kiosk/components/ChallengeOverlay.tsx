import { ArrowLeft, ArrowRight, Eye, RefreshCw, ScanFace } from 'lucide-react';
import { TIMEOUT_MS } from '../liveness';
import type { ChallengeView } from '../useVerifiedPunch';

/** "Left" is the worker's own left, which is also the left of the mirrored preview. */
function prompt({ challenge, state, retry }: ChallengeView) {
  if (retry) return { icon: RefreshCw, title: 'Try again', detail: 'A new check is coming' };
  if (state?.status === 'passed') return { icon: ScanFace, title: 'Look at the camera', detail: 'Almost done' };
  const step = state?.status === 'running' ? state.step : 'baseline';
  if (step === 'baseline') return { icon: ScanFace, title: 'Look straight at the camera', detail: 'Hold still' };
  if (step === 'blink') {
    const seen = state?.status === 'running' ? state.blinksSeen : 0;
    const times = challenge.blinks === 1 ? 'once' : `${challenge.blinks} times`;
    return { icon: Eye, title: `Blink ${times}`, detail: `${seen} of ${challenge.blinks}` };
  }
  const direction = challenge.turns[step === 'turn1' ? 0 : 1];
  return {
    icon: direction === 'left' ? ArrowLeft : ArrowRight,
    title: `Turn your head ${direction}`,
    detail: step === 'turn1' ? 'Turn 1 of 2' : 'Face forward first — turn 2 of 2',
  };
}

export function ChallengeOverlay({ view }: { view: ChallengeView }) {
  const { icon: Icon, title, detail } = prompt(view);
  return (
    <div className="fams-kiosk-challenge" role="status" aria-live="polite">
      <Icon className="fams-kiosk-challenge-icon" strokeWidth={2} />
      <p className="fams-kiosk-challenge-title">{title}</p>
      <p className="fams-kiosk-challenge-detail">{detail}</p>
      {!view.retry && (
        <div className="fams-kiosk-challenge-bar">
          <span key={view.id} style={{ animationDuration: `${TIMEOUT_MS}ms` }} />
        </div>
      )}
    </div>
  );
}
