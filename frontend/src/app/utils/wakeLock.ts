/**
 * Keeps the tablet display on while the kiosk wants it, where the browser allows.
 * The Screen Wake Lock API needs HTTPS or localhost; elsewhere every call is a quiet no-op.
 */
type Sentinel = {
  release(): Promise<void>;
  addEventListener?(type: 'release', listener: () => void): void;
};
type WakeLockNavigator = {
  wakeLock?: { request(type: 'screen'): Promise<Sentinel> };
};

export type WakeLock = { hold(): Promise<void>; release(): Promise<void> };

export function createWakeLock(
  nav: WakeLockNavigator = globalThis.navigator as unknown as WakeLockNavigator
): WakeLock {
  let sentinel: Sentinel | null = null;
  let pending: Promise<void> | null = null;

  return {
    hold() {
      if (sentinel || pending || !nav?.wakeLock) return pending ?? Promise.resolve();
      pending = nav.wakeLock
        .request('screen')
        .then((s) => {
          sentinel = s;
          // The browser drops the lock when the tab is hidden
          s.addEventListener?.('release', () => {
            if (sentinel === s) sentinel = null;
          });
        })
        .catch(() => undefined)
        .finally(() => {
          pending = null;
        });
      return pending;
    },
    async release() {
      if (pending) await pending;
      const s = sentinel;
      sentinel = null;
      if (s) await s.release().catch(() => undefined);
    },
  };
}
