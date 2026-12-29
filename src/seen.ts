import { CheckpointError } from './errors.ts';
import { branches, branchTip, resolveRef } from './git/refs.ts';
import type { Store } from './git/store.ts';
import { changeReader, type Reader } from './reader.ts';
import { listCommits } from './walk.ts';

export interface SeenOptions {
  branch?: string;
  /** Also when more than this was read already. What comes after it is unread again. */
  back?: boolean;
}
export interface Seen {
  branch: string;
  /** Read up to here. */
  checkpoint: string;
  /** How many checkpoints of the branch are still unread. */
  unread: number;
}

type Commits = Awaited<ReturnType<typeof listCommits>>;

/** The newest checkpoint of a branch. Null only in a store whose first checkpoint is still to come. */
export async function tipOf(store: Store, branch: string): Promise<string | null> {
  const tip = await branchTip(store, branch);
  if (tip === null && (branch !== 'main' || (await branches(store)).length > 0)) throw new CheckpointError('NOT_FOUND', 'There is no such branch. `checkpoint branch` lists them.');
  return tip;
}

/** These checkpoints and everything before them. `commits` has the parents first. */
function upTo(commits: Commits, ids: Iterable<string>): Set<string> {
  const found = new Set(ids);
  for (const { id, parents } of commits.toReversed()) if (found.has(id)) parents.forEach((parent) => found.add(parent));
  return found;
}

/** These checkpoints and everything that builds on them. */
function from(commits: Commits, ids: Iterable<string>): Set<string> {
  const found = new Set(ids);
  for (const { id, parents } of commits) if (parents.some((parent) => found.has(parent))) found.add(id);
  return found;
}

/** The ids that say the same as the whole set: those that no other one of the set builds on. */
function last(commits: Commits, read: Set<string>): string[] {
  const inside = new Set(commits.filter(({ id }) => read.has(id)).flatMap(({ parents }) => parents));
  return [...read].filter((id) => !inside.has(id)).sort();
}

/** Everything that is there now, on all branches. */
export async function allThere(store: Store): Promise<{ seen: string[]; commits: Commits }> {
  const tips = (await branches(store)).map(({ id }) => id);
  const commits = tips.length === 0 ? [] : await listCommits(store, tips);
  return { seen: last(commits, new Set(commits.map(({ id }) => id))), commits };
}

/** Says: I have read everything up to here. Without a checkpoint it is the newest one of the branch. */
export const seen = (store: Store, ref?: string, options: SeenOptions = {}): Promise<Seen> => changeReader(store, (reader) => goOn(store, reader, ref, options));

async function goOn(store: Store, reader: Reader, ref: string | undefined, options: SeenOptions): Promise<{ next: Reader; answer: Seen }> {
  const branch = options.branch ?? 'main';
  const tip = await tipOf(store, branch);
  if (tip === null) throw new CheckpointError('NOT_FOUND', 'There is no checkpoint yet.');
  const id = ref === undefined ? tip : await resolveRef(store, ref);
  const commits = await listCommits(store, [tip, ...reader.seen]);
  const history = upTo(commits, [tip]);
  if (!history.has(id)) throw new CheckpointError('NOT_FOUND', `This checkpoint is not in the history of the branch ${branch}.`);

  let read = upTo(commits, reader.seen);
  const here = upTo(commits, [id]);
  if (options.back) {
    const after = from(commits, [...history].filter((one) => !here.has(one)));
    read = new Set([...read].filter((one) => !after.has(one)));
  } else if (read.has(id) && [...from(commits, [id])].some((one) => one !== id && history.has(one) && read.has(one))) {
    throw new CheckpointError('READER', 'More than this was read already, so nothing was changed. With --back, what comes after it is unread again.');
  }
  here.forEach((one) => read.add(one));
  const answer = { branch, checkpoint: id, unread: [...history].filter((one) => !read.has(one)).length };
  return { next: { ...reader, seen: last(commits, read) }, answer };
}
