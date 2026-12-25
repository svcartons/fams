// Which backup files are kept, and which downloads count as whole.
import assert from 'node:assert/strict';
import { daysSince, fileName, isWhole, KEEP, toDelete } from '../src/modules/backup/rules.ts';

// 25 December 11 pm UTC is already the 26th in India
assert.equal(fileName(4, new Date('2026-12-25T23:00:00Z')), 'FAMS-backup-4-2026-12-26.famsbackup');

const day = (n) => new Date(Date.UTC(2026, 10, 1 + n, 6));
const own = Array.from({ length: 34 }, (_, n) => fileName(4, day(n)));
const others = ['photo.jpg', 'salary.xlsx', fileName(41, day(0)), 'FAMS-backup-4-2026-01-01.famsbackup.crswap', 'copy of FAMS-backup-4-2026-01-01.famsbackup'];
assert.deepEqual(toDelete([...others, ...own], 4).sort(), own.slice(0, 34 - KEEP), 'only its own oldest files');
assert.deepEqual(toDelete(own.slice(0, KEEP), 4), []);

const bytes = (s) => new TextEncoder().encode(s);
assert.ok(isWhole(bytes('FAMSBAK1 data FAMSEND1')));
assert.ok(!isWhole(bytes('FAMSBAK1 data')), 'cut short');
assert.ok(!isWhole(bytes('<html>an error page FAMSEND1')));
assert.ok(!isWhole(new Uint8Array()));

assert.equal(daysSince(null, day(0)), null);
assert.equal(daysSince(day(0).toISOString(), day(4)), 4);
console.log('backup folder: ok');
