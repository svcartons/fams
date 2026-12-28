// What may be recorded about consent, age and ID.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const { readCheck, describe } = createRequire(import.meta.url)('../dist/modules/workerChecks/rules.js');

const today = '2026-12-27';
const read = (body) => readCheck(body, today);
const refused = (body, why) => { const r = read(body); assert.equal(r.ok, false, JSON.stringify(body)); assert.match(r.error, why); };

assert.deepEqual(read({ agreedOn: today, adult: true }).value, { adult: true, agreedOn: today });
assert.deepEqual(read({ idType: 'voter', idMatches: true }).value, { idType: 'voter' }, 'an ID check alone, for someone who says no to the scan');
refused({ agreedOn: today }, /18 or older/);
refused({ agreedOn: today, adult: 'true' }, /18 or older/);
refused({ agreedOn: '2026-12-28', adult: true }, /future/);
refused({ agreedOn: '2026-02-30', adult: true }, /date/);
refused({ agreedOn: '0026-12-27', adult: true }, /year/);
refused({ idType: 'voter' }, /match/);
refused({ idType: 'pan', idMatches: true }, /type of ID/);
refused({ idType: 'toString', idMatches: true }, /type of ID/);
for (const nothing of [null, {}, [], 'x', { adult: false }, { idNumber: '1234 5678 9012' }]) refused(nothing, /Nothing/);
// Anything extra is dropped, so an ID number cannot be stored by sending one
assert.deepEqual(read({ adult: true, idNumber: '1234', dateOfBirth: '1990-01-01' }).value, { adult: true });
assert.equal(describe({ agreedOn: today, adult: true, idType: 'aadhaar' }), 'agreed to face scanning on 2026-12-27; 18 or older; ID checked (Aadhaar), name and photo match');
console.log('worker checks: ok');
