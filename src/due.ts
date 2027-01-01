import type { Item } from './form/types.ts';
import { loadCheckpoint } from './git/objects.ts';
import { resolveRef } from './git/refs.ts';
import type { Store } from './git/store.ts';
import { endOf, utc } from './times.ts';

export interface DueOptions {
  ref?: string;
  /** Leaves out what comes later than this many milliseconds from now. What is late always stands there. */
  withinMs?: number;
  now?: Date;
}
export interface DueItem {
  item: Item;
  /** The first moment at which it is late, in UTC: for a day its end by the clock that it names. */
  ends: string;
  late: boolean;
}
export interface Due {
  checkpoint: string;
  branch: string;
  now: string;
  items: DueItem[];
}

/** The open items with a date, the soonest first, as one checkpoint has them. */
export async function due(store: Store, { ref = 'main', withinMs = Infinity, now = new Date() }: DueOptions = {}): Promise<Due> {
  const { id, envelope, items: all } = await loadCheckpoint(store, await resolveRef(store, ref));
  const at = now.getTime();
  const items = all
    .flatMap((item) => (item.due !== undefined && item.status === 'open' ? [{ item, end: endOf(item.due) }] : []))
    .filter(({ end }) => end - at <= withinMs)
    .sort((a, b) => a.end - b.end || (a.item.id < b.item.id ? -1 : 1))
    .map(({ item, end }): DueItem => ({ item, ends: utc(end), late: end <= at }));
  return { checkpoint: id, branch: envelope.branch, now: utc(now), items };
}
