/**
 * Recording a punch (online with retries, or into the device queue) and syncing the queue.
 * No React and no API imports: the page passes its dependencies in, so this is unit-tested.
 */
import { isAuthFailure, isRefusal } from './rules.ts';

/** The photo and live-check facts sent with a punch; the server decides what to flag. */
export type PunchEvidence = {
  snapshot?: string;
  livenessAttempts?: number;
  matchDistance?: number;
  threshold?: number;
  livenessEnabled?: boolean;
};

const EVIDENCE_KEYS = ['snapshot', 'livenessAttempts', 'matchDistance', 'threshold', 'livenessEnabled'] as const;
const SYNC_BATCH = 10;

function evidenceOf(p: PunchEvidence): PunchEvidence {
  return Object.fromEntries(EVIDENCE_KEYS.filter((k) => p[k] !== undefined).map((k) => [k, p[k]]));
}

export function chunk<T>(items: T[], size: number): T[][] {
  return Array.from({ length: Math.ceil(items.length / size) }, (_, i) => items.slice(i * size, (i + 1) * size));
}

/** Drops the oldest photos until the rest fit. Entries come oldest first and are all kept. */
export function trimPhotos<T extends { snapshot?: string }>(queue: T[], maxPhotoChars: number): T[] {
  let total = queue.reduce((n, e) => n + (e.snapshot?.length ?? 0), 0);
  return queue.map((e) => {
    if (total <= maxPhotoChars || !e.snapshot) return e;
    total -= e.snapshot.length;
    const { snapshot: _dropped, ...rest } = e;
    return rest as T;
  });
}

export type PunchPayload = {
  employeeCode: string;
  eventType: 'auto' | 'lunch-break';
  method: 'face';
  confidence: number;
  clientEventId: string;
  occurredAt: string;
} & PunchEvidence;

export type QueuedPunch = {
  clientEventId: string;
  employeeCode: string;
  workerName: string;
  eventType: string;
  method: string;
  confidence: number;
  timestamp: string;
} & PunchEvidence;

export type PunchDeps = {
  post(p: PunchPayload): Promise<any>;
  enqueue(e: QueuedPunch): Promise<unknown>;
  remove(ids: string[]): Promise<void>;
  isOnline(): boolean;
  wait(ms: number): Promise<void>;
};

export type PunchOutcome =
  | { kind: 'success'; workerName: string; message: 'Checked in' | 'Checked out' | 'Lunch started' | 'Lunch ended' }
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
      if (isAuthFailure(err) || isRefusal(err)) throw err;
      if (attempt < retries) await deps.wait(400 * (attempt + 1));
    }
  }
  throw lastErr;
}

// A reload clears this set, making interrupted submissions eligible for replay.
const posting = new Set<string>();

export async function recordPunch(
  p: PunchPayload,
  displayName: string,
  opts: { retries: number; offlineMode: boolean },
  deps: PunchDeps
): Promise<PunchOutcome> {
  const queued = { kind: 'offline', workerName: displayName, queuedLocally: true } as const;
  const unsaved = { kind: 'failed', message: 'Punch not confirmed. Ask a supervisor to check attendance.' } as const;
  let saved = false;
  const clear = async () => {
    if (!saved) return;
    try {
      await deps.remove([p.clientEventId]);
    } catch {
      // A replay uses the same ID. Never turn a committed punch into a failed scan.
      console.warn('[Kiosk] Could not clear submitted punch');
    }
  };

  posting.add(p.clientEventId);
  try {
    if (opts.offlineMode) {
      try {
        await deps.enqueue({
          clientEventId: p.clientEventId, employeeCode: p.employeeCode, workerName: displayName,
          eventType: p.eventType, method: p.method, confidence: p.confidence,
          timestamp: p.occurredAt, ...evidenceOf(p),
        });
        saved = true;
      } catch {
        console.warn('[Kiosk] Local punch storage failed');
      }
      if (!deps.isOnline()) return saved ? queued : unsaved;
    }
    const response = await postWithRetry(p, opts.retries, deps);
    const event = response?.result ?? response;
    const workerName: string = event?.worker?.name || displayName;
    if (event?.syncStatus === 'duplicate') {
      await clear();
      return { kind: 'duplicate', workerName };
    }
    if (response?.online === false || response?.queued === true) {
      return saved ? queued : { kind: 'offline', workerName, queuedLocally: false };
    }
    if (!['checked-in', 'checked-out', 'lunch-break'].includes(event?.eventType)
        || (event.clientEventId && event.clientEventId !== p.clientEventId)) {
      return saved ? queued : unsaved;
    }
    await clear();
    const message =
      event.lunch === 'started' ? 'Lunch started'
        : event.lunch === 'ended' ? 'Lunch ended'
          : event.eventType === 'checked-in' ? 'Checked in' : 'Checked out';
    return { kind: 'success', workerName, message };
  } catch (err: any) {
    if (isAuthFailure(err)) return { kind: 'auth' };
    if (err?.code === 'WRONG_NETWORK' && saved) return queued;
    if (isRefusal(err)) await clear();
    else if (saved) return queued;
    else if (opts.offlineMode) return unsaved;
    return { kind: 'failed', message: err?.message || 'Scan failed' };
  } finally {
    posting.delete(p.clientEventId);
  }
}

