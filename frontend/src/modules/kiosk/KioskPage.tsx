import { useCallback, useEffect, useRef, useState } from 'react';
import * as faceapi from 'face-api.js';
import {
  getFaceDescriptors,
  getSettings,
  bulkSyncAttendance,
  type SystemSettings,
} from './api';
import {
  bootstrapKioskToken,
  ensureKioskToken,
  clearStoredKioskToken,
} from './token';
import {
  getPendingCount,
  getQueuedEvents,
  removeQueuedByClientEventIds,
} from './offlineQueue';
import {
  CAMERA_STATES,
  isAuthFailure,
  type KioskStatus,
} from './rules';
import { defaultRuntime, parseRuntimeSettings, type KioskRuntimeSettings } from './settings';
import { syncQueue } from './punch';
import { buildMatcher, loadModels, type RosterEntry } from './faceEngine';
import { useCamera } from './useCamera';
import { useSleep } from './useSleep';
import { useScanLoop } from './useScanLoop';
import { KioskChrome } from './components/KioskChrome';
import { PairingScreen } from './components/PairingScreen';
import { StatusScreen } from './components/StatusScreen';
import { LiveStage } from './components/LiveStage';

const FACE_REFRESH_MS = 7 * 60 * 1000;
const QUEUE_SYNC_POLL_MS = 45_000;

