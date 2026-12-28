/** Owns the kiosk camera stream. A slow start that finishes after the kiosk moved on is stopped. */
import { useCallback, useRef, type MutableRefObject, type RefObject } from 'react';
import { CAMERA_STATES, type KioskStatus } from './rules';

const cameraConstraints: Record<string, MediaTrackConstraints> = {
  '480p': { width: { ideal: 640 }, height: { ideal: 480 } },
  '720p': { width: { ideal: 1280 }, height: { ideal: 720 } },
  '1080p': { width: { ideal: 1920 }, height: { ideal: 1080 } },
};

export type CameraOptions = {
  videoRef: RefObject<HTMLVideoElement | null>;
  statusRef: MutableRefObject<KioskStatus>;
  getCameraRes(): string;
  /** Runs before the camera stops on a new start (the page stops its scan loop). */
  beforeStart(): void;
  /** The stream is live and playing. */
  onStarted(): void;
  onError(message: string): void;
};

export function useCamera(opts: CameraOptions) {
  // Latest callbacks, so start/stop stay stable without capturing stale state
  const optsRef = useRef(opts);
  optsRef.current = opts;
  const streamRef = useRef<MediaStream | null>(null);
  /** Bumped whenever the camera is stopped, so a slow camera start knows it is stale. */
  const genRef = useRef(0);

  const stop = useCallback(() => {
    genRef.current += 1;
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    const video = optsRef.current.videoRef.current;
    if (video) video.srcObject = null;
  }, []);

  const start = useCallback(async () => {
    const o = optsRef.current;
    if (!navigator.mediaDevices?.getUserMedia) {
      o.onError('Camera requires HTTPS (or localhost) and browser permission.');
      return;
    }

    o.beforeStart();
    stop();
    const gen = genRef.current;
    // The kiosk may have slept, or started the camera again, while we waited
    const stale = () => gen !== genRef.current || !CAMERA_STATES.includes(o.statusRef.current);

    try {
      const constraints = cameraConstraints[o.getCameraRes()] || cameraConstraints['720p'];
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'user', ...constraints },
      });
      if (stale()) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      streamRef.current = stream;
      stream.getVideoTracks()[0]?.addEventListener('ended', () => {
        if (streamRef.current !== stream) return;
        stop();
        optsRef.current.beforeStart();
        optsRef.current.onError('Camera disconnected. Reconnect and retry, or request supervisor review.');
      }, { once: true });
      const video = o.videoRef.current;
      if (video) {
        video.srcObject = stream;
        await video.play();
      }
      if (stale()) return; // whoever made it stale already stopped streamRef
      optsRef.current.onStarted();
    } catch (err) {
      if (stale()) return;
      stop();
      console.error(err);
      optsRef.current.onError('Camera access denied. Allow camera permission and retry.');
    }
  }, [stop]);

  const hasStream = useCallback(() => !!streamRef.current, []);

  return { start, stop, hasStream };
}
