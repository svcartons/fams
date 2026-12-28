/** Render the actual review card to verify the actions a supervisor sees. */
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createElement } from 'react';
import { StaticRouter } from 'react-router';
import { renderToStaticMarkup } from 'react-dom/server';
import { build } from 'esbuild';

const dir = mkdtempSync(join(process.cwd(), 'node_modules', '.review-card-'));
try {
  const output = join(dir, 'card.mjs');
  await build({ entryPoints: ['src/modules/review/pages/PunchReview.tsx'], outfile: output,
    bundle: true, platform: 'node', format: 'esm', packages: 'external', jsx: 'automatic', logLevel: 'silent' });
  const { PendingCard } = await import(pathToFileURL(output).href);
  const base = {
    eventId: 'p1', workerId: 'w1', workerName: 'Worker', employeeCode: 'W1',
    eventType: 'checked-in', timestamp: '2026-12-01T04:30:00.000Z', device: null,
    reasons: ['no_checkout'], snapshotId: null, missingCheckout: true,
    checkoutPending: false, shiftEndsAt: null, monthClosed: false,
  };
  const show = punch => renderToStaticMarkup(createElement(StaticRouter, { location: '/review' },
    createElement(PendingCard, { punch, busy: false, canApply: true, error: null,
      onAccept() {}, onReject() {}, onCheckout() {} })));
  const open = show(base);
  assert.match(open, /Save check-out/);
  assert.doesNotMatch(open, /> Accept</);
  assert.match(open, /Reject check-in/);

  const closedMissing = show({ ...base, monthClosed: true });
  assert.match(closedMissing, /> Accept</);
  assert.doesNotMatch(closedMissing, /Save check-out|Send for approval|Reject check-in/);
  assert.match(closedMissing, /does not add pay/);

  const late = show({ ...base, missingCheckout: false, reasons: ['month_closed'], monthClosed: true });
  assert.match(late, /Arrived after payroll was finalized/);
  assert.match(late, /> Accept</);
  assert.match(late, /> Reject</);
  assert.match(late, /does not add pay/);

  const olderClosed = show({ ...base, missingCheckout: false, reasons: ['borderline'], monthClosed: true });
  assert.match(olderClosed, /> Accept</);
  assert.doesNotMatch(olderClosed, /> Reject</);
  console.log('review screen actions passed');
} finally {
  rmSync(dir, { recursive: true, force: true });
}