function formatClock(d: Date) {
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

export function KioskPage() {
  const videoRef = useRef<HTMLVideoElement>(null);
  const lastActivityRef = useRef(Date.now());
  const runtimeRef = useRef<KioskRuntimeSettings>(defaultRuntime);
  const faceMatcherRef = useRef<faceapi.FaceMatcher | null>(null);
  const nameByCodeRef = useRef<Map<string, string>>(new Map());
  const resetTimersRef = useRef<ReturnType<typeof setTimeout>[]>([]);
  const statusRef = useRef<KioskStatus>('loading');
  const initStartedRef = useRef(false);

  const [status, setStatus] = useState<KioskStatus>('loading');
  const [message, setMessage] = useState('Loading…');
  const [workerName, setWorkerName] = useState('');
  const [online, setOnline] = useState(navigator.onLine);
  const [pendingCount, setPendingCount] = useState(0);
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

  const scheduleReset = useCallback((fn: () => void, ms: number) => {
    const id = setTimeout(fn, ms);
    resetTimersRef.current.push(id);
  }, []);

  useEffect(
    () => () => {
      resetTimersRef.current.forEach(clearTimeout);
      resetTimersRef.current = [];
    },
    []
  );

  const refreshPendingCount = useCallback(async () => {
    try {
      setPendingCount(await getPendingCount());
    } catch {
      /* ignore */
    }
  }, []);

  const scan = useScanLoop({
    videoRef,
    statusRef,
    runtimeRef,
    matcherRef: faceMatcherRef,
    nameByCodeRef,
    lastActivityRef,
    setStatus,
    setMessage,
    setWorkerName,
    goToSleep: () => goToSleep(),
    forceRePair: (reason) => forceRePair(reason),
    refreshPendingCount,
    resumeAfter: (ms) => resumeAfter(ms),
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
      setStatus('error');
      setMessage(message);
    },
  });

  const stopCameraAndScan = useCallback(() => {
    stopScanLoop();
    camera.stop();
  }, [stopScanLoop, camera.stop]);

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
        if (!['success', 'offline', 'duplicate', 'multiface', 'scan_failed'].includes(statusRef.current)) return;
        setStatus('scanning');
        setMessage('Face the camera');
      }, ms);
    },
    [scheduleReset]
  );

  const applyRoster = useCallback((descriptors: RosterEntry[], threshold: number) => {
    const { matcher, names } = buildMatcher(descriptors, threshold);
    faceMatcherRef.current = matcher;
    nameByCodeRef.current = names;
  }, []);

  const syncOfflineQueue = useCallback(async () => {
    const outcome = await syncQueue({
      getQueued: getQueuedEvents,
      bulkSync: bulkSyncAttendance,
      remove: removeQueuedByClientEventIds,
      isOnline: () => navigator.onLine,
    });
    if ('auth' in outcome) {
      forceRePair('Kiosk token was regenerated or revoked. Unlock this device again.');
    } else if ('removed' in outcome) {
      await refreshPendingCount();
    }
  }, [forceRePair, refreshPendingCount]);

  const startScanner = useCallback(async () => {
    setStatus('loading');
    setMessage('Starting scanner…');
    setPairError(null);

    try {
      let settings: Partial<SystemSettings>;
      try {
        settings = await getSettings();
      } catch (err) {
        if (isAuthFailure(err)) {
          forceRePair('Kiosk token was regenerated or revoked. Unlock this device again.');
          return;
        }
        settings = { ai_threshold: '0.55', ai_multiface_alert: 'true' };
      }

      ensureKioskToken(settings.sec_kiosk_token);
      const rt = parseRuntimeSettings(settings);
      setRuntime(rt);
      runtimeRef.current = rt;

      await loadModels(rt.useTinyDetector);

      let descriptors: Array<{ employeeCode: string; name: string; descriptor: number[] }>;
      try {
        descriptors = await getFaceDescriptors();
      } catch (err) {
        if (isAuthFailure(err)) {
          forceRePair('Kiosk token was regenerated or revoked. Unlock this device again.');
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
      setStatus('error');
      setMessage(err instanceof Error ? err.message : 'Could not start scanner. Check network and model files.');
    }
  }, [applyRoster, forceRePair, refreshPendingCount, syncOfflineQueue]);

  useEffect(() => {
    if (initStartedRef.current) return;
    initStartedRef.current = true;

    const initialize = async () => {
      try {
        if (ensureKioskToken()) {
          await startScanner();
          return;
        }
        const boot = await bootstrapKioskToken();
        if (boot.ok) {
          await startScanner();
          return;
        }
        setStatus('pairing');
        setMessage('An administrator must unlock this device');
        if (boot.reason === 'forbidden') {
          setPairError(
            'This device is not on the factory LAN. An administrator must unlock it with Google once.'
          );
        } else if (boot.reason === 'network') {
          setPairError('Could not reach the server to auto-pair. Check network, then unlock with Google.');
        }
      } catch (err) {
        console.error(err);
        setStatus('pairing');
        setMessage('An administrator must unlock this device');
        setPairError(err instanceof Error ? err.message : 'Could not pair this kiosk');
      }
    };
    void initialize();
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

  useEffect(() => {
    const onOnline = () => {
      setOnline(true);
      if (runtimeRef.current.offlineMode) void syncOfflineQueue();
    };
    const onOffline = () => setOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, [syncOfflineQueue]);

  // Periodic face roster refresh
  useEffect(() => {
    if (!['scanning', 'sleeping', 'processing', 'success', 'offline', 'duplicate', 'multiface', 'scan_failed'].includes(status)) {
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
          forceRePair('Kiosk token was regenerated or revoked. Unlock this device again.');
        }
      }
    }, FACE_REFRESH_MS);
    return () => clearInterval(id);
  }, [status, applyRoster, forceRePair, stopCameraAndScan]);

  // Periodic offline sync while active
  useEffect(() => {
    if (!runtime.offlineMode) return;
    if (!['scanning', 'sleeping', 'processing', 'success', 'offline', 'duplicate', 'scan_failed'].includes(status)) return;
    const id = setInterval(() => {
      void syncOfflineQueue();
    }, QUEUE_SYNC_POLL_MS);
    return () => clearInterval(id);
  }, [runtime.offlineMode, status, syncOfflineQueue]);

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

  const chrome = <KioskChrome clock={clock} online={online} pendingCount={pendingCount} />;

  if (status === 'pairing') {
    return <PairingScreen pairError={pairError} setPairError={setPairError} onPaired={startScanner} />;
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
      onSleepTap={onSleepTap}
      onWake={wake}
    />
  );
}
