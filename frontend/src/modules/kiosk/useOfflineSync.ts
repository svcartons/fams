/** Online state, the count of punches waiting on this device, and sending them. */
import { useCallback, useEffect, useRef, useState } from 'react';
import { bulkSyncAttendance } from './api';
import {
  readQueueState,
  getQueuedEvents,
  getRejected,
  markRejected,
  removeQueuedByLocalIds,
  type KioskQueuedEvent,
} from './offlineQueue';
import { getStoredKioskToken } from './token';
import { syncQueue } from './punch';

const QUEUE_SYNC_POLL_MS = 45_000;

export function useOfflineSync(opts: { enabled: boolean; polling: boolean; onAuthFailure(): void }) {
  const optsRef = useRef(opts);
  optsRef.current = opts;
  const [online, setOnline] = useState(navigator.onLine);
  const [pendingCount, setPendingCount] = useState(0);
  const [rejected, setRejected] = useState<KioskQueuedEvent[]>([]);

  const [queueError, setQueueError] = useState(false);
  const [syncProblem, setSyncProblem] = useState(false);
  const [queueChecked, setQueueChecked] = useState(false);
  const syncing = useRef(false);
  const [heldCount, setHeldCount] = useState(0);

  const refreshPendingCount = useCallback(async () => {
    try {
      setRejected(await getRejected());
      const state = await readQueueState();
      setPendingCount(state.mine.filter(e => !e.rejectedReason).length);
      setHeldCount(state.held);
      if (!state.damaged) setQueueChecked(false);
      setQueueError(state.damaged);
    } catch {
      setQueueError(true);
    }
  }, []);

  const sync = useCallback(async () => {
    if (syncing.current) return;
    const token = getStoredKioskToken();
    if (!token) return;
    syncing.current = true;
    let failed = false;
    try {
      if (!navigator.onLine) return;
      const queued = await getQueuedEvents();
      const localIds = new Map(queued.map(e => [e.clientEventId, e.localId]));
      const outcome = await syncQueue({
        getQueued: async () => queued,
        bulkSync: events => {
          if (getStoredKioskToken() !== token) throw new Error('Kiosk pairing changed');
          return bulkSyncAttendance(events as Parameters<typeof bulkSyncAttendance>[0]);
        },
        remove: ids => removeQueuedByLocalIds(ids.flatMap(id => localIds.get(id) ?? [])),
        reject: items => getStoredKioskToken() === token ? markRejected(items) : Promise.resolve(),
        isOnline: () => navigator.onLine,
        onFailure: () => { failed = true; },
      });
      if (getStoredKioskToken() !== token) return;
      if ('auth' in outcome) {
        optsRef.current.onAuthFailure();
      } else if ('removed' in outcome) {
        await refreshPendingCount();
        setSyncProblem(failed);
      }
    } catch {
      setQueueError(true);
      setSyncProblem(true);
    } finally {
      syncing.current = false;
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

  return { online, queueError: queueError && !queueChecked, syncProblem, checkedQueue: () => setQueueChecked(true), pendingCount, heldCount, rejected, refreshPendingCount, sync };
}
