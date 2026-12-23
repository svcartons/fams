/** Hashing and checking passwords. Every place that stores one goes through here. */
import bcrypt from 'bcryptjs';

/** Each step up doubles the work of guessing from a stolen database. */
export const HASH_COST = 12;

export const hashPassword = (password: string): Promise<string> => bcrypt.hash(password, HASH_COST);

let nobody: Promise<string> | null = null;

/**
 * Checks a password. With no account, or one without a password, it does the same work and
 * says no, so the time taken does not tell which usernames exist.
 */
export async function passwordMatches(password: string, hash: string | null | undefined): Promise<boolean> {
  if (hash) return bcrypt.compare(password, hash);
  nobody ??= hashPassword('no account has this password');
  await bcrypt.compare(password, await nobody);
  return false;
}

/** True for a hash made when the cost was lower. */
export const needsStrongerHash = (hash: string): boolean => bcrypt.getRounds(hash) < HASH_COST;
