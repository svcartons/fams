/** Names and checks for the backup files on the company's computer. No browser access. */
export const KEEP = 30;
export const LATE_AFTER_DAYS = 3;

const START = 'FAMSBAK1';
const END = 'FAMSEND1';

/** The day in India, whatever clock zone the computer is set to. */
export const indiaDay = (now: Date): string => now.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });

export const fileName = (company: number, now: Date): string => `FAMS-backup-${company}-${indiaDay(now)}.famsbackup`;

/** This company's oldest files past the newest 30. Any other file in the folder is never touched. */
export function toDelete(names: string[], company: number): string[] {
  const own = new RegExp(`^FAMS-backup-${company}-\\d{4}-\\d{2}-\\d{2}\\.famsbackup$`);
  return names.filter((n) => own.test(n)).sort().reverse().slice(KEEP);
}

/** A download that broke off halfway has no end mark, and must not count as a backup. */
export function isWhole(file: Uint8Array): boolean {
  const text = (part: Uint8Array) => String.fromCharCode(...part);
  return file.length > START.length + END.length && text(file.subarray(0, START.length)) === START && text(file.subarray(-END.length)) === END;
}

/** Whole days since the last backup, or null when there has never been one. */
export const daysSince = (last: string | null, now: Date): number | null =>
  last ? Math.floor((now.getTime() - new Date(last).getTime()) / 86_400_000) : null;
