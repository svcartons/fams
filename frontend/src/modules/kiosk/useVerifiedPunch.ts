/**
 * From a confirmed match to a result on screen: the live check (when on), the photo and the punch.
 * A run counter discards anything that finishes after the kiosk slept or moved on.
 */
import { useCallback, useEffect, useRef, useState, type MutableRefObject, type RefObject } from 'react';
import type * as faceapi from 'face-api.js';
import { logAttendance, reportLivenessFailed } from './api';
import { enqueueOfflinePunch } from './offlineQueue';
import { isAuthFailure, type KioskStatus } from './rules';
import type { KioskRuntimeSettings } from './settings';
import { recordPunch, type PunchDeps, type PunchEvidence } from './punch';
import { captureSnapshot, detectLandmarks, verifyFace } from './faceEngine';
import { makeChallenge, type Challenge, type LivenessState } from './liveness';
import { createChallengeGate } from './challengeGate';
import { runChallenge } from './runChallenge';
import { createLiveStats } from './liveStats';
import { createLunchMode, LUNCH_SELECT_MS } from './lunchMode';

const RETRY_PAUSE_MS = 1500;
const REVOKED = 'Kiosk token was regenerated or revoked. Unlock this device again.';

function sleep(ms: number): Promise<void> {
  return new Promise<void>((r) => setTimeout(r, ms));
}

const punchDeps: PunchDeps = {
  post: logAttendance,
  enqueue: enqueueOfflinePunch,
  isOnline: () => navigator.onLine,
  wait: sleep,
};

/** What the challenge overlay shows. `id` restarts the time bar for each attempt. */
export type ChallengeView = { id: number; challenge: Challenge; state: LivenessState | null; retry: boolean };

export type VerifiedPunchOptions = {
  videoRef: RefObject<HTMLVideoElement | null>;
  statusRef: MutableRefObject<KioskStatus>;
  runtimeRef: MutableRefObject<KioskRuntimeSettings>;
  matcherRef: MutableRefObject<faceapi.FaceMatcher | null>;
  nameByCodeRef: MutableRefObject<Map<string, string>>;
  lastActivityRef: MutableRefObject<number>;
  setStatus(s: KioskStatus): void;
  setMessage(m: string): void;
  setWorkerName(n: string): void;
  forceRePair(reason: string): void;
  refreshPendingCount(): Promise<void>;
  resumeAfter(ms: number): void;
  /** Lets the worker in front be recognised again without leaving the frame. */
  releaseHold(): void;
};

