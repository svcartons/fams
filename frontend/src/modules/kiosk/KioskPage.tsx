import { useCallback, useEffect, useRef, useState } from 'react';
import * as faceapi from 'face-api.js';
import {
  getFaceDescriptors,
  getSettings,
  type SystemSettings,
} from './api';
import {
  bootstrapKioskToken,
  ensureKioskToken,
  clearStoredKioskToken,
} from './token';
import {
  CAMERA_STATES,
  isAuthFailure,
  type KioskStatus,
} from './rules';
import { defaultRuntime, parseRuntimeSettings, type KioskRuntimeSettings } from './settings';
import { buildMatcher, loadModels, type RosterEntry } from './faceEngine';
import { reportError } from '../../app/utils/report';
import { useCamera } from './useCamera';
import { useSleep } from './useSleep';
import { useScanLoop } from './useScanLoop';
import { useVerifiedPunch } from './useVerifiedPunch';
import { useOfflineSync } from './useOfflineSync';
import { useDeviceHealth } from './useDeviceHealth';
import { KioskChrome } from './components/KioskChrome';
import { PairingScreen } from './components/PairingScreen';
import { StatusScreen } from './components/StatusScreen';
import { LiveStage } from './components/LiveStage';
import { FestivalQuestion } from './components/FestivalQuestion';
import { useFestivalQuestion } from './useFestivalQuestion';

const FACE_REFRESH_MS = 7 * 60 * 1000;
const REVOKED = 'Kiosk token was regenerated or revoked. Unlock this device again.';

