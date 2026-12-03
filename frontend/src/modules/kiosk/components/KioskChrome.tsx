import { useState } from 'react';
import { AlertTriangle, Wifi, WifiOff } from 'lucide-react';
import { PwaInstallButton } from '../../../app/components/PwaInstallButton';
import type { KioskQueuedEvent } from '../offlineQueue';

type Props = { clock: string; online: boolean; pendingCount: number; rejected: KioskQueuedEvent[] };

export function KioskChrome({ clock, online, pendingCount, rejected }: Props) {
  const [showRejected, setShowRejected] = useState(false);
  return (
    <header className="fams-kiosk-chrome">
      <div className="fams-kiosk-chrome-brand">
        <span className="fams-kiosk-chrome-title">FAMS</span>
        <span className="fams-kiosk-chrome-sub">Floor kiosk</span>
      </div>
      <div className="fams-kiosk-chrome-meta">
        <PwaInstallButton variant="chrome" />
        <span className="fams-kiosk-clock">{clock}</span>
        <span className={`fams-kiosk-badge ${online ? 'is-online' : 'is-offline'}`}>
          {online ? <Wifi className="w-3.5 h-3.5" /> : <WifiOff className="w-3.5 h-3.5" />}
          {online ? 'Online' : 'Offline'}
        </span>
        {pendingCount > 0 && (
          <span className="fams-kiosk-badge is-pending">
            {pendingCount} waiting to sync
          </span>
        )}
        {rejected.length > 0 && (
          <button
            type="button"
            className="fams-kiosk-badge is-offline"
            aria-expanded={showRejected}
            onClick={() => setShowRejected((v) => !v)}
          >
            <AlertTriangle className="w-3.5 h-3.5" />
            {rejected.length} not accepted
          </button>
        )}
      </div>
      {showRejected && rejected.length > 0 && (
        <div className="fams-kiosk-rejected">
          <p>
            <strong>Tell your supervisor</strong>
          </p>
          <ul>
            {rejected.map((e) => (
              <li key={e.localId}>
                {e.workerName || e.employeeCode} · {new Date(e.timestamp).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })} ·{' '}
                {e.rejectedReason}
              </li>
            ))}
          </ul>
        </div>
      )}
    </header>
  );
}
