/** Backend calls the kiosk uses. They still live in the shared client; moving them here is a later step. */
export {
  getSettings,
  getFaceDescriptors,
  logAttendance,
  reportLivenessFailed,
  bulkSyncAttendance,
  kioskGooglePair,
  getGoogleClientId,
  type SystemSettings,
} from '../../api/client';
