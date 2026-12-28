/** Backend calls the kiosk uses. They still live in the shared client; moving them here is a later step. */
export {
  getSettings,
  getFaceDescriptors,
  logAttendance,
  reportLivenessFailed,
  bulkSyncAttendance,
  reportDeviceHealth,
  kioskGooglePair,
  kioskUnlock,
  getGoogleClientId,
  getFestivalQuestion,
  answerFestivalQuestion,
  type FestivalAnswer,
  type FestivalQuestion as FestivalQuestionData,
  type SystemSettings,
} from '../../api/client';
