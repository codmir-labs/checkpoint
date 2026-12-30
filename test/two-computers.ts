import { addRemote, branches, save, type Store } from '../src/index.ts';
import { FORMAT, type Item } from '../src/form/types.ts';
import { writeFiles } from '../src/form/write.ts';
import { writeMessage } from '../src/form/message.ts';
import { compareItems, countChanges } from '../src/items/compare.ts';
import { tryGit } from '../src/git/run.ts';
import { storeSent } from '../src/remote/pack.ts';
import type { Sent } from '../src/remote/wire.ts';
import { objectId, treeBytes } from '../src/whole.ts';
import { at, draft, folder, newStore, task } from './help.ts';
import { keyFile, madeUpKey, type SmallServer } from './small-server.ts';

// Stores that talk to one server, for the tests of push, fetch and pull.

export const quick = { limits: { pauseMs: 5 } };
export const key = madeUpKey();

export async function storeAt(server: SmallServer, name = 'home'): Promise<Store> {
  const store = await newStore();
  addRemote(store, name, server.address, keyFile(folder(), key));
  return store;
}

export async function saveMany(store: Store, count: number, what = 'step', branch = 'main'): Promise<string[]> {
  const ids: string[] = [];
  for (let n = 1; n <= count; n++) ids.push((await save(store, draft(`${what} ${n}`, [task(`${what}-${n}`)]), { changes: true, branch })).id);
  return ids;
}

/** Checkpoints as `save` makes them, worked out here and stored in one step, because hundreds of saves take long. */
export function makeChain(count: number, parent: string | null = null, known: Item[] = []): Sent[] {
  let [last, items] = [parent, known];
  return Array.from({ length: count }, (_, n) => {
    const time = at(n);
    const number = known.length + n;
    const item: Item = { id: `task:long-${String(number).padStart(4, '0')}`, kind: 'task', text: `Do ${number}.`, status: 'open', who: 'builder', changed_by: null, quote: null, valid_from: time, valid_to: null, supersedes: [], contradicts: [], source: [], sure: 'inferred', reason: null };
    const now = [...items, item];
    const envelope = { format: FORMAT, title: `Long ${n}`, lines: [], branch: 'main', parents: last === null ? [] : [last], agent: { name: 'builder', model: null }, session: null, happened: { from: time, to: time }, recorded: time, time: {}, use: {}, source: null, left_out: { keys: 0, rules: 0 } };
    const files = writeFiles({ envelope, state: `Step ${n}.`, items: now });
    const tree = objectId('tree', treeBytes(blobsOf(files)));
    const who = (name: string): string => `${name}@checkpoint.invalid> ${Date.parse(time) / 1000} +0000`;
    const commit = `tree ${tree}\n${last === null ? '' : `parent ${last}\n`}author builder <${who('agent')}\ncommitter checkpoint <${who('checkpoint')}\n\n${writeMessage(envelope, countChanges(compareItems(items, now)))}`;
    last = objectId('commit', Buffer.from(commit));
    items = now;
    return { id: last, commit, files };
  });
}
const blobsOf = (files: Sent['files']): [string, string, string] => [files['checkpoint.json'], files['items.jsonl'], files['state.md']].map((text) => objectId('blob', Buffer.from(text))) as [string, string, string];

/** Gives a checkpoint other files or another head, with ids that fit. */
export function remake({ commit, files }: Sent, other: Partial<Sent['files']>, change: (commit: string) => string = (text) => text): Sent {
  const now = { ...files, ...other };
  const text = change(commit.replace(/^tree \S+/, `tree ${objectId('tree', treeBytes(blobsOf(now)))}`));
  return { id: objectId('commit', Buffer.from(text)), commit: text, files: now };
}

/** Puts checkpoints on a line of the server without a look at their form, as a careless server would. */
export function putOnLine(server: SmallServer, line: string, chain: Sent[], whose = 'own'): void {
  const { all, lines } = server.place(whose, key);
  for (const one of chain) all.set(one.id, { ...one, parents: [...one.commit.split('\n\n')[0]!.matchAll(/^parent (\S+)$/gm)].map(([, id]) => id!), stored: '', removed: null });
  lines.set(line, { end: chain.at(-1)!.id, moved: '' });
}

/** A store that knows the server and has such a chain on main. */
export async function longStore(server: SmallServer, count: number): Promise<{ store: Store; ids: string[] }> {
  const store = await storeAt(server);
  return { store, ids: await putChain(store, count) };
}

/** Puts such a chain on main of an empty store. */
export async function putChain(store: Store, count: number): Promise<string[]> {
  const chain = makeChain(count);
  return putSent(store, chain);
}

/** Puts these on main without a look at their form. */
export async function putSent(store: Store, chain: Sent[]): Promise<string[]> {
  await storeSent(store, chain.map((sent) => ({ sent, looked: { blobs: blobsOf(sent.files), commit: { id: sent.id, parents: [], message: '', tree: /^tree (\S+)/.exec(sent.commit)![1]! } } })));
  await tryGit(store.dir, ['update-ref', 'refs/heads/main', chain.at(-1)!.id]);
  return chain.map(({ id }) => id);
}

export const own = (server: SmallServer, whose = 'own') => server.place(whose, key);
export const endAt = (server: SmallServer, line = 'main', whose = 'own') => own(server, whose).lines.get(line)?.end;
export const tip = async (store: Store, branch = 'main'): Promise<string | undefined> => (await branches(store)).find(({ name }) => name === branch)?.id;
