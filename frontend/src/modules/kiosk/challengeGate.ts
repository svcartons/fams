/** How many times a worker may fail the live check, and how long a refused worker waits. */
export const MAX_ATTEMPTS = 3;
export const REFUSED_WAIT_MS = 30_000;
/** The count of failures restarts once the face has been gone this long. */
export const GONE_RESET_MS = 3000;
/** A pass this soon after a failure is reported as a retry, so it is reviewed. */
export const FAILURE_MEMORY_MS = 10 * 60_000;

export function createChallengeGate() {
  let worker = '';
  let failures = 0;
  let lastSeen = 0;
  const refusedUntil = new Map<string, number>();
  const lastFailure = new Map<string, number>();

  return {
    begin(employeeCode: string, now: number): { attempt: number } | { wait: true } {
      if (now < (refusedUntil.get(employeeCode) ?? -Infinity)) return { wait: true };
      if (employeeCode !== worker || now - lastSeen > GONE_RESET_MS) failures = 0;
      worker = employeeCode;
      lastSeen = now;
      return { attempt: failures + 1 };
    },
    /** Any face seen while scanning. */
    faceSeen(now: number) {
      if (now - lastSeen > GONE_RESET_MS) failures = 0;
      lastSeen = now;
    },
    /** Scanning resumes after a pause, which must not count as the face being gone. */
    touch(now: number) {
      lastSeen = now;
    },
    failed(now: number): 'retry' | 'refused' {
      failures += 1;
      lastSeen = now;
      lastFailure.set(worker, now);
      if (failures < MAX_ATTEMPTS) return 'retry';
      failures = 0;
      refusedUntil.set(worker, now + REFUSED_WAIT_MS);
      return 'refused';
    },
    /** Returns the attempt number to report with the punch. */
    passed(now: number): number {
      const attempt = failures + 1;
      failures = 0;
      const recent = now - (lastFailure.get(worker) ?? -Infinity) < FAILURE_MEMORY_MS;
      return recent ? Math.max(attempt, 2) : attempt;
    },
  };
}
