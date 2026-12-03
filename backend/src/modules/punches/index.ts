/** Public API of the punches module. Other code imports it only from here. */
export { default as punchRoutes } from './routes';
export { findRecentPunch, liveStatus, logPunch, syncPunches, type PunchActor } from './service';
export { AUTO_PUNCH_COOLDOWN_MS, resolveAutoPunch } from './punchRules';
export { computeWorkDate, resolveAutoEventType, statusFromTodayEvents, workDateToUtcRange, type AttendanceEventLite } from './workDate';
export { clearWorkDateCache, getTodayWorkDate, getWorkDateForTimestamp, useMidnightRollover } from './rollover';
export { AlertLimiter, reviewFields, reviewReasons, validSnapshot } from './rules';
export { deleteWorkerPhotos, savePunchPhoto } from './photos';
export { recordRefusedPunch } from './refusals';
export { checkMissedPunches, enforceSnapshotRetention } from './jobs';
