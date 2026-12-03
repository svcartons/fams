/**
 * In-memory brute-force protection for password sign-in.
 * Failures are counted per client address and per account, so neither
 * changing address nor rotating usernames avoids the limit.
 */
type Attempt = { count: number; lockUntil: number };

export class LoginLockout {
  private attempts = new Map<string, Attempt>();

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
