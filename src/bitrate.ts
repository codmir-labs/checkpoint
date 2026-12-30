import { CheckpointError } from './errors.ts';
import { countWords } from './form/check.ts';
import type { Store } from './git/store.ts';
import { changeReader, loadReader, SPEED, type Reader } from './reader.ts';
import { recordText } from './record/files.ts';
import { readStored } from './record/rows.ts';
import { allThere } from './seen.ts';
import { listCommits } from './walk.ts';
import { unread } from './unread.ts';

export interface BitrateOptions {
  branch?: string;
  /** Sets how many minutes of reading an agent may be ahead. Null takes the limit out. */
  ahead?: number | null;
  /** Sets how many words the reader reads in a minute. */
  speed?: number;
}
export interface Bitrate {
  branch: string;
  /** How many are unread, their words as `unread` prints them, and the minutes to read them, rounded up. */
  checkpoints: number;
  words: number;
  minutes: number;
  /** The rows behind them on this computer, or null when there are none. */
  record: { rows: number; words: number; minutes: number } | null;
  broken_records: number;
  /** The limit in minutes, or null when there is none. */
  ahead: number | null;
  speed: number;
  /** Whether more is unread than allowed. Without a limit nobody ever has to wait. */
  wait: boolean;
  /** Only when this call set the first limit: how many unread checkpoints count as read from now on, on all branches. */
  counted_as_read?: number;
}

/** Says how far the agent is ahead of its reader, and sets how far it may be. It stops nobody. */
export async function bitrate(store: Store, options: BitrateOptions = {}): Promise<Bitrate> {
  const counted = await set(store, options);
  const { ahead = null, speed = SPEED } = await loadReader(store);
  const { branch, checkpoints, empty_merges: emptyMerges, words } = await unread(store, options);
  const minutes = Math.ceil(words / speed);
  const { rows, broken } = readRows(store, checkpoints.map(({ id }) => id));
  const recordWords = rows.reduce((sum, text) => sum + countWords(text), 0);
  return {
    branch,
    // `seen` counts the merges too, and the two should say the same.
    checkpoints: checkpoints.length + emptyMerges,
    words,
    minutes,
    record: rows.length === 0 ? null : { rows: rows.length, words: recordWords, minutes: Math.ceil(recordWords / speed) },
    broken_records: broken,
    ahead,
    speed,
    wait: ahead !== null && minutes > ahead,
    ...(counted !== null && { counted_as_read: counted }),
  };
}

async function set(store: Store, { ahead, speed }: BitrateOptions): Promise<number | null> {
  if (ahead === undefined && speed === undefined) return null;
  if (ahead !== undefined && ahead !== null && !(Number.isSafeInteger(ahead) && ahead >= 0)) throw new CheckpointError('READER', 'The limit is a whole number of minutes, or null for none.');
  if (speed !== undefined && !(Number.isSafeInteger(speed) && speed >= 1)) throw new CheckpointError('READER', 'The speed is a whole number of words in a minute.');
  return changeReader(store, (reader) => withNumbers(store, reader, ahead, speed));
}

async function withNumbers(store: Store, reader: Reader, ahead: number | null | undefined, speed: number | undefined): Promise<{ next: Reader; answer: number | null }> {
  const next: Reader = { ...reader, ...(ahead !== undefined && { ahead }), ...(speed !== undefined && { speed }) };
  // The first limit counts from now on. Whoever begins with a long history would otherwise wait at once.
  const first = typeof ahead === 'number' && reader.ahead === undefined;
  if (!first) {
    // `none` on a store that never had a limit leaves the first one still to come.
    if (ahead === null && reader.ahead === undefined) delete next.ahead;
    return { next, answer: null };
  }
  const { seen, commits } = await allThere(store);
  const read = new Set(reader.seen.length === 0 ? [] : (await listCommits(store, reader.seen)).map(({ id }) => id));
  return { next: { ...next, seen }, answer: commits.filter(({ id }) => !read.has(id)).length };
}

/** The texts of the rows. A row that was given with two checkpoints counts once, as in `find`. */
function readRows(store: Store, ids: string[]): { rows: string[]; broken: number } {
  const rows = new Map<string, string>();
  let broken = 0;
  for (const id of ids) {
    try {
      const text = recordText(store, id);
      if (text) for (const row of readStored(text)) rows.set(`${row.time} ${row.n} ${row.text}`, row.text);
    } catch {
      broken++;
    }
  }
  return { rows: [...rows.values()], broken };
}