type QueuedForSync = {
  clientEventId: string;
  employeeCode?: string;
  eventType?: string;
  method?: string;
  confidence?: number | null;
  timestamp?: string;
  rejectedReason?: string;
} & PunchEvidence;

/**
 * Sends the device queue in small batches, oldest first. What the server took is removed; what it
 * will never take is set aside with its reason.
 * A failed batch stays queued without holding back the others.
 */
export async function syncQueue(deps: {
  getQueued(): Promise<QueuedForSync[]>;
  bulkSync(events: unknown[]): Promise<{ results: { clientEventId?: string; status: string; reason?: string }[] }>;
  remove(ids: string[]): Promise<void>;
  reject(items: { clientEventId: string; reason: string }[]): Promise<void>;
  isOnline(): boolean;
  onFailure?(): void;
}): Promise<{ removed: number } | { auth: true } | { skipped: true }> {
  if (!deps.isOnline()) return { skipped: true };
  const queued = (await deps.getQueued()).filter((e) => !e.rejectedReason && !posting.has(e.clientEventId)).sort((a, b) => String(a.timestamp ?? '').localeCompare(String(b.timestamp ?? '')));
  let removed = 0;
  for (const batch of chunk(queued, SYNC_BATCH)) {
    try {
      const result = await deps.bulkSync(
        batch.map((e) => ({
          employeeCode: e.employeeCode,
          eventType: e.eventType,
          method: e.method,
          confidence: e.confidence,
          timestamp: e.timestamp,
          clientEventId: e.clientEventId,
          ...evidenceOf(e),
        }))
      );
      // Ignore foreign or contradictory acknowledgements.
      const ids = new Set(batch.map(e => e.clientEventId));
      const matching = result.results.filter(r => r.clientEventId && ids.has(r.clientEventId)
        && result.results.filter(other => other.clientEventId === r.clientEventId).length === 1);
      const doneIds = matching
        .filter((r) => r.status === 'merged' || r.status === 'skipped')
        .map((r) => r.clientEventId)
        .filter((id): id is string => !!id);
      await deps.remove(doneIds);
      const refused = matching.flatMap((r) =>
        r.status === 'rejected' && r.clientEventId ? [{ clientEventId: r.clientEventId, reason: r.reason || 'Not accepted' }] : []
      );
      if (refused.length) await deps.reject(refused);
      if (matching.some((r) => r.status === 'failed') || matching.length < batch.length) deps.onFailure?.();
      removed += doneIds.length;
    } catch (err) {
      if (isAuthFailure(err)) return { auth: true };
      deps.onFailure?.();
      console.warn('[Kiosk] Offline sync batch failed', err);
    }
  }
  return { removed };
}

/** The company inside a kiosk token. A token that names none belongs to the first company. */
export function companyOfKioskToken(token: string | null): number {
  const match = /^fams-kiosk-(\d+)\./.exec(token ?? '');
  return match ? Number(match[1]) : 1;
}

/** Punches saved on this device for `company`, and the ones left over from another. */
export function splitByCompany<T extends { company?: number }>(items: T[], company: number) {
  const mine = items.filter((e) => (e.company ?? 1) === company);
  return { mine, held: items.length - mine.length };
}
