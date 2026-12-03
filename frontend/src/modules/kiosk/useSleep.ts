/**
 * Kiosk sleep: camera off and a dark screen until a double-tap. Holds the screen wake lock
 * while awake and for a while after sleeping; screens outside the awake states never hold it.
 */
import { useCallback, useEffect, useRef, useState, type MutableRefObject, type PointerEvent } from 'react';
import { AWAKE_STATES, isDoubleTap, type KioskStatus, type Tap } from './rules';
import { createWakeLock } from './wakeLock';

export type SleepOptions = {
  status: KioskStatus;
  statusRef: MutableRefObject<KioskStatus>;
  getScreenOffMs(): number;
  stopCamera(): void;
  /** Page: show the sleep screen (camera not ready, status sleeping, message). */
  setAsleep(): void;
  /** Page: reset match state and start scanning again. */
  setAwake(): void;
};

export function useSleep(opts: SleepOptions) {
  const optsRef = useRef(opts);
  optsRef.current = opts;
  const [wakeLock] = useState(() => createWakeLock());
  const screenOffTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastTapRef = useRef<Tap | null>(null);
  const { status, statusRef } = opts;

  const clearScreenOffTimer = useCallback(() => {
    if (screenOffTimerRef.current) clearTimeout(screenOffTimerRef.current);
    screenOffTimerRef.current = null;
  }, []);

  const holdScreen = useCallback(() => {
    void wakeLock.hold();
  }, [wakeLock]);

  /** Camera off and a dark screen until someone double-taps. */
  const goToSleep = useCallback(() => {
    const o = optsRef.current;
    o.stopCamera();
    o.statusRef.current = 'sleeping';
    o.setAsleep();
    lastTapRef.current = null;
    // Keep the display lit for a while, then let the tablet turn it off
    clearScreenOffTimer();
    const ms = o.getScreenOffMs();
    if (ms <= 0) {
      void wakeLock.release();
    } else {
      screenOffTimerRef.current = setTimeout(() => {
        screenOffTimerRef.current = null;
        void wakeLock.release();
      }, ms);
    }
  }, [clearScreenOffTimer, wakeLock]);

  const wake = useCallback(() => {
    const o = optsRef.current;
    if (o.statusRef.current !== 'sleeping') return;
    clearScreenOffTimer();
    void wakeLock.hold();
    o.statusRef.current = 'scanning';
    o.setAwake();
  }, [clearScreenOffTimer, wakeLock]);

  const onSleepTap = useCallback(
    (e: PointerEvent<HTMLDivElement>) => {
      const tap = { t: e.timeStamp, x: e.clientX, y: e.clientY };
      if (isDoubleTap(lastTapRef.current, tap)) {
        lastTapRef.current = null;
        wake();
      } else {
        lastTapRef.current = tap;
      }
    },
    [wake]
  );

  // Pairing, loading, error and empty-roster screens never keep the display on
  useEffect(() => {
    if (status === 'sleeping' || AWAKE_STATES.includes(status)) return;
    clearScreenOffTimer();
    void wakeLock.release();
  }, [status, clearScreenOffTimer, wakeLock]);

  useEffect(() => {
    const onVis = () => {
      if (document.hidden) {
        if (AWAKE_STATES.includes(statusRef.current)) goToSleep();
        return;
      }
      // Coming back never wakes the kiosk; it only re-takes the screen lock it had
      if (AWAKE_STATES.includes(statusRef.current) || (statusRef.current === 'sleeping' && screenOffTimerRef.current)) {
        void wakeLock.hold();
      }
    };
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, [goToSleep, statusRef, wakeLock]);

  // Leaving the kiosk lets the screen turn off normally again
  useEffect(
    () => () => {
      clearScreenOffTimer();
      void wakeLock.release();
    },
    [clearScreenOffTimer, wakeLock]
  );

  return { goToSleep, wake, onSleepTap, holdScreen };
}
