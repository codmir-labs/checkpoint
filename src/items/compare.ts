import type { Counts, Item, Kind } from '../form/types.ts';
import { writeItem } from '../form/write.ts';

/** What is true until somebody says otherwise. It holds, while goals, tasks and questions are open. */
export const LASTING = new Set<Kind>(['decision', 'fact', 'rule', 'lesson']);

/** A closed item stands in the checkpoint that closes it and is gone from the next one. */
export const isClosed = (item: Item): boolean => item.status !== 'open' && item.status !== 'holds';

export const same = (a: Item | undefined, b: Item | undefined): boolean => a === b || (!!a && !!b && writeItem(a) === writeItem(b));

export const byId = (items: Item[]): Map<string, Item> => new Map(items.map((item) => [item.id, item]));

export interface Changed {
  id: string;
  fields: (keyof Item)[];
  old: Item;
  now: Item;
}
export interface Comparison {
  new: Item[];
  changed: Changed[];
  closed: Item[];
  taken_back: Item[];
  gone: Item[];
}

/** Gives each item exactly one word, the first that fits: taken back, closed, new, changed, gone. */
export function compareItems(before: Item[], after: Item[]): Comparison {
  const result: Comparison = { new: [], changed: [], closed: [], taken_back: [], gone: [] };
  const old = byId(before);
  for (const now of after) {
    const was = old.get(now.id);
    old.delete(now.id);
    if (was && same(was, now)) continue;
    if (now.status === 'taken_back' && was?.status !== 'taken_back') result.taken_back.push(now);
    else if (isClosed(now) && !(was && isClosed(was))) result.closed.push(now);
    else if (!was) result.new.push(now);
    else {
      const fields = ([...new Set([...Object.keys(now), ...Object.keys(was)])] as (keyof Item)[]).filter((key) => JSON.stringify(now[key]) !== JSON.stringify(was[key]));
      result.changed.push({ id: now.id, fields, old: was, now });
    }
  }
  result.gone = [...old.values()];
  return result;
}

export function countChanges(c: Comparison): Counts {
  return { new: c.new.length, changed: c.changed.length, closed: c.closed.length, taken_back: c.taken_back.length };
}

export interface Pair {
  old: Item;
  now: Item;
  /** The places that both name. */
  source: string[];
}

/**
 * Two memories can hold one matter under two ids. What is left over when the ids are paired is paired by its `source`:
 * two items of one kind that name the same places, those with the most of them first. What ended needs no partner.
 */
export function pairBySource<T extends Pick<Comparison, 'new' | 'gone'>>(compared: T): T & { by_source: Pair[] } {
  const open = compared.gone.filter((item) => !isClosed(item) && item.source.length > 0);
  const pairs = open
    .flatMap((old) => compared.new.filter((now) => now.kind === old.kind).map((now): Pair => ({ old, now, source: old.source.filter((place) => now.source.includes(place)) })))
    .filter(({ source }) => source.length > 0)
    .sort((a, b) => b.source.length - a.source.length);
  const taken = new Set<Item>();
  const by_source = pairs.filter(({ old, now }) => {
    if (taken.has(old) || taken.has(now)) return false;
    taken.add(old).add(now);
    return true;
  });
  const alone = (item: Item): boolean => !taken.has(item);
  return { ...compared, new: compared.new.filter(alone), gone: compared.gone.filter(alone), by_source };
}
