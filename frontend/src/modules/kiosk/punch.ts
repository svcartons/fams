/**
 * Recording a punch (online with retries, or into the device queue) and syncing the queue.
 * No React and no API imports: the page passes its dependencies in, so this is unit-tested.
 */
import { isAuthFailure } from './rules.ts';

export type PunchPayload = {
  employeeCode: string;
  eventType: 'auto';
  method: 'face';
  confidence: number;
  clientEventId: string;
  occurredAt: string;
};

export type QueuedPunch = {
  clientEventId: string;
  employeeCode: string;
  workerName: string;
  eventType: string;
  method: string;
  confidence: number;
  timestamp: string;
};

export type PunchDeps = {
  post(p: PunchPayload): Promise<any>;
  enqueue(e: QueuedPunch): Promise<unknown>;
  isOnline(): boolean;
  wait(ms: number): Promise<void>;
};

export type PunchOutcome =
  | { kind: 'success'; workerName: string; message: 'Checked in' | 'Checked out' }
  | { kind: 'duplicate'; workerName: string }
  /** Saved for later: on this device (queuedLocally) or by the server */
  | { kind: 'offline'; workerName: string; queuedLocally: boolean }
  /** The kiosk token was revoked; the caller must re-pair */
  | { kind: 'auth' }
  | { kind: 'failed'; message: string };

export async function postWithRetry(p: PunchPayload, retries: number, deps: PunchDeps): Promise<any> {
  let lastErr: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      return await deps.post(p);
    } catch (err) {
      lastErr = err;
      if (isAuthFailure(err)) throw err;
      if (attempt < retries) await deps.wait(400 * (attempt + 1));
    }
  }
  throw lastErr;
}

export async function recordPunch(
  p: PunchPayload,
  displayName: string,
  opts: { retries: number; offlineMode: boolean },
  deps: PunchDeps
): Promise<PunchOutcome> {
  const queueLocally = async (): Promise<PunchOutcome> => {
    await deps.enqueue({
      clientEventId: p.clientEventId,
      employeeCode: p.employeeCode,
      workerName: displayName,
      eventType: 'auto',
      method: 'face',
      confidence: p.confidence,
      timestamp: p.occurredAt,
    });
    return { kind: 'offline', workerName: displayName, queuedLocally: true };
  };

  if (!deps.isOnline() && opts.offlineMode) return queueLocally();

  try {
    const response = await postWithRetry(p, opts.retries, deps);
    const event = response.result ?? response;
    const workerName: string = event.worker?.name || displayName;
    if (event.syncStatus === 'duplicate') return { kind: 'duplicate', workerName };
    if (response.online === false || response.queued === true) {
      return { kind: 'offline', workerName, queuedLocally: false };
    }
    return { kind: 'success', workerName, message: event.eventType === 'checked-in' ? 'Checked in' : 'Checked out' };
  } catch (err: any) {
    if (isAuthFailure(err)) return { kind: 'auth' };
    if (opts.offlineMode) return queueLocally();
    return { kind: 'failed', message: err?.message || 'Scan failed' };
  }
}

type QueuedForSync = {
  clientEventId: string;
  employeeCode?: string;
  eventType?: string;
  method?: string;
  confidence?: number | null;
  timestamp?: string;
};

/** Sends the device queue and removes what the server took. */
export async function syncQueue(deps: {
  getQueued(): Promise<QueuedForSync[]>;
  bulkSync(events: unknown[]): Promise<{ results: { clientEventId?: string; status: string }[] }>;
  remove(ids: string[]): Promise<void>;
  isOnline(): boolean;
}): Promise<{ removed: number } | { auth: true } | { skipped: true }> {
  if (!deps.isOnline()) return { skipped: true };
  const queued = await deps.getQueued();
  if (queued.length === 0) return { removed: 0 };
  try {
    const result = await deps.bulkSync(
      queued.map((e) => ({
        employeeCode: e.employeeCode,
        eventType: e.eventType,
        method: e.method,
        confidence: e.confidence,
        timestamp: e.timestamp,
        clientEventId: e.clientEventId,
      }))
    );
    const doneIds = result.results
      .filter((r) => r.status === 'merged' || r.status === 'skipped')
      .map((r) => r.clientEventId)
      .filter((id): id is string => !!id);
    await deps.remove(doneIds);
    return { removed: doneIds.length };
  } catch (err) {
    if (isAuthFailure(err)) return { auth: true };
    return { removed: 0 };
  }
}
