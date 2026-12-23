/** Public API of the kiosk module. Other code imports the kiosk only from here. */
export { KioskPage as KioskMode } from './KioskPage';
export { clampThreshold } from './rules';
/** The face and live check, also used when a worker agrees to an advance on the owner's phone. */
export { buildMatcher, captureSnapshot, detectLandmarks, loadModels, verifyFace } from './faceEngine';
export { makeChallenge } from './liveness';
export { runChallenge } from './runChallenge';
export { parseRuntimeSettings } from './settings';
export { ChallengeOverlay } from './components/ChallengeOverlay';
export { useVoice } from './useVoice';
export type { ChallengeView } from './useVerifiedPunch';
