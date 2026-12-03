/**
 * The scan loop: detect, confirm a match twice, record the punch and show the result.
 * A run counter discards any detection or punch result that finishes after the loop stopped.
 */
import { useCallback, useRef, type MutableRefObject, type RefObject } from 'react';
import type * as faceapi from 'face-api.js';
import { logAttendance } from './api';
import { enqueueOfflinePunch } from './offlineQueue';
import { EMPTY_SCANS_TO_RELEASE, nextConfirm, type KioskStatus, type Pending } from './rules';
import type { KioskRuntimeSettings } from './settings';
import { recordPunch, type PunchDeps } from './punch';
import { detect } from './faceEngine';

function sleep(ms: number): Promise<void> {
  return new Promise<void>((r) => setTimeout(r, ms));
}

const punchDeps: PunchDeps = {
  post: logAttendance,
  enqueue: enqueueOfflinePunch,
  isOnline: () => navigator.onLine,
  wait: sleep,
};

export type ScanLoopOptions = {
  videoRef: RefObject<HTMLVideoElement | null>;
  statusRef: MutableRefObject<KioskStatus>;
  runtimeRef: MutableRefObject<KioskRuntimeSettings>;
  matcherRef: MutableRefObject<faceapi.FaceMatcher | null>;
  nameByCodeRef: MutableRefObject<Map<string, string>>;
  lastActivityRef: MutableRefObject<number>;
  setStatus(s: KioskStatus): void;
  setMessage(m: string): void;
  setWorkerName(n: string): void;
  goToSleep(): void;
  forceRePair(reason: string): void;
  refreshPendingCount(): Promise<void>;
  resumeAfter(ms: number): void;
};

export function useScanLoop(opts: ScanLoopOptions) {
  // Latest callbacks, so start/stop stay stable without capturing stale state
  const optsRef = useRef(opts);
  optsRef.current = opts;
  const o = () => optsRef.current;

  const scanTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const scanRunRef = useRef(0);
  const scanningActiveRef = useRef(false);
  /** Worker just punched; must leave the frame before being punched again. */
  const heldWorkerRef = useRef<{ employeeCode: string; emptyScans: number } | null>(null);
  const pendingConfirmRef = useRef<Pending | null>(null);
  const qualityHintAtRef = useRef(0);

  const stop = useCallback(() => {
    if (scanTimerRef.current) {
      clearTimeout(scanTimerRef.current);
      scanTimerRef.current = null;
    }
    scanRunRef.current += 1; // discards any detection still in flight
    scanningActiveRef.current = false;
  }, []);

  /** Forget the held worker and any half-confirmed match (on wake). */
  const resetHold = useCallback(() => {
    heldWorkerRef.current = null;
    pendingConfirmRef.current = null;
  }, []);

  const isActive = useCallback(() => scanningActiveRef.current, []);

  const start = useCallback(() => {
    if (scanningActiveRef.current) return;
    scanningActiveRef.current = true;
    const run = ++scanRunRef.current;

    const scanOnce = async () => {
      const matcher = o().matcherRef.current;
      const video = o().videoRef.current;
      if (o().statusRef.current !== 'scanning' || !video || !matcher) return;

      try {
        const result = await detect(video, o().runtimeRef.current);
        if (run !== scanRunRef.current) return;
        if (result.kind === 'none') {
          pendingConfirmRef.current = null;
          const held = heldWorkerRef.current;
          if (held && ++held.emptyScans >= EMPTY_SCANS_TO_RELEASE) heldWorkerRef.current = null;
          if (Date.now() - o().lastActivityRef.current > o().runtimeRef.current.idleTimeoutSec * 1000) o().goToSleep();
          return;
        }

        // Any face keeps the kiosk awake
        o().lastActivityRef.current = Date.now();
        if (heldWorkerRef.current) heldWorkerRef.current.emptyScans = 0;

        if (result.kind === 'quality') {
          pendingConfirmRef.current = null;
          const now = Date.now();
          if (now - qualityHintAtRef.current > 2000) {
            qualityHintAtRef.current = now;
            o().setMessage(result.message);
          }
          return;
        }

        if (result.kind === 'multiface') {
          pendingConfirmRef.current = null;
          o().setStatus('multiface');
          o().setMessage('One person only — step closer alone');
          o().resumeAfter(2500);
          return;
        }

        const bestMatch = matcher.findBestMatch(result.detection.descriptor);
        if (bestMatch.label === 'unknown') {
          pendingConfirmRef.current = null;
          return;
        }

        const now = Date.now();
        if (heldWorkerRef.current?.employeeCode === bestMatch.label) return;

        // Require two consecutive matches of the same worker
        const confirm = nextConfirm(pendingConfirmRef.current, bestMatch.label, now, o().runtimeRef.current.scanIntervalMs);
        pendingConfirmRef.current = confirm.pending;
        if (!confirm.confirmed) {
          o().setMessage('Hold still…');
          return;
        }
        pendingConfirmRef.current = null;

        o().setStatus('processing');
        heldWorkerRef.current = { employeeCode: bestMatch.label, emptyScans: 0 };

        const confidence = Math.round((1 - bestMatch.distance) * 100);
        const clientEventId = globalThis.crypto?.randomUUID?.() || `kiosk-${now}`;
        const occurredAt = new Date().toISOString();
        const displayName = o().nameByCodeRef.current.get(bestMatch.label) || bestMatch.label;

        const outcome = await recordPunch(
          { employeeCode: bestMatch.label, eventType: 'auto', method: 'face', confidence, clientEventId, occurredAt },
          displayName,
          { retries: o().runtimeRef.current.autoRetry, offlineMode: o().runtimeRef.current.offlineMode },
          punchDeps
        );
        if (outcome.kind === 'auth') {
          o().forceRePair('Kiosk token was regenerated or revoked. Unlock this device again.');
          return;
        }
        if (outcome.kind === 'offline' && outcome.queuedLocally) await o().refreshPendingCount();
        if (run !== scanRunRef.current) return; // slept meanwhile; the punch is still recorded or queued
        if (outcome.kind === 'failed') {
          heldWorkerRef.current = null; // let them try again
          o().setStatus('scan_failed');
          o().setMessage(outcome.message);
        } else {
          o().setWorkerName(outcome.workerName);
          o().setStatus(outcome.kind === 'offline' ? 'offline' : outcome.kind);
          o().setMessage(
            outcome.kind === 'duplicate'
              ? 'This scan was already recorded'
              : outcome.kind === 'offline'
                ? 'Saved on this device and waiting to sync'
                : outcome.message
          );
        }
        o().resumeAfter(4000);
      } catch (err: any) {
        console.error(err);
        if (run !== scanRunRef.current) return;
        o().setStatus('scan_failed');
        o().setMessage(err?.message || 'Scan failed');
        o().resumeAfter(4000);
      }
    };

    // Schedule the next scan only after this one finishes
    const schedule = () => {
      scanTimerRef.current = setTimeout(async () => {
        await scanOnce();
        if (run === scanRunRef.current) schedule();
      }, o().runtimeRef.current.scanIntervalMs);
    };
    schedule();
  }, []);

  return { start, stop, resetHold, isActive };
}
