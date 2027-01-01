import { CheckpointError } from '../errors.ts';
import { readItems } from '../form/read.ts';
import type { Item } from '../form/types.ts';
import { readMany } from '../git/objects.ts';
import type { Store } from '../git/store.ts';
import type { Entry } from '../history.ts';
import { LOOK_BACK } from '../brief.ts';
import { isClosed } from '../items/compare.ts';
import type { Offset } from '../times.ts';
import { byItself, remember, upTo256MB } from '../walk.ts';

export interface LastWords {
  /** The checkpoint that gave the item its last words, and when that work ended. */
  checkpoint: string;
  time: string;
  offset: Offset;
  item: Item;
}

/** The id is the first key of a line and needs no escaping. */
const idOf = (line: string): string => line.slice(7, line.indexOf('"', 7));

/** Every item of a history once, as it was said last. `entries` are the checkpoints, the oldest first. */
export async function lastWords(store: Store, entries: Entry[]): Promise<LastWords[]> {
  const blobs = readMany(store, entries.flatMap(({ id, parents }) => [id, ...parents].map((commit) => `${commit}:items.jsonl`)));
  const linesOf = remember((text) => new Set(text.split('\n').filter(Boolean)));
  const next = async (): Promise<Set<string>> => {
    const { value } = await blobs.next();
    if (!value) throw new CheckpointError('FORM', 'The store holds a commit that is not a checkpoint; `checkpoint verify` names it.');
    return linesOf(value.text, value.id);
  };
  const said = new Map<string, LastWords & { line: string }>();
  const keep = upTo256MB('What the items of this history say');
  const last = new Map<string, string>();
  // For each item the checkpoints in which it stands closed, with its line there.
  const closed = new Map<string, Map<string, string>>();
  const firstParent = new Map(entries.map(({ id, parents }) => [id, parents[0]]));
  for (const { id, parents, happened, offset } of entries) {
    const now = await next();
    const before: Set<string>[] = [];
    for (let count = 0; count < parents.length; count++) before.push(await next());
    for (const read of now) {
      // What a parent has already was not said here.
      if (before.some((lines) => lines.has(read))) {
        const known = said.get(read);
        noteEnd(known?.item, id, known?.line ?? read);
        continue;
      }
      const line = byItself(read);
      keep(line.length);
      const item = readItems(`${line}\n`)[0]!;
      said.set(line, { checkpoint: id, time: happened.to, offset, item, line });
      last.set(item.id, line);
      noteEnd(item, id, line);
    }
    if (parents.length > 1) settle(now, before, parents);
  }
  return [...last.values()].map((line) => said.get(line)!);

  function noteEnd(item: Item | undefined, commit: string, line: string): void {
    if (!item || !isClosed(item)) return;
    const ends = closed.get(item.id) ?? new Map<string, string>();
    closed.set(item.id, ends.set(commit, line));
  }

  /** How an item ended last on the line of one parent, looked for as far back as the brief does. */
  function endOn(parent: string | undefined, ends: Map<string, string>): string | undefined {
    let at = parent;
    for (let step = 0; at !== undefined && step < LOOK_BACK; step++, at = firstParent.get(at)) {
      const line = ends.get(at);
      if (line !== undefined) return line;
    }
    return undefined;
  }

  /** A merge took the words of one side. Those of the other side are not the last ones, also when they are younger. */
  function settle(now: Set<string>, before: Set<string>[], parents: string[]): void {
    const isLost = (line: string | undefined): boolean => line !== undefined && !now.has(line) && before.some((lines) => lines.has(line));
    const here = new Map([...now].map((line) => [idOf(line), line]));
    for (const id of new Set(before.flatMap((lines) => [...lines]).map(idOf))) {
      if (!isLost(last.get(id))) continue;
      // It is not here at all when the merge took the side that had closed it some checkpoints ago.
      const ends = closed.get(id);
      const taken = here.get(id) ?? (ends && (endOn(parents[0], ends) ?? [...ends.values()].at(-1)));
      if (taken !== undefined && said.has(taken)) last.set(id, taken);
    }
    // Both sides ended it, in different ways, and both went on: it stands in none of the three. Our end is the one that was taken.
    for (const [id, ends] of closed) {
      if (ends.size < 2 || here.has(id)) continue;
      const [ours, theirs] = [endOn(parents[0], ends), endOn(parents[1], ends)];
      if (ours !== undefined && ours !== theirs && last.get(id) === theirs) last.set(id, ours);
    }
  }
}
