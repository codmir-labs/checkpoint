import { setImmediate as next } from 'node:timers/promises';
import { CheckpointError } from './errors.ts';

export const stopped = (): CheckpointError => new CheckpointError('STOPPED', 'The call was stopped. Call it again: it goes on where it was.');

/**
 * Called between two pieces of work that only compute. A server can send texts that take long to look through, and until
 * the work lets go for a moment nobody hears a Ctrl-C. Behind a stop the work has `graceMs` to finish what it holds.
 */
export function makeBreath(signal: AbortSignal | undefined, graceMs = 0): () => Promise<void> {
  let heard: number | undefined;
  return async () => {
    await next();
    if (!signal?.aborted) return;
    heard ??= performance.now();
    if (performance.now() - heard >= graceMs) throw stopped();
  };
}
