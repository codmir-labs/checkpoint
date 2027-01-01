import { isUtf8 } from 'node:buffer';
import { setTimeout as wait } from 'node:timers/promises';
import { CheckpointError } from '../errors.ts';
import type { Counts, Content, Checkpoint } from '../form/types.ts';
import { writeFiles } from '../form/write.ts';
import { writeMessage } from '../form/message.ts';
import { readCheckpoint, readItems } from '../form/read.ts';
import type { Item } from '../form/types.ts';
import { gitDate, offsetHere, offsetIn, type Offset } from '../times.ts';
import { git, gitText } from './run.ts';
import type { Store } from './store.ts';

export interface Blob {
  id: string;
  type: string;
  text: string;
  /** Whether the bytes are UTF-8. When not, `text` has U+FFFD in place of each wrong one, and nobody can see it there. */
  utf8: boolean;
}

/** Reads many objects with one git process. What is missing comes back as null. */
export async function readObjects(store: Store, names: string[]): Promise<(Blob | null)[]> {
  if (names.length === 0) return [];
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

/** Which of these commits the store has. */
export async function commitsHere(store: Store, ids: Iterable<string>): Promise<Set<string>> {
  const names = [...new Set(ids)];
  if (names.length === 0) return new Set();
  const out = await gitText(store.dir, ['cat-file', '--batch-check=%(objecttype)'], `${names.join('\n')}\n`);
  const types = out.split('\n');
  return new Set(names.filter((_, index) => types[index] === 'commit'));
}

/** The same in portions, so that a long history does not have to fit into memory. */
export async function* readMany(store: Store, names: string[], portion = 500): AsyncGenerator<Blob | null> {
  for (let at = 0; at < names.length; at += portion) yield* await readObjects(store, names.slice(at, at + portion));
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
      const blobs = await Promise.all(files.map(([, text]) => gitText(store.dir, ['hash-object', '-w', '--stdin'], text)));
      const tree = await gitText(store.dir, ['mktree'], files.map(([name], index) => `100644 blob ${blobs[index]}\t${name}\n`).join(''));
      return await gitText(store.dir, ['commit-tree', tree, ...parents], message, names);
    } catch (error) {
      if (tries === TRIES) throw error;
      await wait(Math.random() * 20 * tries);
    }
  }
}
