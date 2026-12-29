import assert from 'node:assert/strict';
import { deviceHealthStatus, formatDeviceLastSeen } from '../src/modules/kiosk/deviceHealthStatus.ts';

const checkedAt = '2026-12-28T06:00:00.000Z';
const healthy = { id: 'one', name: 'Gate', lastSeenAt: '2026-12-28T05:59:00.000Z', pendingQueueSize: 0, networkQuality: 'online' };
assert.equal(deviceHealthStatus(healthy, checkedAt), 'healthy');
assert.equal(deviceHealthStatus({ ...healthy, pendingQueueSize: 3 }, checkedAt), 'waiting');
assert.equal(deviceHealthStatus({ ...healthy, networkQuality: 'sync_error' }, checkedAt), 'sync_problem');
assert.equal(deviceHealthStatus({ ...healthy, lastSeenAt: '2026-12-28T05:55:00.000Z' }, checkedAt), 'not_reporting');
assert.equal(deviceHealthStatus({ ...healthy, lastSeenAt: null }, checkedAt), 'not_reporting');
assert.match(formatDeviceLastSeen('2026-12-29T03:30:00.000Z'), /29 Dec 2026.*9:00/);
console.log('device health status passed');
