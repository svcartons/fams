/** Work a request starts and does not wait for. A normal restart waits for it. */
import { logger } from './logger';

const running = new Set<Promise<void>>();

export function afterReply(name: string, work: () => Promise<unknown>): void {
  const job: Promise<void> = Promise.resolve()
    .then(work)
    .then(() => undefined, (err) => logger.error(`${name} failed`, { message: (err as Error)?.message }))
    .finally(() => running.delete(job));
  running.add(job);
}

/** Resolves once everything started has finished. */
export async function afterReplyDone(): Promise<void> {
  while (running.size) await Promise.all(running);
}
