/**
 * In-memory brute-force protection for password sign-in.
 * Failures are counted per client address and per account, so neither
 * changing address nor rotating usernames avoids the limit.
 */
type Attempt = { count: number; lockUntil: number };

/** How long to hold back the answer to a wrong guess: half a second, doubling, at most 5 seconds. */
export const guessDelayMs = (failures: number): number => Math.min(5000, 500 * 2 ** Math.max(0, failures - 1));

export class LoginLockout {
  private attempts = new Map<string, Attempt>();
  /** Guesses being checked right now, per account */
  private checking = new Map<string, number>();

  static keysFor(ip: string, username: unknown): string[] {
    const keys = [`ip:${ip}`];
    if (typeof username === 'string' && username.trim()) keys.push(`user:${username.trim().toLowerCase()}`);
    return keys;
  }

  /** Milliseconds until every key is unlocked; 0 when sign-in may proceed. */
  lockedForMs(keys: string[], now = Date.now()): number {
    return Math.max(0, ...keys.map((k) => (this.attempts.get(k)?.lockUntil ?? 0) - now));
  }

  /** Count a failure against every key. Returns the highest count after this failure. */
  recordFailure(keys: string[], maxAttempts: number, lockMs: number, now = Date.now()): number {
    let highest = 0;
    for (const key of keys) {
      const prev = this.attempts.get(key);
      // A lock that has run out starts a fresh count
      const count = prev && !(prev.lockUntil && prev.lockUntil <= now) ? prev.count + 1 : 1;
      this.attempts.set(key, { count, lockUntil: count >= maxAttempts ? now + lockMs : 0 });
      highest = Math.max(highest, count);
    }
    return highest;
  }

  /**
   * Reserve a guess before checking it. Without this, many guesses sent at the same moment
   * would all be checked before the first failure is counted. Only accounts are held, not
   * addresses: a whole factory may share one address. Call finish() when it returns true.
   */
  start(keys: string[], maxAttempts: number, now = Date.now()): boolean {
    if (this.lockedForMs(keys, now) > 0) return false;
    const accounts = keys.filter((k) => !k.startsWith('ip:'));
    for (const key of accounts) {
      const prev = this.attempts.get(key);
      const failed = prev && !(prev.lockUntil && prev.lockUntil <= now) ? prev.count : 0;
      if (failed + (this.checking.get(key) ?? 0) >= maxAttempts) return false;
    }
    for (const key of accounts) this.checking.set(key, (this.checking.get(key) ?? 0) + 1);
    return true;
  }

  finish(keys: string[]): void {
    for (const key of keys) {
      const left = (this.checking.get(key) ?? 0) - 1;
      if (left > 0) this.checking.set(key, left);
      else this.checking.delete(key);
    }
  }

  clear(keys: string[]): void {
    for (const key of keys) this.attempts.delete(key);
  }

  /** Drop every entry that is not currently locked (run periodically). */
  prune(now = Date.now()): void {
    for (const [key, a] of this.attempts) {
      if (a.lockUntil <= now) this.attempts.delete(key);
    }
  }
}
