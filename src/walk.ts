import { CheckpointError } from './errors.ts';
import { itemOf, readEnvelope, readItems } from './form/read.ts';
import type { Checkpoint, Item } from './form/types.ts';
import { readMany, type Blob } from './git/objects.ts';
import { gitText } from './git/run.ts';
import type { Store } from './git/store.ts';

/** With the id of the one that is none. */
export class NoCheckpoint extends CheckpointError {
  readonly id: string;
  constructor(message: string, id: string) {
    super('FORM', message);
    this.id = id;
  }
}

export interface Step {
  checkpoint: Checkpoint;
  parentItems: Item[];
}

/** For `--stdin`. */
export const linesOf = (ids: string[]): string => ids.map((id) => `${id}\n`).join('');

export async function listCommits(store: Store, tips: string[] = ['--branches', '--remotes']): Promise<{ id: string; parents: string[] }[]> {
  // Ids go in beside the command: a store can have more branches than a command takes words.
  const areIds = tips.every((tip) => /^\^?[0-9a-f]+$/.test(tip));
  const text = await gitText(store.dir, ['rev-list', '--topo-order', '--reverse', '--parents', ...(areIds ? ['--stdin'] : tips), '--'], areIds ? linesOf(tips) : undefined);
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
  const readLine = remember(itemOf, 10_000);
  const read = remember((text) => readItems(text, readLine));
  const readStep = async ({ id, parents }: { id: string; parents: string[] }): Promise<Step> => {
    const envelope = readEnvelope((await next()).text);
    const state = (await next()).text;
    const now = await next();
    const items = read(now.text, now.id);
    const before = parents[0] ? await next() : null;
    const parentItems = before ? read(before.text, before.id) : [];
    return { checkpoint: { id, envelope, state, items }, parentItems };
  };
  for (const commit of commits) {
    yield await readStep(commit).catch((error: unknown) => {
      throw error instanceof CheckpointError && error.code === 'FORM' ? new NoCheckpoint(error.message, commit.id) : error;
    });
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
  // In two halves, and the older one goes as a whole. To take the first one out of a Map again and again takes longer each time.
  let [young, old] = [new Map<string, { value: T }>(), new Map<string, { value: T }>()];
  let [letters, before] = [0, 0];
  return (text, key = text) => {
    const found = young.get(key) ?? old.get(key);
    if (found !== undefined) return found.value;
    const value = read(text);
    if (young.size >= size / 2 || letters + text.length > LETTERS / 2) {
      [young, old] = [new Map(), young];
      [letters, before] = [0, letters];
    }
    if (before + letters + text.length > LETTERS) [old, before] = [new Map(), 0];
    young.set(byItself(key), { value });
    letters += text.length;
    return value;
  };
}
