/** Tells the owner's dashboard about faults. Reporting must never cause another fault. */
import { isReloading, isStaleVersionError, reloadForNewVersion } from './staleVersion';
declare const __APP_VERSION__: string;

const QUEUE_KEY = 'fams_reports';
const DEVICE_KEY = 'fams_device_name';
const MAX_QUEUED = 20;

export const getDeviceName = (): string => localStorage.getItem(DEVICE_KEY) ?? '';
export function setDeviceName(name: string): void {
  if (name.trim()) localStorage.setItem(DEVICE_KEY, name.trim());
  else localStorage.removeItem(DEVICE_KEY);
}

type Report = Record<string, unknown>;

const token = () =>
  window.location.pathname.startsWith('/kiosk')
    ? localStorage.getItem('fams_kiosk_token')
    : sessionStorage.getItem('fams_session_token');

/** True when the server has dealt with it; false means try again later. */
async function deliver(report: Report): Promise<boolean> {
  try {
    const auth = token();
    const res = await fetch('/api/reports', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(auth && { Authorization: `Bearer ${auth}` }) },
      credentials: 'include',
      keepalive: true,
      body: JSON.stringify(report),
    });
    return res.status < 500 && res.status !== 429;
  } catch {
    return false;
  }
}

const queued = (): Report[] => {
  try {
    return JSON.parse(localStorage.getItem(QUEUE_KEY) ?? '[]');
  } catch {
    return [];
  }
};
const keep = (reports: Report[]) => localStorage.setItem(QUEUE_KEY, JSON.stringify(reports.slice(-MAX_QUEUED)));

async function flush(): Promise<void> {
  const waiting = queued();
  if (!waiting.length) return;
  keep([]);
  for (const report of waiting) if (!(await deliver(report))) keep([...queued(), report]);
}

const describe = () => ({
  screen: window.location.pathname,
  version: __APP_VERSION__,
  device: navigator.userAgent,
  deviceName: getDeviceName(),
  size: `${window.innerWidth}x${window.innerHeight}`,
  online: navigator.onLine,
});

const lastSent = new Map<string, number>();
let sentThisLoad = 0;

export function reportError(error: unknown, options: { crash?: boolean; detail?: string } = {}): void {
  try {
    // An open tab from before an update, or a download the network dropped: reload into the new version instead of reporting
    if (isStaleVersionError(error) && (isReloading() || reloadForNewVersion())) return;
    const err = error as (Error & { status?: number }) | undefined;
    // A refused request is not a fault here; the server records its own failures
    if (err?.status || err?.name === 'AbortError') return;
    const message = String(err?.message ?? error ?? '');
    if (!message || message.startsWith('ResizeObserver')) return;
    const key = `${window.location.pathname}|${message}`;
    if (sentThisLoad >= 30 || Date.now() - (lastSent.get(key) ?? 0) < 5 * 60 * 1000) return;
    lastSent.set(key, Date.now());
    sentThisLoad += 1;
    const report = { ...describe(), message, detail: options.detail ?? err?.stack ?? '', crash: !!options.crash };
    void deliver(report).then((done) => {
      if (!done) keep([...queued(), report]);
    });
  } catch {
    /* storage full or blocked */
  }
}

/** What a signed-in person types. Resolves false if it could not be sent. */
export const reportProblem = (message: string): Promise<boolean> =>
  deliver({ ...describe(), kind: 'person', message });

export function installErrorReporting(): void {
  window.addEventListener('error', (e) => reportError(e.error ?? e.message));
  window.addEventListener('unhandledrejection', (e) => reportError(e.reason));
  window.addEventListener('online', () => void flush());
  void flush();
}
