import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { CheckpointError } from './errors.ts';
import { readObjects } from './git/objects.ts';
import type { Store } from './git/store.ts';
import { parseJson } from './json.ts';
import { takeAway } from './record/disk.ts';

const FORMAT = 'checkpoint-reader/0.1';
/** Words a minute, for English non-fiction (Brysbaert 2019). */
export const SPEED = 238;

/** What `reader.json` holds: how far the person has read, and how far an agent may be ahead. */
export interface Reader {
  /** Minutes of reading. Null when it was taken out again, and not there when it was never set. */
  ahead?: number | null;
  speed?: number;
  /** What was read: these checkpoints and everything before them. */
  seen: string[];
}

const fileOf = (store: Store): string => join(store.dir, 'reader.json');
const isWhole = (value: unknown, least: number): boolean => Number.isSafeInteger(value) && (value as number) >= least;

const checks: Record<string, (value: unknown) => boolean> = {
  format: (value) => value === FORMAT,
  ahead: (value) => value === null || isWhole(value, 0),
  speed: (value) => isWhole(value, 1),
  seen: (value) => Array.isArray(value) && value.every((id) => typeof id === 'string' && /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(id)),
};

const refuse = (what: string): never => {
  throw new CheckpointError('READER', `reader.json in the store ${what}, so nobody can say what was read.`);
};

/** No file means that nobody has said anything yet. Every other fault is an error, because a guess would let the agent go on. */
export function readReader(store: Store): Reader {
  let text: string;
  try {
    text = readFileSync(fileOf(store), 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { seen: [] };
    return refuse('cannot be read');
  }
  let value: unknown;
  try {
    value = parseJson(text);
  } catch {
    return refuse('is not valid JSON');
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return refuse('is not an object');
  if ((value as { format?: unknown }).format !== FORMAT) return refuse(`does not have the form ${FORMAT}`);
  if (Object.keys(value).some((key) => !Object.hasOwn(checks, key))) return refuse('has a field that this program does not know');
  if (!Object.hasOwn(value, 'seen')) return refuse('has no "seen"');
  const wrong = Object.entries(value).find(([key, part]) => !checks[key]!(part));
  if (wrong) return refuse(`has a wrong value in "${wrong[0]}"`);
  const { format: _, ...reader } = value as Reader & { format: string };
  return reader;
}

/** The same, and looks whether the store has the checkpoints that it names. */
export async function loadReader(store: Store): Promise<Reader> {
  const reader = readReader(store);
  const found = await readObjects(store, reader.seen);
  if (found.some((commit) => commit?.type !== 'commit')) return refuse('names a checkpoint that is not in this store');
  return reader;
}

/**
 * Reads, changes and writes as git does it with a branch: only one can make the lock file, the new content goes into it,
 * and one move puts it in the place of the old one. So no change is lost, and nobody ever reads half a file.
 */
export async function changeReader<T>(store: Store, change: (reader: Reader) => Promise<{ next: Reader; answer: T }>): Promise<T> {
  const lock = `${fileOf(store)}.lock`;
  await take(lock);
  try {
    const { next, answer } = await change(await loadReader(store));
    const { ahead, speed, seen } = next;
    const value = { format: FORMAT, ...(ahead !== undefined && { ahead }), ...(speed !== undefined && { speed }), seen };
    try {
      writeFileSync(lock, `${JSON.stringify(value, null, 2)}\n`);
      renameSync(lock, fileOf(store));
    } catch {
      throw notWritten();
    }
    return answer;
  } catch (error) {
    takeAway(lock);
    throw error;
  }
}

const notWritten = (): CheckpointError => new CheckpointError('STORE', 'reader.json could not be written into the store, so nothing was changed.');

/** For the owner only, like the rules. Another one is done in a moment, so this waits for it, and not for ever. */
async function take(lock: string): Promise<void> {
  for (let tries = 0; tries < 100; tries++) {
    try {
      return writeFileSync(lock, '', { mode: 0o600, flag: 'wx' });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw notWritten();
    }
    await wait(50);
  }
  throw new CheckpointError('BUSY', 'Nothing was changed: the lock file "reader.json.lock" stands in the store. If nobody else is saying what they have read, delete it.');
}
