import type { ReactNode } from 'react';
import { RefreshCw, Users, XCircle } from 'lucide-react';

/** The full-screen states with no camera: loading, error and an empty roster. */
export function StatusScreen({
  kind,
  chrome,
  message,
  hasDeviceToken,
  onRetry,
  onUnlock,
}: {
  kind: 'loading' | 'error' | 'empty_roster';
  chrome: ReactNode;
  message: string;
  hasDeviceToken: boolean;
  onRetry(): void;
  onUnlock(): void;
}) {
  if (kind === 'empty_roster') {
    return (
      <div className="fams-kiosk-screen fams-kiosk-screen--warn">
        {chrome}
        <Users className="w-20 h-20 text-[var(--warning)] mb-6" strokeWidth={1.5} />
        <h1 className="fams-kiosk-name">No faces enrolled</h1>
        <p className="fams-kiosk-message max-w-lg">{message}</p>
        <button type="button" onClick={onRetry} className="fams-btn fams-btn-primary mt-8 h-12 px-8 text-base">
          <RefreshCw className="w-4 h-4" /> Retry
        </button>
      </div>
    );
  }

  if (kind === 'error') {
    return (
      <div className="fams-kiosk-screen fams-kiosk-screen--danger">
        {chrome}
        <XCircle className="w-20 h-20 text-[var(--danger)] mb-6" strokeWidth={1.5} />
        <h1 className="fams-kiosk-name text-[var(--danger)]">Try again</h1>
        <p className="fams-kiosk-message max-w-lg">{message}</p>
        <button
          type="button"
          onClick={hasDeviceToken ? onRetry : onUnlock}
          className="fams-btn fams-btn-primary mt-8 h-12 px-8 text-base"
        >
          <RefreshCw className="w-4 h-4" /> {hasDeviceToken ? 'Retry scanner' : 'Unlock with Google'}
        </button>
      </div>
    );
  }

  return (
    <div className="fams-kiosk-screen">
      {chrome}
      <span className="w-10 h-10 border-2 border-[var(--border)] border-t-[var(--accent)] rounded-full animate-spin mb-6" />
      <p className="fams-kiosk-message">{message}</p>
    </div>
  );
}
