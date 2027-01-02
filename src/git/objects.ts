import { isUtf8 } from 'node:buffer';
import { setTimeout as wait } from 'node:timers/promises';
import { CheckpointError, nothingSaved } from '../errors.ts';
import type { Counts, Content, Checkpoint } from '../form/types.ts';
import { writeFiles } from '../form/write.ts';
import { writeMessage } from '../form/message.ts';
import { readCheckpoint, readItems } from '../form/read.ts';
import type { Item } from '../form/types.ts';
import { gitDate, offsetHere, offsetIn, type Offset } from '../times.ts';
import { clearHalfFiles, isFull } from './pack.ts';
import { git, gitText } from './run.ts';
import type { Store } from './store.ts';

/** Nothing has this id. */
const NOTHING = '0'.repeat(40);

export interface Blob {
  id: string;
  type: string;
  text: string;
  /** Whether the bytes are UTF-8. When not, `text` has U+FFFD in place of each wrong one, and nobody can see it there. */
  utf8: boolean;
}

/** A text of more bytes is neither written nor read. In the store it can take a two hundredth of that, so nobody sees it from outside. */
export const TEXT_BYTES = 64 * 1024 * 1024;
export const tooLargeWords = (bytes: number): string => `is ${Math.ceil(bytes / 1024 ** 2)} MB long, and no more than ${TEXT_BYTES / 1024 ** 2} MB are read`;

/** Hears of a text that is too large to be read. */
export type TooLong = (name: string, bytes: number) => void;
const refuseLong: TooLong = (name, bytes) => {
  const [id, file] = name.split(':');
  throw new CheckpointError('STORE', `${file ? `The file ${file} of the checkpoint ${id!.slice(0, 10)}` : `The checkpoint ${id!.slice(0, 10)}`} ${tooLargeWords(bytes)}.`);
};

/** The sizes of these objects, 0 for what is missing. In place of one that is too long stands a name that nothing has. */
async function measure(store: Store, names: string[], tooLong: TooLong): Promise<Measured[]> {
  const sizes = (await gitText(store.dir, ['cat-file', '--batch-check=%(objectsize)'], `${names.join('\n')}\n`)).split('\n');
  return names.map((name, index) => {
    const size = /^\d+$/.test(sizes[index] ?? '') ? Number(sizes[index]) : 0;
    if (size <= TEXT_BYTES) return { name, size };
    tooLong(name, size);
    return { name: NOTHING, size: 0 };
  });
}
type Measured = { name: string; size: number };

async function take(store: Store, names: string[]): Promise<(Blob | null)[]> {
  const out = await git(store.dir, ['cat-file', '--batch'], `${names.join('\n')}\n`);
  const found: (Blob | null)[] = [];
  let at = 0;
  while (at < out.length) {
    const end = out.indexOf(10, at);
    const head = out.toString('utf8', at, end);
    const parts = /^([0-9a-f]+) (\w+) (\d+)$/.exec(head);
    at = end + 1;
    if (!parts) {
      found.push(null);
      continue;
    }
    const size = Number(parts[3]);
    const body = out.subarray(at, at + size);
    found.push({ id: parts[1]!, type: parts[2]!, text: body.toString('utf8'), utf8: isUtf8(body) });
    at += size + 1;
  }
  if (found.length !== names.length) throw new CheckpointError('GIT', 'git gave another number of objects than was asked for.');
  return found;
}

/** Reads some objects. What is missing comes back as null. For a whole history there is `readMany`, which does not keep them all. */
export async function readObjects(store: Store, names: string[]): Promise<(Blob | null)[]> {
  const found: (Blob | null)[] = [];
  for await (const blob of readMany(store, names, Infinity)) found.push(blob);
  return found;
}

/** For a look at a store that can be broken: git may stop at one object. Then it is asked for fewer at a time, until only that one is missing. */
async function inHalves<In, Out>(names: In[], work: (some: In[]) => Promise<Out[]>, missing: Out): Promise<Out[]> {
  try {
    return await work(names);
  } catch (error) {
    if (!(error instanceof CheckpointError) || error.code !== 'GIT') throw error;
    if (names.length === 1) return [missing];
    const half = Math.ceil(names.length / 2);
    return [...(await inHalves(names.slice(0, half), work, missing)), ...(await inHalves(names.slice(half), work, missing))];
  }
}

/** Which of these commits the store has. */
export async function commitsHere(store: Store, ids: Iterable<string>): Promise<Set<string>> {
  const names = [...new Set(ids)];
  if (names.length === 0) return new Set();
  const out = await gitText(store.dir, ['cat-file', '--batch-check=%(objecttype)'], `${names.join('\n')}\n`);
  const types = out.split('\n');
  return new Set(names.filter((_, index) => types[index] === 'commit'));
}

