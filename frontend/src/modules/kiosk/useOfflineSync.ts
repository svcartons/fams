/** Online state, the count of punches waiting on this device, and sending them. */
import { useCallback, useEffect, useRef, useState } from 'react';
import { bulkSyncAttendance } from './api';
import {
  getHeldCount,
  getPendingCount,
  getQueuedEvents,
  getRejected,
  markRejected,
  removeQueuedByClientEventIds,
  type KioskQueuedEvent,
} from './offlineQueue';
import { syncQueue } from './punch';

const QUEUE_SYNC_POLL_MS = 45_000;

export function useOfflineSync(opts: { enabled: boolean; polling: boolean; onAuthFailure(): void }) {
  const optsRef = useRef(opts);
  optsRef.current = opts;
  const [online, setOnline] = useState(navigator.onLine);
  const [pendingCount, setPendingCount] = useState(0);
  const [rejected, setRejected] = useState<KioskQueuedEvent[]>([]);

  const [heldCount, setHeldCount] = useState(0);

  const refreshPendingCount = useCallback(async () => {
    try {
      setRejected(await getRejected());
      setPendingCount(await getPendingCount());
      setHeldCount(await getHeldCount());
    } catch {
      /* ignore */
    }
  }, []);

  const sync = useCallback(async () => {
    const outcome = await syncQueue({
      getQueued: getQueuedEvents,
      bulkSync: bulkSyncAttendance as (events: unknown[]) => ReturnType<typeof bulkSyncAttendance>,
      remove: removeQueuedByClientEventIds,
      reject: markRejected,
      isOnline: () => navigator.onLine,
    });
    if ('auth' in outcome) {
      optsRef.current.onAuthFailure();
    } else if ('removed' in outcome) {
      await refreshPendingCount();
    }
  }, [refreshPendingCount]);

  useEffect(() => {
    const onOnline = () => {
      setOnline(true);
      if (optsRef.current.enabled) void sync();
    };
    const onOffline = () => setOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, [sync]);

  // Periodic sync while the scanner is in use or asleep
  useEffect(() => {
    if (!opts.enabled || !opts.polling) return;
    const id = setInterval(() => void sync(), QUEUE_SYNC_POLL_MS);
    return () => clearInterval(id);
  }, [opts.enabled, opts.polling, sync]);

  return { online, pendingCount, heldCount, rejected, refreshPendingCount, sync };
}
