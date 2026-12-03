import { Wifi, WifiOff } from 'lucide-react';
import { PwaInstallButton } from '../../../app/components/PwaInstallButton';

export function KioskChrome({ clock, online, pendingCount }: { clock: string; online: boolean; pendingCount: number }) {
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
      </div>
    </header>
  );
}
