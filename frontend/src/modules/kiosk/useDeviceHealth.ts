/** Small, best-effort heartbeat. Attendance never waits for it. */
import { useEffect, useRef } from 'react';
import { getDeviceName } from '../../app/utils/report';
import { reportDeviceHealth } from './api';
import { companyOfKioskToken } from './punch';
import { getStoredKioskToken } from './token';

const HEARTBEAT_MS = 60_000;
const MIN_REPORT_GAP_MS = 10_000;

function deviceIdFor(token: string): string {
  const key = `fams_kiosk_health_id_${companyOfKioskToken(token)}`;
  let id = localStorage.getItem(key);
  if (!id) {
    id = crypto.randomUUID();
    localStorage.setItem(key, id);
  }
  return id;
}

export function useDeviceHealth(state: { online: boolean; pendingQueueSize: number; syncProblem: boolean }) {
  const latest = useRef(state);
  latest.current = state;
  const lastSent = useRef(0);
  const token = getStoredKioskToken();

  useEffect(() => {
    if (!token) return;
    const report = () => {
      if (!latest.current.online || Date.now() - lastSent.current < MIN_REPORT_GAP_MS) return;
      lastSent.current = Date.now();
      try {
        void reportDeviceHealth({
          deviceId: deviceIdFor(token),
          name: getDeviceName(),
          pendingQueueSize: latest.current.pendingQueueSize,
          syncProblem: latest.current.syncProblem,
        }).catch(() => {});
      } catch { /* Device health must never stop a punch. */ }
    };
    report();
    const timer = setInterval(report, HEARTBEAT_MS);
    window.addEventListener('online', report);
    return () => { clearInterval(timer); window.removeEventListener('online', report); };
  }, [token]);
}
