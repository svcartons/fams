import type { IdType, Worker } from '../../api/client';

export const ID_TYPES: Record<IdType, string> = { aadhaar: 'Aadhaar', voter: 'Voter ID', driving: 'Driving licence', other: 'Other ID' };
export type Need = 'consent' | 'id';

export const mayScan = (w: Pick<Worker, 'check'>) => !!w.check?.agreedOn && w.check.adult;
/** Consent is missing only where a face is already saved; for anyone else it is asked before the scan. */
export const needs = (w: Pick<Worker, 'check' | 'hasFace'>, what: Need) =>
  what === 'consent' ? !!w.hasFace && !mayScan(w) : !w.check?.idCheckedAt;

export const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
export const shortDate = (d: string) =>
  new Date(d.length === 10 ? `${d}T00:00:00+05:30` : d).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric' });
