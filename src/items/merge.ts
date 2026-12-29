import type { Item } from '../form/types.ts';
import { sortItems } from '../form/write.ts';
import { byId, isClosed, same } from './compare.ts';

/** One item that both sides changed in different ways. Null stands for "not there". */
export interface Conflict {
  id: string;
  base: Item | null;
  ours: Item | null;
  theirs: Item | null;
}
export type Choice = 'ours' | 'theirs' | 'both' | Item;
export type Resolver = (conflict: Conflict) => Choice | null | undefined;

/** The base of an item can itself be in dispute, after merges that crossed. Then no side counts as unchanged. */
export type Base = Map<string, Item | 'disputed'>;

export interface ItemMerge {
  items: Item[];
  conflicts: Conflict[];
}

/** Merges three ways by id. `theirName` marks the second copy when both are kept. */
export function mergeItems(base: Base, ours: Item[], theirs: Item[], theirName: string, resolve?: Resolver): ItemMerge {
  const mine = byId(ours);
  const other = byId(theirs);
  const result = new Map<string, Item>();
  const conflicts: Conflict[] = [];
  for (const id of new Set([...mine.keys(), ...other.keys(), ...base.keys()])) {
    const [b, o, t] = [base.get(id), mine.get(id), other.get(id)];
    const known = b === 'disputed' ? undefined : b;
    let taken: Item | undefined;
    if (alike(known, o, t)) taken = o;
    else if (b !== 'disputed' && same(b, o)) taken = t;
    else if (b !== 'disputed' && same(b, t)) taken = o;
    else {
      const conflict: Conflict = { id, base: known ?? null, ours: o ?? null, theirs: t ?? null };
      const choice = resolve?.(conflict);
      if (!choice) {
        conflicts.push(conflict);
        continue;
      }
      if (choice === 'ours') taken = o;
      else if (choice === 'theirs') taken = t;
      else if (choice === 'both') {
        taken = o ?? t;
        if (o && t) {
          const copy = freeId(`${id}~${theirName}`, [mine, other, result]);
          result.set(copy, { ...t, id: copy, contradicts: [...new Set([...t.contradicts, id])] });
        }
      } else taken = { ...choice, id };
    }
    if (taken) result.set(id, taken);
  }
  return { items: sortItems([...result.values()]), conflicts };
}

/**
 * Whether both sides say the same. When both closed an item, or both brought it, the moment differs by itself and is
 * no contradiction. Nor is it one when two agents gave it the same new words, each at their own time. For what still holds,
 * `valid_to` is a statement and counts, and so does `valid_from` when nobody gave new words.
 */
function alike(base: Item | undefined, ours: Item | undefined, theirs: Item | undefined): boolean {
  if (!ours || !theirs) return ours === theirs;
  const isNew = !base || [ours, theirs].every(({ text, quote }) => text !== base.text || quote !== base.quote);
  const bare = (item: Item): Item => ({ ...item, changed_by: null, valid_from: isNew ? '' : item.valid_from, valid_to: isClosed(item) ? null : item.valid_to });
  return same(bare(ours), bare(theirs));
}

function freeId(wish: string, taken: Map<string, Item>[]): string {
  const start = wish.slice(0, 110);
  for (let number = 1; ; number++) {
    const id = number === 1 ? start : `${start}~${number}`;
    if (!taken.some((items) => items.has(id))) return id;
  }
}

/** Closed items that our own tip has shown already do not stand a second time. */
export function dropShown(items: Item[], ours: Item[]): Item[] {
  const shown = byId(ours);
  return items.filter((item) => !(isClosed(item) && same(shown.get(item.id), item)));
}
