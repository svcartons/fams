import { useState } from 'react';
import { AlertTriangle, Wifi, WifiOff } from 'lucide-react';
import { PwaInstallButton } from '../../../app/components/PwaInstallButton';
import type { KioskQueuedEvent } from '../offlineQueue';
import { getKioskCompanyName } from '../token';

type Props = { clock: string; online: boolean; queueError: boolean; onChecked: () => void; pendingCount: number; heldCount: number; rejected: KioskQueuedEvent[] };

export function KioskChrome({ clock, online, queueError, onChecked, pendingCount, heldCount, rejected }: Props) {
  const company = getKioskCompanyName();
  const [showRejected, setShowRejected] = useState(false);
  const [showQueueError, setShowQueueError] = useState(false);
  return (
    <header className="fams-kiosk-chrome">
      <div className="fams-kiosk-chrome-brand">
        <img src="/images/fams-logo.png" alt="FAMS" className="fams-logo-lockup" />
        <span className="fams-kiosk-chrome-sub truncate max-w-[40vw]" title={company ?? undefined}>{company ?? 'Floor kiosk'}</span>
      </div>
      <div className="fams-kiosk-chrome-meta">
        <PwaInstallButton variant="chrome" />
        <span className="fams-kiosk-clock">{clock}</span>
        <span className={`fams-kiosk-badge ${online ? 'is-online' : 'is-offline'}`}>
          {online ? <Wifi className="w-3.5 h-3.5" /> : <WifiOff className="w-3.5 h-3.5" />}
          {online ? 'Online' : 'Offline'}
        </span>
        {queueError && <button type="button" className="fams-kiosk-badge is-offline" aria-expanded={showQueueError} onClick={() => setShowQueueError(v => !v)}>
          <AlertTriangle className="w-3.5 h-3.5" /> Check attendance
        </button>}
        {!queueError && pendingCount > 0 && (
          <span className="fams-kiosk-badge is-pending">
            {pendingCount} waiting to sync
          </span>
        )}
        {heldCount > 0 && (
          <span className="fams-kiosk-badge is-pending">
            {heldCount} saved for another company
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
      {showQueueError && queueError && <div className="fams-kiosk-rejected" role="alert">
        <p><strong>Tell your supervisor</strong></p>
        <p>Some punches saved on this tablet cannot be read. Check attendance for the days this tablet was offline and add what is missing. Keep device data.</p>
        <button type="button" className="fams-btn fams-btn-outline mt-3" onClick={() => { onChecked(); setShowQueueError(false); }}>Attendance is checked</button>
      </div>}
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
