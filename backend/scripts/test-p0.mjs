// These suites clear attendance. Never inherit a developer's DATABASE_URL.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { throwawayDatabase } from './lib/testDatabase.mjs';

for (const suite of ['punches', 'missed-checkout', 'punch-review', 'advances']) {
  const db = await throwawayDatabase('p0');
  const exportsDir = mkdtempSync(join(tmpdir(), 'fams-p0-'));
  try {
    const env = { ...process.env, FAMS_EXPORTS_DIR: exportsDir, DATABASE_URL: db.url, JWT_SECRET: randomUUID(),
      BIOMETRIC_ENCRYPTION_KEY: randomUUID(), NODE_ENV: 'development' };
    env.MULTI_COMPANY = 'false';
    execFileSync(process.execPath, ['scripts/e2e-' + suite + '.mjs'], { env, stdio: 'inherit' });
  } finally {
    rmSync(exportsDir, { recursive: true, force: true });
    await db.drop();
  }
}
