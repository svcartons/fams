/** Consent, age and ID: what may be recorded. No database access. */
import { isRealDate } from '../../utils/holidays';

export const ID_TYPES = { aadhaar: 'Aadhaar', voter: 'Voter ID', driving: 'Driving licence', other: 'Other ID' } as const;
export type IdType = keyof typeof ID_TYPES;
/** Only what was sent. A part left out stays as it was. */
export type CheckInput = { agreedOn?: string; adult?: true; idType?: IdType };

export function readCheck(body: unknown, today: string): { ok: true; value: CheckInput } | { ok: false; error: string } {
  const b = (body ?? {}) as Record<string, unknown>;
  const bad = (error: string) => ({ ok: false as const, error });
  const value: CheckInput = {};
  if (b.adult === true) value.adult = true;
  if (b.agreedOn != null) {
    if (!isRealDate(b.agreedOn)) return bad('Pick the date the worker agreed');
    if (b.agreedOn > today) return bad('The date the worker agreed cannot be in the future');
    if (b.agreedOn < '2020-01-01') return bad('Check the year the worker agreed');
    if (!value.adult) return bad('Confirm that the worker is 18 or older');
    value.agreedOn = b.agreedOn;
  }
  if (b.idType != null) {
    if (typeof b.idType !== 'string' || !Object.keys(ID_TYPES).includes(b.idType)) return bad('Pick the type of ID');
    if (b.idMatches !== true) return bad('Confirm that the name and photo on the ID match the worker');
    value.idType = b.idType as IdType;
  }
  if (!Object.keys(value).length) return bad('Nothing to save');
  return { ok: true, value };
}

export const describe = (v: CheckInput): string => [
  v.agreedOn && `agreed to face scanning on ${v.agreedOn}`,
  v.adult && '18 or older',
  v.idType && `ID checked (${ID_TYPES[v.idType]}), name and photo match`,
].filter(Boolean).join('; ');
