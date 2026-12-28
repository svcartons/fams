import type { DeviceHealthRecord } from '../../api/client';

export type DeviceHealthStatus = 'healthy' | 'waiting' | 'sync_problem' | 'not_reporting';

/** Server timestamps decide whether a kiosk has gone quiet, regardless of viewer time zone. */
export function deviceHealthStatus(device: DeviceHealthRecord, checkedAt: string): DeviceHealthStatus {
  const last = device.lastSeenAt ? Date.parse(device.lastSeenAt) : NaN;
  const checked = Date.parse(checkedAt);
  if (!Number.isFinite(last) || !Number.isFinite(checked) || checked - last > 3 * 60_000) return 'not_reporting';
  if (device.networkQuality === 'sync_error') return 'sync_problem';
  if (device.pendingQueueSize > 0) return 'waiting';
  return 'healthy';
}
