/** Kiosk runtime settings, read from the server's settings map. */
import { clampThreshold, screenOffDelayMs } from './rules.ts';

export type KioskRuntimeSettings = {
  threshold: number;
  scanIntervalMs: number;
  idleTimeoutSec: number;
  screenOffMs: number;
  cameraRes: string;
  offlineMode: boolean;
  useLandmarks: boolean;
  useTinyDetector: boolean;
  multifaceAlert: boolean;
  autoRetry: number;
  livenessEnabled: boolean;
  photoRetentionDays: number;
};

export const defaultRuntime: KioskRuntimeSettings = {
  threshold: 0.55,
  scanIntervalMs: 800,
  idleTimeoutSec: 30,
  screenOffMs: 5 * 60_000,
  cameraRes: '720p',
  offlineMode: false,
  useLandmarks: true,
  useTinyDetector: false,
  multifaceAlert: true,
  autoRetry: 3,
  livenessEnabled: true,
  photoRetentionDays: 60,
};

export function parseRuntimeSettings(settings: Partial<Record<string, string | undefined>>): KioskRuntimeSettings {
  return {
    threshold: clampThreshold(settings.ai_threshold),
    scanIntervalMs: Number(settings.ai_scan_interval || 800) || 800,
    idleTimeoutSec: Number(settings.kiosk_idle_timeout || 30) || 30,
    screenOffMs: screenOffDelayMs(settings.kiosk_screen_off_min),
    cameraRes: settings.kiosk_camera_res || '720p',
    offlineMode: settings.kiosk_offline_mode === 'true',
    useLandmarks: true, // always on for accurate alignment
    useTinyDetector: settings.ai_model === 'tiny_face',
    multifaceAlert: settings.ai_multiface_alert !== 'false',
    autoRetry: Math.max(0, Number(settings.ai_auto_retry || 3) || 0),
    livenessEnabled: settings.ai_liveness_enabled !== 'false',
    photoRetentionDays: Number(settings.snapshot_retention_days || 60) || 60,
  };
}
