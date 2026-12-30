import { commitOnTip, type Written } from './commit.ts';
import { CheckpointError } from './errors.ts';
import { clip, NO_LINE } from './events.ts';
import { openFilter, NO_TITLE, NO_NAME } from './filter/filter.ts';
import { itemFault } from './form/check.ts';
import { FORMAT, type Agent, type Checkpoint, type Item, type LeftOut } from './form/types.ts';
import { orderItem, writeState } from './form/write.ts';
import { loadCheckpoint, loadItems, readMany } from './git/objects.ts';
import { checkBranch, mergeBases, resolveRef } from './git/refs.ts';
import { gitText } from './git/run.ts';
import type { Store } from './git/store.ts';
import { byId, isClosed } from './items/compare.ts';
import { dropShown, mergeItems, type Base, type Choice, type Conflict, type Resolver } from './items/merge.ts';
import { joinPictures, takeApart, type Picture } from './items/pictures.ts';
import { otherThan, rewords } from './items/words.ts';
import { readItems } from './form/read.ts';
import { utc } from './times.ts';

export interface MergeOptions {
  /** The branch that takes the other one in. */
  into?: string;
  /** Settles every conflict the same way. */
  take?: 'ours' | 'theirs' | 'both';
  /** Settles single conflicts by their id, before all else. An id that is in no conflict is an error. */
  takeItems?: Record<string, 'ours' | 'theirs'>;
  /** Settles one conflict at a time. Without an answer the conflict stays, and nothing is written. */
  resolve?: Resolver;
  title?: string;
  /** The picture after the merge. Without it, it is put together from the two sides. */
  state?: string;
  agent?: { name: string; model?: string | null };
  now?: Date;
}
export type Merged =
  | ({ result: 'merged'; left_out: LeftOut } & Written)
  | { result: 'nothing to merge' }
  | { result: 'conflicts'; conflicts: Conflict[] };

/** Takes another branch or checkpoint into a branch. With open conflicts nothing is written. */
export async function merge(store: Store, other: string, options: MergeOptions = {}): Promise<Merged> {
  const into = options.into ?? 'main';
  checkBranch(into);
  const theirId = await resolveRef(store, other);
  const theirs = await loadCheckpoint(store, theirId);
  let conflicts: Conflict[] = [];
  let leftOut: LeftOut = { keys: 0, rules: 0 };

  const written = await commitOnTip(store, into, async (tip) => {
    if (tip === null) throw new CheckpointError('NOT_FOUND', 'There is nothing yet to merge into.');
    const filter = openFilter(store);
    leftOut = filter.leftOut;
    conflicts = [];
    const bases = await mergeBases(store, tip, theirId);
    if (bases.includes(theirId)) return null;
    const ours = await loadCheckpoint(store, tip);
    const base = await commonBase(store, bases);
    const ourItems = await withClosed(store, ours, theirId, base, theirs.items);
    const theirItems = await withClosed(store, theirs, tip, base, ours.items);
    const agent: Agent = { name: filter.line(options.agent?.name ?? 'checkpoint', NO_NAME), model: filter.line(options.agent?.model ?? '', null) || null };
    const single = new Map(Object.entries(options.takeItems ?? {}));
    if (single.size > 0) refuseStrange(single, mergeItems(base, ourItems, theirItems, theirs.envelope.branch).conflicts);
    const rest: Resolver | undefined = options.resolve ?? (options.take && (() => options.take));
    const resolver: Resolver | undefined = single.size > 0 ? (conflict) => single.get(conflict.id) ?? rest?.(conflict) : rest;
    const settled: Settled = [];
    const watched = resolver && watch(checked(resolver, filter.hit, agent.name), settled);
    const merged = mergeItems(base, ourItems, theirItems, theirs.envelope.branch, watched);
    if (merged.conflicts.length > 0) {
      conflicts = merged.conflicts;
      return null;
    }
    const now = utc(options.now);
    return {
      envelope: {
        format: FORMAT,
        title: filter.line(options.title ?? clip(theirs.envelope.branch === into ? `Merge what others saved on ${into}` : `Merge ${theirs.envelope.branch} into ${into}`), NO_TITLE),
        lines: tellSettled(settled, { ours: into, theirs: theirs.envelope.branch }).map((line) => filter.line(line, NO_LINE)),
        branch: into,
        parents: [tip, theirId],
        agent,
        session: null,
        happened: { from: now, to: now },
        recorded: now,
        time: {},
        use: {},
        source: null,
        left_out: { ...filter.leftOut },
      },
      state: writeState(filter.state(options.state ?? (await joinStates(store, bases, ours, theirs)))),
      items: dropShown(merged.items, ourItems),
      // Not the clock of this computer: nothing in the notes was written by it, and a push would give it away.
      offset: ours.offset,
    };
  });
  if (written) return { result: 'merged', ...written, left_out: { ...leftOut } };
  return conflicts.length > 0 ? { result: 'conflicts', conflicts } : { result: 'nothing to merge' };
}

