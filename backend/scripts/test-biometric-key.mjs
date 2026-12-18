/**
 * Regression: face data never falls back to the login secret or to a fixed string.
 * Without BIOMETRIC_ENCRYPTION_KEY, encrypting or decrypting must fail.
 * Run: cd backend && npm run build && node scripts/test-biometric-key.mjs
 */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { encryptBiometric, decryptBiometric } = require('../dist/utils/biometricCrypto.js');

const saved = { key: process.env.BIOMETRIC_ENCRYPTION_KEY, jwt: process.env.JWT_SECRET };
const restore = () => {
  for (const [name, value] of [['BIOMETRIC_ENCRYPTION_KEY', saved.key], ['JWT_SECRET', saved.jwt]]) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
};

try {
  delete process.env.BIOMETRIC_ENCRYPTION_KEY;
  process.env.JWT_SECRET = 'a-login-secret-that-must-not-protect-faces-1234';
  assert.throws(() => encryptBiometric('face'), /BIOMETRIC_ENCRYPTION_KEY must be set/);

  process.env.BIOMETRIC_ENCRYPTION_KEY = 'face-key-one';
  const sealed = encryptBiometric('face-data');
  assert.equal(decryptBiometric(sealed), 'face-data');

  // Rotating the login secret leaves enrolled faces readable
  process.env.JWT_SECRET = 'a-different-login-secret-after-rotation-5678';
  assert.equal(decryptBiometric(sealed), 'face-data');
} finally {
  restore();
}

console.log('biometric key checks passed');
