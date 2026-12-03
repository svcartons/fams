import { forwardRef, type PointerEvent, type ReactNode } from 'react';
import { AlertTriangle, CheckCircle, WifiOff, XCircle } from 'lucide-react';
import type { KioskStatus } from '../rules';
import type { ChallengeView } from '../useVerifiedPunch';
import { ChallengeOverlay } from './ChallengeOverlay';

type Props = {
  chrome: ReactNode;
  status: KioskStatus;
  message: string;
  workerName: string;
  clock: string;
  challenge: ChallengeView | null;
  photoRetentionDays: number;
  /** Live-check figures, only with ?livedebug */
  readout: string[];
  lunchSelected: boolean;
  onToggleLunch(): void;
  onSleepTap(e: PointerEvent<HTMLDivElement>): void;
  onWake(): void;
};

/** Keeps the <video> mounted across scanning, results and sleep. */
export const LiveStage = forwardRef<HTMLVideoElement, Props>(function LiveStage(
  { chrome, status, message, workerName, clock, challenge, photoRetentionDays, readout, lunchSelected, onToggleLunch, onSleepTap, onWake },
  videoRef
) {
  const feedback =
    status === 'success' || status === 'offline' || status === 'duplicate' || status === 'multiface' || status === 'scan_failed'
      ? status
      : null;

  return (
    <div className="fams-kiosk-live">
      {chrome}
      <div className="fams-kiosk-stage">
        <video ref={videoRef} autoPlay muted playsInline className="fams-kiosk-video" />
        {status === 'scanning' && (
          <button
            type="button"
            className={`fams-kiosk-lunch${lunchSelected ? ' is-selected' : ''}`}
            aria-pressed={lunchSelected}
            onClick={onToggleLunch}
          >
            {lunchSelected ? 'Cancel lunch' : 'Lunch'}
          </button>
        )}
        <div className="fams-kiosk-stage-footer">
          <span className="fams-kiosk-stage-label">
            {status === 'processing'
              ? 'Processing…'
              : status === 'sleeping'
                ? 'Sleeping'
                : status === 'scanning' && lunchSelected
                  ? 'Going to lunch: face the camera'
                  : message || 'Face the camera'}
            <span className="fams-kiosk-stage-notice">Punch photos are kept for {photoRetentionDays} days</span>
          </span>
          {status === 'processing' && (
            <span className="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
          )}
        </div>

        {status === 'challenge' && challenge && <ChallengeOverlay view={challenge} />}
        {readout.length > 0 && <pre className="fams-kiosk-readout">{readout.join('\n')}</pre>}

        {status === 'sleeping' && (
          <div
            className="fams-kiosk-sleep-overlay"
            onPointerDown={onSleepTap}
            onKeyDown={(e) => e.key === 'Enter' && onWake()}
            role="button"
            tabIndex={0}
            aria-label="Double-tap to start"
          >
            <p className="fams-kiosk-sleep-clock">{clock}</p>
            <p className="fams-kiosk-sleep-copy">Double-tap to start</p>
          </div>
        )}

        {feedback && (
          <div className={`fams-kiosk-feedback fams-kiosk-feedback--${feedback === 'success' ? 'ok' : 'warn'}`}>
            {feedback === 'scan_failed' ? (
              <XCircle className="w-20 h-20 mb-6" strokeWidth={1.5} />
            ) : feedback === 'offline' ? (
              <WifiOff className="w-20 h-20 mb-6" strokeWidth={1.5} />
            ) : feedback === 'duplicate' || feedback === 'multiface' ? (
              <AlertTriangle className="w-20 h-20 mb-6" strokeWidth={1.5} />
            ) : (
              <CheckCircle className="w-20 h-20 mb-6" strokeWidth={1.5} />
            )}
            {workerName && feedback !== 'multiface' && feedback !== 'scan_failed' && <h1 className="fams-kiosk-name">{workerName}</h1>}
            <p className="fams-kiosk-message">{message}</p>
          </div>
        )}
      </div>
    </div>
  );
});
