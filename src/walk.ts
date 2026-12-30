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

/** The same text comes again and again in a history. The last results are kept, by the text or by a shorter key. */
export function remember<T>(read: (text: string) => T, size = 64): (text: string, key?: string) => T {
  const kept = new Map<string, T>();
  return (text, key = text) => {
    const old = kept.get(key);
    if (old !== undefined) return old;
    const value = read(text);
    kept.set(key, value);
    if (kept.size > size) kept.delete(kept.keys().next().value!);
    return value;
  };
}