export function useVerifiedPunch(opts: VerifiedPunchOptions) {
  const optsRef = useRef(opts);
  optsRef.current = opts;
  const runRef = useRef(0);
  const [gate] = useState(createChallengeGate);
  const [view, setView] = useState<ChallengeView | null>(null);
  /** Add ?livedebug to the kiosk address to see the numbers behind each live check. */
  const [debug] = useState(() => new URLSearchParams(window.location.search).has('livedebug'));
  const [readout, setReadout] = useState<string[]>([]);

  const [lunch] = useState(createLunchMode);
  const [lunchSelected, setLunchSelected] = useState(false);
  const lunchTimerRef = useRef<ReturnType<typeof setTimeout>>(undefined);

  const chooseLunch = useCallback(
    (on: boolean) => {
      clearTimeout(lunchTimerRef.current);
      if (on) {
        lunch.select(Date.now());
        lunchTimerRef.current = setTimeout(() => setLunchSelected(false), LUNCH_SELECT_MS);
      } else {
        lunch.cancel();
      }
      setLunchSelected(on);
    },
    [lunch]
  );

  const toggleLunch = useCallback(() => {
    const on = !lunch.selected(Date.now());
    chooseLunch(on);
    if (!on) return;
    // The worker may still be in front after their last punch
    optsRef.current.releaseHold();
    optsRef.current.lastActivityRef.current = Date.now();
  }, [lunch, chooseLunch]);

  useEffect(() => () => clearTimeout(lunchTimerRef.current), []);

  const cancel = useCallback(() => {
    runRef.current += 1;
    setView(null);
    chooseLunch(false);
  }, [chooseLunch]);

  const faceSeen = useCallback(() => gate.faceSeen(Date.now()), [gate]);

  const confirmed = useCallback(
    async ({ employeeCode, distance }: { employeeCode: string; distance: number }) => {
      const o = () => optsRef.current;
      const run = ++runRef.current;
      const stale = () => run !== runRef.current;
      const show = (status: KioskStatus, message: string) => {
        o().statusRef.current = status; // at once, so the scan loop sees it
        o().setStatus(status);
        o().setMessage(message);
      };
      const fail = (message: string) => {
        setView(null);
        o().releaseHold();
        o().setWorkerName('');
        show('scan_failed', message);
        o().resumeAfter(4000);
      };
      const photo = () => (o().videoRef.current ? captureSnapshot(o().videoRef.current!) : undefined);
      const displayName = o().nameByCodeRef.current.get(employeeCode) || employeeCode;
      const eventType = lunch.take(Date.now());
      chooseLunch(false);
      const keepLunch = () => {
        if (eventType === 'lunch-break') chooseLunch(true);
      };

      const punch = async (evidence: PunchEvidence) => {
        setView(null);
        show('processing', 'Processing…');
        const outcome = await recordPunch(
          {
            employeeCode,
            eventType,
            method: 'face',
            confidence: Math.round((1 - distance) * 100),
            clientEventId: globalThis.crypto?.randomUUID?.() || `kiosk-${Date.now()}`,
            occurredAt: new Date().toISOString(),
            ...evidence,
          },
          displayName,
          { retries: o().runtimeRef.current.autoRetry, offlineMode: o().runtimeRef.current.offlineMode },
          punchDeps
        );
        if (outcome.kind === 'auth') return o().forceRePair(REVOKED);
        if (outcome.kind === 'offline' && outcome.queuedLocally) await o().refreshPendingCount();
        if (stale()) return; // slept meanwhile; the punch is still recorded or queued
        if (outcome.kind === 'failed') return fail(outcome.message);
        o().setWorkerName(outcome.workerName);
        show(
          outcome.kind,
          outcome.kind === 'duplicate'
            ? 'This scan was already recorded'
            : outcome.kind === 'offline'
              ? 'Saved on this device and waiting to sync'
              : outcome.message
        );
        o().resumeAfter(4000);
      };

      try {
        const { livenessEnabled, threshold } = o().runtimeRef.current;
        if (!livenessEnabled) {
          return await punch({ snapshot: photo(), matchDistance: distance, threshold, livenessEnabled: false });
        }

        const turn = gate.begin(employeeCode, Date.now());
        if ('wait' in turn) {
          keepLunch();
          return fail('Please wait');
        }

        const challenge = makeChallenge();
        const id = Date.now();
        setView({ id, challenge, state: null, retry: false });
        o().setWorkerName(displayName);
        show('challenge', displayName);

        const stats = debug ? createLiveStats() : null;
        let look: { t: number; ms: number; eyes?: number } | null = null;

        const result = await runChallenge(challenge, employeeCode, {
          now: () => performance.now(),
          wait: sleep,
          detectFrame: async () => {
            const t = performance.now();
            const frame = await detectLandmarks(o().videoRef.current!);
            look = { t, ms: performance.now() - t, eyes: frame.faces === 1 ? frame.eyes : undefined };
            return frame;
          },
          verify: async (quick) => {
            const t = performance.now();
            const check = await verifyFace(o().videoRef.current!, quick || o().runtimeRef.current.useTinyDetector, o().matcherRef.current!);
            stats?.check(performance.now() - t);
            return check;
          },
          cancelled: stale,
          onState: (state) => {
            o().lastActivityRef.current = Date.now();
            setView({ id, challenge, state, retry: false });
            if (stats && look) {
              stats.frame(look.t, look.ms, look.eyes, state);
              setReadout(stats.lines());
            }
          },
        });
        if (result.kind === 'cancelled') return;
        if (stats) {
          stats.end(`asked ${challenge.blinks} blinks · ${result.kind === 'failed' ? `failed ${result.reason}` : 'passed'}`);
          setReadout(stats.lines());
          console.info(`[LiveCheck]\n${stats.lines().join('\n')}`);
        }

        if (result.kind === 'passed') {
          const livenessAttempts = gate.passed(Date.now());
          return await punch({
            snapshot: photo(), livenessAttempts, matchDistance: result.distance, threshold, livenessEnabled: true,
          });
        }

        if (gate.failed(Date.now()) === 'retry') {
          setView({ id, challenge, state: null, retry: true });
          await sleep(RETRY_PAUSE_MS);
          if (stale()) return;
          setView(null);
          gate.touch(Date.now());
          keepLunch();
          o().releaseHold();
          o().lastActivityRef.current = Date.now();
          show('scanning', 'Face the camera');
          return;
        }

        const snapshot = photo();
        fail('Couldn’t confirm. Please see your supervisor');
        // Not queued when offline: the refusal is only shown on screen then
        reportLivenessFailed({ employeeCode, reason: result.reason, snapshot, occurredAt: new Date().toISOString() }).catch((err) => {
          if (isAuthFailure(err)) o().forceRePair(REVOKED);
          else console.warn('[Kiosk] Could not log the failed live check', err);
        });
      } catch (err: any) {
        console.error(err);
        if (!stale()) fail(err?.message || 'Scan failed');
      }
    },
    [gate, debug, lunch, chooseLunch]
  );

  return { confirmed, cancel, faceSeen, view, readout, lunchSelected, toggleLunch };
}