function formatClock(d: Date) {
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

export function KioskPage() {
  const videoRef = useRef<HTMLVideoElement>(null);
  const lastActivityRef = useRef(Date.now());
  const runtimeRef = useRef<KioskRuntimeSettings>(defaultRuntime);
  const faceMatcherRef = useRef<faceapi.FaceMatcher | null>(null);
  const nameByCodeRef = useRef<Map<string, string>>(new Map());
  const resetTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const startupRetryRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pairRetryRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pairingResolvedRef = useRef(false);
  const startScannerRef = useRef<() => Promise<void>>(async () => {});
  const statusRef = useRef<KioskStatus>('loading');
  const initStartedRef = useRef(false);

  const [status, setStatus] = useState<KioskStatus>('loading');
  const [message, setMessage] = useState('Loading…');
  const [workerName, setWorkerName] = useState('');
  const [clock, setClock] = useState(() => formatClock(new Date()));
  const [pairError, setPairError] = useState<string | null>(null);
  const [runtime, setRuntime] = useState<KioskRuntimeSettings>(defaultRuntime);
  const [cameraReady, setCameraReady] = useState(false);

  useEffect(() => {
    statusRef.current = status;
  }, [status]);

  useEffect(() => {
    runtimeRef.current = runtime;
  }, [runtime]);

  /** Only the newest reset runs, so one worker's timer never cuts the next one's screen short. */
  const scheduleReset = useCallback((fn: () => void, ms: number) => {
    if (resetTimerRef.current) clearTimeout(resetTimerRef.current);
    resetTimerRef.current = setTimeout(fn, ms);
  }, []);

  useEffect(
    () => () => {
      if (resetTimerRef.current) clearTimeout(resetTimerRef.current);
      if (startupRetryRef.current) clearTimeout(startupRetryRef.current);
      if (pairRetryRef.current) clearTimeout(pairRetryRef.current);
    },
    []
  );

  const { online, queueError, syncProblem, checkedQueue, pendingCount, heldCount, rejected, refreshPendingCount, sync: syncOfflineQueue } = useOfflineSync({
    // Previously saved punches must sync even while settings or the scanner are unavailable.
    enabled: true,
    polling: ['error', 'empty_roster', 'scanning', 'challenge', 'sleeping', 'processing', 'success', 'question', 'offline', 'duplicate', 'scan_failed'].includes(status),
    onAuthFailure: () => forceRePair(REVOKED),
  });
  useDeviceHealth({ online, pendingQueueSize: pendingCount, syncProblem: syncProblem || queueError });

  const punch = useVerifiedPunch({
    videoRef,
    statusRef,
    runtimeRef,
    matcherRef: faceMatcherRef,
    nameByCodeRef,
    lastActivityRef,
    setStatus,
    setMessage,
    setWorkerName,
    forceRePair: (reason) => forceRePair(reason),
    refreshPendingCount,
    resumeAfter: (ms) => resumeAfter(ms),
    onCheckedIn: (employeeCode) => festival.checkedIn(employeeCode),
    releaseHold: () => scan.resetHold(),
  });

  const scan = useScanLoop({
    videoRef,
    statusRef,
    runtimeRef,
    matcherRef: faceMatcherRef,
    lastActivityRef,
    setStatus,
    setMessage,
    goToSleep: () => goToSleep(),
    resumeAfter: (ms) => resumeAfter(ms),
    onFaceSeen: punch.faceSeen,
    onConfirmed: punch.confirmed,
  });
  const stopScanLoop = scan.stop;
  const startScanLoop = scan.start;

  const camera = useCamera({
    videoRef,
    statusRef,
    getCameraRes: () => runtimeRef.current.cameraRes,
    beforeStart: stopScanLoop,
    onStarted: () => {
      lastActivityRef.current = Date.now();
      setMessage('Face the camera');
      startScanLoop();
    },
    onError: (message) => {
      reportError(new Error(message));
      setStatus('error');
      setMessage(message);
    },
  });

  const stopCameraAndScan = useCallback(() => {
    stopScanLoop();
    punch.cancel();
    camera.stop();
  }, [stopScanLoop, punch.cancel, camera.stop]);

  const forceRePair = useCallback(
    (reason: string) => {
      clearStoredKioskToken();
      stopCameraAndScan();
      setCameraReady(false);
      setStatus('pairing');
      setMessage('An administrator must unlock this device');
      setPairError(reason);
    },
    [stopCameraAndScan]
  );

  const { goToSleep, wake, onSleepTap, holdScreen } = useSleep({
    status,
    statusRef,
    getScreenOffMs: () => runtimeRef.current.screenOffMs,
    stopCamera: stopCameraAndScan,
    setAsleep: () => {
      setCameraReady(false);
      setStatus('sleeping');
      setMessage('Double-tap to start');
    },
    setAwake: () => {
      lastActivityRef.current = Date.now();
      scan.resetHold();
      setStatus('scanning');
      setMessage('Starting camera…');
      setCameraReady(true);
    },
  });

  /** Dismiss a result overlay, unless the kiosk has since moved on. */
  const resumeAfter = useCallback(
    (ms: number) => {
      scheduleReset(() => {
        if (!['success', 'question', 'offline', 'duplicate', 'multiface', 'scan_failed'].includes(statusRef.current)) return;
        setStatus('scanning');
        setMessage('Face the camera');
      }, ms);
    },
    [scheduleReset]
  );

  const festival = useFestivalQuestion({ statusRef, lastActivityRef, setStatus, setMessage, resumeAfter });

  const applyRoster = useCallback((descriptors: RosterEntry[], threshold: number) => {
    const { matcher, names } = buildMatcher(descriptors, threshold);
    faceMatcherRef.current = matcher;
    nameByCodeRef.current = names;
  }, []);

  const startScanner = useCallback(async () => {
    if (startupRetryRef.current) clearTimeout(startupRetryRef.current);
    setStatus('loading');
    setMessage('Starting scanner…');
    setPairError(null);

    try {
      let settings: Partial<SystemSettings>;
      try {
        settings = await getSettings();
        if (settings.kiosk_offline_mode === 'true') void navigator.storage?.persist?.().catch(() => false);
      } catch (err) {
        if (isAuthFailure(err)) {
          forceRePair(REVOKED);
          return;
        }
        await refreshPendingCount();
        throw new Error('Scanner settings unavailable. Ask a supervisor to use New correction while the scanner reconnects.');
      }

      ensureKioskToken(settings.sec_kiosk_token);
      const rt = parseRuntimeSettings(settings);
      setRuntime(rt);
      runtimeRef.current = rt;

      await loadModels(rt.useTinyDetector, rt.livenessEnabled);

      let descriptors: Array<{ employeeCode: string; name: string; descriptor: number[] }>;
      try {
        descriptors = await getFaceDescriptors();
      } catch (err) {
        if (isAuthFailure(err)) {
          forceRePair(REVOKED);
          return;
        }
        throw err;
      }

      if (descriptors.length === 0) {
        faceMatcherRef.current = null;
        setStatus('empty_roster');
        setMessage('No enrolled faces yet. Ask an admin to register workers, then retry.');
        return;
      }

      applyRoster(descriptors, rt.threshold);
      await refreshPendingCount();
      if (rt.offlineMode) void syncOfflineQueue();

      lastActivityRef.current = Date.now();
      holdScreen();
      setStatus('scanning');
      setMessage('Face the camera');
      setCameraReady(true);
    } catch (err) {
      console.error(err);
      reportError(err instanceof Error ? new Error(err.message) : err);
      setStatus('error');
      setMessage(`${err instanceof Error ? err.message : 'Could not start scanner.'} Retrying automatically…`);
      startupRetryRef.current = setTimeout(() => void startScannerRef.current(), 5_000);
    }
  }, [applyRoster, forceRePair, refreshPendingCount, syncOfflineQueue]);
  startScannerRef.current = startScanner;

  const pairedByAdmin = useCallback(async () => {
    pairingResolvedRef.current = true;
    if (pairRetryRef.current) clearTimeout(pairRetryRef.current);
    pairRetryRef.current = null;
    await startScanner();
  }, [startScanner]);

  const adminUnlockStarted = useCallback(() => {
    pairingResolvedRef.current = true;
    if (pairRetryRef.current) clearTimeout(pairRetryRef.current);
    pairRetryRef.current = null;
  }, []);

  useEffect(() => {
    if (initStartedRef.current) return;
    initStartedRef.current = true;
    let cancelled = false;

    const initialize = async () => {
      if (cancelled || pairingResolvedRef.current) return;
      try {
        if (ensureKioskToken()) {
          pairingResolvedRef.current = true;
          await startScanner();
          return;
        }
        const boot = await bootstrapKioskToken();
        if (cancelled || pairingResolvedRef.current) return;
        if (boot.ok) {
          pairingResolvedRef.current = true;
          await startScanner();
          return;
        }
        setStatus('pairing');
        setMessage('An administrator must unlock this device');
        if (boot.reason === 'forbidden') {
          setPairError('An administrator must sign in once to set up this device.');
        } else if (boot.reason === 'network') {
          setPairError('Could not reach the server to auto-pair. Check network, then unlock with Google.');
        }
        if (boot.reason !== 'forbidden' && !cancelled) pairRetryRef.current = setTimeout(() => void initialize(), 5_000);
      } catch (err) {
        if (cancelled || pairingResolvedRef.current) return;
        console.error(err);
        setStatus('pairing');
        setMessage('An administrator must unlock this device');
        setPairError(err instanceof Error ? err.message : 'Could not pair this kiosk');
      }
    };
    void initialize();
    return () => { cancelled = true; if (pairRetryRef.current) clearTimeout(pairRetryRef.current); pairRetryRef.current = null; };
  }, [startScanner]);

  // Own the camera while scanning or showing a result over the video
  useEffect(() => {
    const needsCamera = CAMERA_STATES.includes(status);
    if (!needsCamera || !cameraReady) return;

    if (!camera.hasStream()) {
      void camera.start();
    } else if (!scan.isActive() && status === 'scanning') {
      startScanLoop();
    }
  }, [status, cameraReady, camera.start, camera.hasStream, startScanLoop, scan.isActive]);

  // Periodic face roster refresh
  useEffect(() => {
    if (!['scanning', 'challenge', 'sleeping', 'processing', 'success', 'question', 'offline', 'duplicate', 'multiface', 'scan_failed'].includes(status)) {
      return;
    }
    const id = setInterval(async () => {
      try {
        const descriptors = await getFaceDescriptors();
        if (descriptors.length === 0) {
          stopCameraAndScan();
          setCameraReady(false);
          setStatus('empty_roster');
          setMessage('No enrolled faces yet. Ask an admin to register workers, then retry.');
          return;
        }
        applyRoster(descriptors, runtimeRef.current.threshold);
      } catch (err) {
        if (isAuthFailure(err)) {
          forceRePair(REVOKED);
        }
      }
    }, FACE_REFRESH_MS);
    return () => clearInterval(id);
  }, [status, applyRoster, forceRePair, stopCameraAndScan]);

  useEffect(() => {
    const id = setInterval(() => setClock(formatClock(new Date())), 1000);
    return () => clearInterval(id);
  }, []);

  useEffect(
    () => () => {
      stopCameraAndScan();
    },
    [stopCameraAndScan]
  );

  const chrome = <KioskChrome clock={clock} online={online} queueError={queueError} onChecked={checkedQueue} pendingCount={pendingCount} heldCount={heldCount} rejected={rejected} />;

  if (status === 'pairing') {
    return <PairingScreen pairError={pairError} setPairError={setPairError} onUnlockStarted={adminUnlockStarted} onPaired={pairedByAdmin} />;
  }

  if (status === 'loading' || status === 'error' || status === 'empty_roster') {
    return (
      <StatusScreen
        kind={status}
        chrome={chrome}
        message={message}
        hasDeviceToken={status === 'error' && ensureKioskToken()}
        onRetry={() => void startScanner()}
        onUnlock={() => {
          setStatus('pairing');
          setMessage('An administrator must unlock this device');
        }}
      />
    );
  }

  return (
    <LiveStage
      ref={videoRef}
      chrome={chrome}
      status={status}
      message={message}
      workerName={workerName}
      clock={clock}
      challenge={punch.view}
      photoRetentionDays={runtime.photoRetentionDays}
      readout={punch.readout}
      onSleepTap={onSleepTap}
      onWake={wake}
      onChangeAnswer={festival.answered ? festival.open : undefined}
      question={
        status === 'question' && festival.question ? (
          <FestivalQuestion key={festival.question.employeeCode} workerName={workerName} question={festival.question} onDone={festival.done} />
        ) : null
      }
    />
  );
}
