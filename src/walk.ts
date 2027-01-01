import { CheckpointError } from './errors.ts';
import { readEnvelope, readItems } from './form/read.ts';
import type { Checkpoint, Item } from './form/types.ts';
import { readMany, type Blob } from './git/objects.ts';
import { gitText } from './git/run.ts';
import type { Store } from './git/store.ts';

export interface Step {
  checkpoint: Checkpoint;
  parentItems: Item[];
}

export async function listCommits(store: Store, tips: string[] = ['--all']): Promise<{ id: string; parents: string[] }[]> {
  const text = await gitText(store.dir, ['rev-list', '--topo-order', '--reverse', '--parents', ...tips, '--']);
  return text.split('\n').filter(Boolean).map((line) => {
    const [id, ...parents] = line.split(' ');
    return { id: id!, parents };
  });
}

/** Goes through the whole history or a part of it, the oldest first, and gives each checkpoint beside the items of its first parent. */
export async function* walk(store: Store, tips?: string[]): AsyncGenerator<Step> {
  const commits = await listCommits(store, tips);
  const names = commits.flatMap(({ id, parents }) => [
    `${id}:checkpoint.json`,
    `${id}:state.md`,
    `${id}:items.jsonl`,
    ...(parents[0] ? [`${parents[0]}:items.jsonl`] : []),
  ]);
  const blobs = readMany(store, names);
  const next = async (): Promise<Blob> => {
    const { value } = await blobs.next();
    if (!value) throw new CheckpointError('FORM', 'The store holds a commit that is not a checkpoint; `checkpoint verify` names it.');
    return value;
  };
  const readLine = remember((line) => readItems(`${line}\n`)[0]!, 10_000);
  const read = remember((text) => readItems(text, readLine));
  for (const { id, parents } of commits) {
    const envelope = readEnvelope((await next()).text);
    const state = (await next()).text;
    const now = await next();
    const items = read(now.text, now.id);
    const before = parents[0] ? await next() : null;
    const parentItems = before ? read(before.text, before.id) : [];
    yield { checkpoint: { id, envelope, state, items }, parentItems };
  }
}

/** A piece that is cut out of a long text keeps all of it in memory. This one stands by itself. Half of a surrogate pair would not come back the same. */
export const byItself = (piece: string): string => (piece.isWellFormed() ? Buffer.from(piece).toString('utf8') : piece);

/** What has to be kept of a history until its end is known has an end itself. Gives a function that hears how long each piece is. */
export function upTo256MB(what: string): (letters: number) => void {
  let all = 0;
  return (letters) => {
    all += letters;
    if (all > 256 * 1024 * 1024) throw new CheckpointError('STORE', `${what} comes to more than 256 MB, and no more is kept at once.`);
  };
}

/** So many letters may the texts have together whose results are kept. Honest ones stay far below it. */
const LETTERS = 64 * 1024 * 1024;

/** The same text comes again and again in a history. The last results are kept, by the text or by a shorter key. */
export function remember<T>(read: (text: string) => T, size = 64): (text: string, key?: string) => T {
  const kept = new Map<string, { value: T; letters: number }>();
  let all = 0;
  return (text, key = text) => {
    const old = kept.get(key);
    if (old !== undefined) return old.value;
    const value = read(text);
    kept.set(byItself(key), { value, letters: text.length });
    all += text.length;
    for (const [first, { letters }] of kept) {
      if (kept.size <= size && all <= LETTERS) break;
      kept.delete(first);
      all -= letters;
    }
    return value;
  };
}