/** Cuts a list where the texts come to more than one alone may have. */
function* portions(list: Measured[]): Generator<string[]> {
  let [names, bytes]: [string[], number] = [[], 0];
  for (const { name, size } of list) {
    if (names.length > 0 && bytes + size > TEXT_BYTES) {
      yield names;
      [names, bytes] = [[], 0];
    }
    names.push(name);
    bytes += size;
  }
  if (names.length > 0) yield names;
}

/**
 * Reads many objects in portions, so that a history does not have to fit into memory, neither a long one nor one with
 * long texts. With `tooLong` a store can be broken: then that one hears of each text that is too long, and it comes back
 * as null like what git cannot read.
 */
export async function* readMany(store: Store, names: string[], portion = 500, tooLong?: TooLong): AsyncGenerator<Blob | null> {
  for (let at = 0; at < names.length; at += portion) {
    const some = names.slice(at, at + portion);
    const list = tooLong ? await inHalves(some, (few) => measure(store, few, tooLong), { name: NOTHING, size: 0 }) : await measure(store, some, refuseLong);
    for (const few of portions(list)) yield* tooLong ? await inHalves(few, (fewer) => take(store, fewer), null) : await take(store, few);
  }
}

/** The clock of a checkpoint, out of its commit as `readObjects` gives it. */
export const offsetOfCommit = (commit: Blob | null | undefined): Offset => offsetIn(/^author .*$/m.exec(commit?.text ?? '')?.[0] ?? '');

export async function loadCheckpoint(store: Store, id: string): Promise<Checkpoint & { offset: Offset }> {
  const [envelope, state, items, commit] = await readObjects(store, [`${id}:checkpoint.json`, `${id}:state.md`, `${id}:items.jsonl`, id]);
  if (!envelope || !state || !items) throw new CheckpointError('FORM', 'This commit is not a checkpoint: one of its three files is missing.');
  return { ...readCheckpoint(id, { envelope: envelope.text, state: state.text, items: items.text }), offset: offsetOfCommit(commit) };
}

export async function loadItems(store: Store, id: string | null): Promise<Item[]> {
  if (id === null) return [];
  const [blob] = await readObjects(store, [`${id}:items.jsonl`]);
  if (!blob) throw new CheckpointError('FORM', 'This commit is not a checkpoint: it has no items.jsonl.');
  return readItems(blob.text);
}

/** git cuts these letters out of names and refuses a name that has nothing else. */
function gitName(name: string): string {
  return name.replace(/[<>]/g, '').replace(/^[\s.,:;"'\\]+|[\s.,:;"'\\]+$/g, '') || 'agent';
}

/** So often a checkpoint is written before a fault is named. */
const TRIES = 5;

/**
 * Writes the three files, the tree and the commit. No branch points at it yet. Both dates of the commit carry the
 * given offset: without one it is that of this computer, as with `git commit`.
 *
 * Another save may be packing the store at the same moment. Then each folder of objects that is empty goes, and git
 * cannot write into one that goes just now. `mktree` does not even say so: it gives the id and ends well, and only
 * `commit-tree` misses the tree. So all of it is written again. The same content has the same id, so nothing is there twice.
 */
export async function writeCommit(store: Store, content: Content, counts: Counts, offset?: Offset): Promise<string> {
  const { envelope } = content;
  const clock = offset ?? offsetHere(envelope.recorded);
  const files = Object.entries(writeFiles(content));
  for (const [name, text] of files) {
    const bytes = Buffer.byteLength(text);
    if (bytes > TEXT_BYTES) throw new CheckpointError('FORM', `The file ${name} of this checkpoint ${tooLargeWords(bytes)}, so nothing was saved.`);
  }
  const parents = envelope.parents.flatMap((parent) => ['-p', parent]);
  const message = writeMessage(envelope, counts);
  const names = {
    GIT_AUTHOR_NAME: gitName(envelope.agent.name),
    GIT_AUTHOR_EMAIL: 'agent@checkpoint.invalid',
    GIT_AUTHOR_DATE: gitDate(envelope.happened.to, clock),
    GIT_COMMITTER_NAME: 'checkpoint',
    GIT_COMMITTER_EMAIL: 'checkpoint@checkpoint.invalid',
    GIT_COMMITTER_DATE: gitDate(envelope.recorded, clock),
  };
  for (let tries = 1; ; tries++) {
    try {
      const written = files.map(([, text]) => gitText(store.dir, ['hash-object', '-w', '--stdin'], text));
      // Each one has ended before a fault is looked at, or it would write on behind that.
      await Promise.allSettled(written);
      const blobs = await Promise.all(written);
      const tree = await gitText(store.dir, ['mktree'], files.map(([name], index) => `100644 blob ${blobs[index]}\t${name}\n`).join(''));
      return await gitText(store.dir, ['commit-tree', tree, ...parents], message, names);
    } catch (error) {
      if (isFull(error)) clearHalfFiles(store);
      if (tries === TRIES) throw error instanceof CheckpointError ? nothingSaved(error) : error;
      await wait(Math.random() * 20 * tries);
    }
  }
}
