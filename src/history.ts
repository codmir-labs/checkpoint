import { CheckpointError } from './errors.ts';
import { readMessage, type Summary } from './form/message.ts';
import { branches, resolveRef } from './git/refs.ts';
import { git } from './git/run.ts';
import type { Store } from './git/store.ts';
import { offsetIn, type Offset } from './times.ts';

export interface Entry extends Summary {
  id: string;
  parents: string[];
  /** The clock of the checkpoint, like `-08:00`: how to show the times, which are in UTC. */
  offset: Offset;
}

const HOUR = 60 * 60 * 1000;

/** Whether work and writing lie so far apart that a reader should see both. */
export const isLate = ({ happened, recorded }: Entry): boolean => Math.abs(Date.parse(recorded) - Date.parse(happened.to)) > HOUR;

const FIELDS = '%H%x00%P%x00%ad%x00%B';

function readEntry(text: string): Entry {
  const [id, parents, date, message] = text.split('\0');
  return { id: id!, parents: parents!.split(' ').filter(Boolean), ...readMessage(message!), offset: offsetIn(date!) };
}

async function tips(store: Store, ref: string | undefined): Promise<string[]> {
  if (ref !== undefined) return [await resolveRef(store, ref)];
  return (await branches(store)).map((branch) => branch.id);
}

/** Every checkpoint of the store, newest first, with what a page needs to draw the graph. It opens no tree. */
export async function graph(store: Store, options: { ref?: string; limit?: number } = {}): Promise<Entry[]> {
  const from = await tips(store, options.ref);
  if (from.length === 0) return [];
  const limit = options.limit === undefined ? [] : [`--max-count=${options.limit}`];
  const out = await git(store.dir, ['log', '-z', '--date-order', '--date=raw', '--encoding=UTF-8', `--format=tformat:${FIELDS}%x01`, ...limit, ...from, '--']);
  return out.toString('utf8').split('\x01').map((entry) => entry.replace(/^\0/, '')).filter(Boolean).map(readEntry);
}

/** The history of one branch or checkpoint, newest first. */
export async function log(store: Store, options: { ref?: string; limit?: number } = {}): Promise<Entry[]> {
  const ref = options.ref ?? 'main';
  if (options.ref === undefined && (await branches(store)).length === 0) return [];
  return graph(store, { ...options, ref });
}

/** The same with the lines that git draws. A row without an entry only holds lines. */
export async function drawnLog(store: Store, options: { ref?: string; limit?: number } = {}): Promise<{ lines: string; entry: Entry | null }[]> {
  const from = await tips(store, options.ref);
  if (from.length === 0) return [];
  const limit = options.limit === undefined ? [] : [`--max-count=${options.limit}`];
  // The drawing goes line by line, so the message is asked for only as an id and looked up.
  const [out, entries] = await Promise.all([
    git(store.dir, ['log', '--graph', '--date-order', '--color=never', '--format=tformat:%x01%H', ...limit, ...from, '--']),
    graph(store, options),
  ]);
  const byId = new Map(entries.map((entry) => [entry.id, entry]));
  return out.toString('utf8').split('\n').filter((row) => row.trim() !== '').map((row) => {
    const [lines, id] = row.split('\x01');
    const entry = id === undefined ? null : byId.get(id);
    if (entry === undefined) throw new CheckpointError('BUSY', 'The history changed while it was read. Try again.');
    return { lines: lines!.trimEnd(), entry };
  });
}
