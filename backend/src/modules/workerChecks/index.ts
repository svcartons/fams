/** Public API of the worker checks module. Other code imports it only from here. */
export { readCheck, describe } from './rules';
export { saveCheck, mayScanFace, SHOWN, CONSENT_NEEDED } from './service';
