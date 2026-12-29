import type { Checkpoint } from './form/types.ts';
import { loadCheckpoint } from './git/objects.ts';
import { resolveRef } from './git/refs.ts';
import type { Store } from './git/store.ts';
import { compareItems, type Comparison } from './items/compare.ts';
import { countRows } from './record/files.ts';

export interface Shown extends Checkpoint {
  /** How many rows of record lie beside it on this computer, or null when there is no record. */
  record_rows: number | null;
}

export async function show(store: Store, ref = 'main'): Promise<Shown> {
  const found = await loadCheckpoint(store, await resolveRef(store, ref));
  return { ...found, record_rows: countRows(store, found.id) };
}

export interface Difference extends Comparison {
  from: string | null;
  to: string;
  /** The two pictures, or null when they are the same. */
  state: { old: string; now: string } | null;
}

/** Compares two checkpoints item by item. With one name it compares that one with its first parent. */
export async function diff(store: Store, a: string, b?: string): Promise<Difference> {
  const after = await loadCheckpoint(store, await resolveRef(store, b ?? a));
  const from = b === undefined ? (after.envelope.parents[0] ?? null) : await resolveRef(store, a);
  const before = from === null ? { state: '', items: [] } : await loadCheckpoint(store, from);
  const state = before.state === after.state ? null : { old: before.state, now: after.state };
  return { from, to: after.id, state, ...compareItems(before.items, after.items) };
}
