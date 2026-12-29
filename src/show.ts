import { findLine } from './blame.ts';
import { shownItem } from './form/read.ts';
import type { Checkpoint, Item } from './form/types.ts';
import { loadCheckpoint, readMany } from './git/objects.ts';
import { resolveRef } from './git/refs.ts';
import { gitText } from './git/run.ts';
import type { Store } from './git/store.ts';
import { compareItems, isClosed, pairBySource, type Comparison, type Pair } from './items/compare.ts';
import { countRows } from './record/files.ts';
import type { Offset } from './times.ts';

export interface Shown extends Checkpoint {
  /** The clock of the checkpoint, like `-08:00`. */
  offset: Offset;
  /** How many rows of record lie beside it on this computer, or null when there is no record. */
  record_rows: number | null;
}

export async function show(store: Store, ref = 'main'): Promise<Shown> {
  const found = await loadCheckpoint(store, await resolveRef(store, ref));
  return { ...found, record_rows: countRows(store, found.id) };
}

export interface Difference extends Comparison {
  /** Items that are gone, as they ended: done, dropped, superseded or taken back. One that did not end on the way to the other checkpoint stands as it was. */
  gone: Item[];
  /** Items that only one of the two has, and that come from the same place: likely one matter under two ids. They stand neither in `new` nor in `gone`. */
  by_source: Pair[];
  from: string | null;
  to: string;
  /** The clock of the newer one. */
  offset: Offset;
  /** The two pictures, or null when they are the same. */
  state: { old: string; now: string } | null;
}

/** Compares two checkpoints item by item. With one name it compares that one with its first parent. */
export async function diff(store: Store, a: string, b?: string): Promise<Difference> {
  const after = await loadCheckpoint(store, await resolveRef(store, b ?? a));
  const from = b === undefined ? (after.envelope.parents[0] ?? null) : await resolveRef(store, a);
  const before = from === null ? { state: '', items: [] } : await loadCheckpoint(store, from);
  const state = before.state === after.state ? null : { old: before.state, now: after.state };
  const compared = compareItems(before.items, after.items);
  const gone = from === null ? [] : await howTheyEnded(store, from, after.id, compared.gone);
  return { from, to: after.id, offset: after.offset, state, ...pairBySource({ ...compared, gone }) };
}

/** An item that ended between the two stands closed in the checkpoint that ended it. The own line of the newer one counts first, as in `brief`. */
async function howTheyEnded(store: Store, from: string, to: string, gone: Item[]): Promise<Item[]> {
  const waiting = new Set(gone.filter((item) => !isClosed(item)).map(({ id }) => id));
  if (waiting.size === 0) return gone;
  const walk = async (...how: string[]): Promise<string[]> => (await gitText(store.dir, ['rev-list', '--topo-order', ...how, to, `^${from}`, '--'])).split('\n').filter(Boolean);
  const commits = [...new Set([...(await walk('--first-parent')), ...(await walk())])];
  const ended = new Map<string, Item>();
  for await (const blob of readMany(store, commits.map((commit) => `${commit}:items.jsonl`), 50)) {
    if (waiting.size === 0) break;
    for (const id of waiting) {
      const line = findLine(blob?.text ?? '', id);
      const item = line === null ? null : shownItem(line);
      if (!item || !isClosed(item)) continue;
      ended.set(id, item);
      waiting.delete(id);
    }
  }
  return gone.map((item) => ended.get(item.id) ?? item);
}