function refuseStrange(single: Map<string, unknown>, conflicts: Conflict[]): void {
  const known = new Set(conflicts.map(({ id }) => id));
  const strange = [...single.keys()].filter((id) => !known.has(id));
  if (strange.length > 0) throw new CheckpointError('NOT_FOUND', `Nothing was written. In no conflict of this merge: ${strange.join(', ')}.`);
}

type Settled = { id: string; side: 'ours' | 'theirs' }[];

/** Writes down where one side was taken as it is. What a resolver made itself, or `both`, can be seen in the items. */
function watch(resolve: Resolver, settled: Settled): Resolver {
  return (conflict) => {
    const side: Choice | null | undefined = resolve(conflict);
    if (side === 'ours' || side === 'theirs') settled.push({ id: conflict.id, side });
    return side;
  };
}

const LINE_LETTERS = 150;

/** An item that was taken as it is stands in a parent word for word, so without these lines nobody would read that there was a contradiction. */
function tellSettled(settled: Settled, names: Record<'ours' | 'theirs', string>): string[] {
  return (['ours', 'theirs'] as const).flatMap((one) => {
    const ids = settled.filter(({ side }) => side === one).map(({ id }) => id);
    const name = names.ours === names.theirs ? { ours: 'this side', theirs: 'the other side' }[one] : names[one];
    const tell = (count: number): string => `Settled as ${name} has it: ${ids.slice(0, count).join(', ')}${count < ids.length ? ` and ${ids.length - count} more` : ''}.`;
    let count = ids.length;
    while (count > 1 && [...tell(count)].length > LINE_LETTERS) count--;
    return count === 0 ? [] : [clip(tell(count), LINE_LETTERS)];
  });
}

/** What a resolver makes itself has to pass the filter and the form like every other text. */
function checked(resolve: Resolver, hit: (text: string) => unknown, agent: string): Resolver {
  return (conflict) => {
    const choice = resolve(conflict);
    if (typeof choice !== 'object' || choice === null) return choice;
    const like = [conflict.ours, conflict.theirs].find((side) => side && !rewords(choice, side));
    const made = { ...choice, id: conflict.id, changed_by: otherThan(choice.who, like ? like.changed_by : agent) };
    const item = orderItem(made);
    if (hit(JSON.stringify(item)) || hit(`${item.text} ${item.quote ?? ''}`)) {
      throw new CheckpointError('REFUSED', 'The filter does not allow an item that the resolver made.');
    }
    const found = itemFault(made, 'The item of the resolver');
    if (found) throw new CheckpointError('FORM', found);
    return item;
  };
}

/**
 * The common ancestor. After merges that crossed there are several: they are merged with each other first,
 * and an item on which they do not agree is in dispute.
 */
async function commonBase(store: Store, ids: string[]): Promise<Base> {
  let [first, ...others] = ids;
  if (first === undefined) return new Map();
  let items = await loadItems(store, first);
  const disputed = new Set<string>();
  for (const next of others) {
    const below = await commonBase(store, await mergeBases(store, first, next));
    const merged = mergeItems(below, items, await loadItems(store, next), 'other');
    items = merged.items;
    for (const conflict of merged.conflicts) disputed.add(conflict.id);
  }
  const base: Base = byId(items);
  for (const id of disputed) base.set(id, 'disputed');
  return base;
}

/**
 * An item that a side closed some checkpoints ago is gone from its tip. Its closed form is looked up, so that the
 * merge can compare how it ended, and so that the item does not vanish on the other side without a word.
 */
async function withClosed(store: Store, side: Checkpoint, otherTip: string, base: Base, others: Item[]): Promise<Item[]> {
  const present = byId(side.items);
  const missing = new Set([...base].filter(([id, item]) => !present.has(id) && (item === 'disputed' || !isClosed(item))).map(([id]) => id));
  // Both sides may have brought it, and this one closed it since.
  for (const { id } of others) if (!present.has(id) && !base.has(id)) missing.add(id);
  if (missing.size === 0) return side.items;
  const found: Item[] = [];
  const range = await gitText(store.dir, ['rev-list', '--topo-order', side.id, `^${otherTip}`, '--']);
  const commits = range.split('\n').filter(Boolean);
  for await (const blob of readMany(store, commits.map((id) => `${id}:items.jsonl`), 50)) {
    if (missing.size === 0) break;
    for (const item of readItems(blob?.text ?? '')) {
      if (missing.has(item.id) && isClosed(item)) {
        found.push(item);
        missing.delete(item.id);
      }
    }
  }
  return [...side.items, ...found];
}

/** Takes the side that changed. When both did, the pictures of all branches stand one below the other. */
async function joinStates(store: Store, bases: string[], ours: Checkpoint, theirs: Checkpoint): Promise<string> {
  const base = bases.length === 1 ? (await loadCheckpoint(store, bases[0]!)).state : null;
  if (ours.state === theirs.state || theirs.state === base) return ours.state;
  if (ours.state === base) return theirs.state;
  return joinPictures(...([ours, theirs].map(({ state, envelope, id }) => takeApart(state, envelope.branch, id)) as [Picture[], Picture[]]));
}
