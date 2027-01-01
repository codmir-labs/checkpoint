import { CheckpointError } from '../errors.ts';
import type { DraftItem, Item, Kind, Status } from '../form/types.ts';
import { orderItem, sortItems } from '../form/write.ts';
import { dayBy, UTC, type Offset } from '../times.ts';
import { byId, isClosed, LASTING, same } from './compare.ts';
import { otherThan, rewords } from './words.ts';

export interface Laid {
  items: Item[];
  /** The ids of items that were taken back earlier and that the draft gives again in the same words. They stay so. */
  still_taken_back: string[];
  /** Items that another one replaced earlier and that a list gives again in the same words. They stay replaced. `by` is the other one. */
  still_superseded: { id: string; by: string | null }[];
}
export interface Before {
  /** Items that were taken back or replaced earlier and are gone from the parent. */
  ended?: Item[];
  /** The draft is a whole list, which says how everything stood when it was read. Otherwise each part is said on purpose. */
  whole?: boolean;
  /** The clock of the draft. A day that names none ends by it. */
  offset?: Offset;
}

/** Lays the items of a draft over those of the parent. `at` is when the work ended, `agent` who wrote the draft. */
export const layOver = (parent: Item[], draft: DraftItem[], at: string, agent: string): Item[] => layAndTell(parent, draft, at, agent).items;

/** The same, and says what of the draft did not count. */
export function layAndTell(parent: Item[], draft: DraftItem[], at: string, agent: string, { ended = [], whole = false, offset = UTC }: Before = {}): Laid {
  const old = byId(parent);
  const known = byId([...ended, ...parent]);
  const result = new Map(parent.filter((item) => !isClosed(item)).map((item) => [item.id, item]));
  const still: Omit<Laid, 'items'> = { still_taken_back: [], still_superseded: [] };
  // `{"id": "decision:x", "status": "holds"}` is enough to bring back what was replaced, also when it is gone from the parent.
  const broughtBack = ({ id, status }: DraftItem): Item | undefined =>
    !whole && (status === 'open' || status === 'holds') ? ended.find((item) => item.id === id && item.status === 'superseded') : undefined;
  const drafted = draft
    .map((part, index) => complete(part, old.get(part.id) ?? broughtBack(part), at, agent, index, offset))
    .filter((item, index) => {
      const part = draft[index]!;
      const last = known.get(item.id);
      if (!last || !repeats(part, item, last)) return true;
      if (last.status === 'taken_back') still.still_taken_back.push(item.id);
      else if (last.status === 'superseded' && (whole || part.status === undefined)) still.still_superseded.push({ id: item.id, by: /^By (\S+)\.$/.exec(last.reason ?? '')?.[1] ?? null });
      else return true;
      return false;
    });

  for (const item of drafted) {
    // It was closed in the parent already and the draft only repeats it: its time is over.
    if (isClosed(item) && same(old.get(item.id), item)) continue;
    result.set(item.id, item);
  }
  for (const item of drafted) {
    if (isClosed(item)) continue;
    for (const id of item.supersedes) {
      if (old.get(item.id)?.supersedes.includes(id)) continue;
      const replaced = result.get(id);
      if (!replaced || isClosed(replaced)) continue;
      result.set(id, { ...replaced, status: 'superseded', valid_to: replaced.valid_to ?? item.valid_from, reason: `By ${item.id}.` });
    }
  }
  return { items: sortItems([...result.values()]), ...still };
}

/**
 * Whether a part gives an item again that ended, in the same words: the list was copied before the end. One that was copied
 * since then says itself how the item ended, and a part without status and text only adds to it.
 */
const repeats = ({ status, text }: DraftItem, item: Item, old: Item): boolean =>
  (status === undefined ? text !== undefined : status !== old.status) && item.text === old.text && item.quote === old.quote;

/** Whether somebody said something else now: another quote, or without a quote another text. */
const saysAnew = (item: Item, old: Item): boolean => (item.quote === null ? item.text !== old.text : item.quote !== old.quote);

function complete(part: DraftItem, old: Item | undefined, at: string, agent: string, index: number, offset: Offset): Item {
  if (!old && (part.text === undefined || part.who === undefined)) {
    throw new CheckpointError('FORM', `draft.items[${index}] is not in the parent, so it needs a "text" and a "who".`);
  }
  const kind = part.id.slice(0, part.id.indexOf(':')) as Kind;
  const base: Item = old ?? {
    id: part.id,
    kind,
    text: '',
    status: LASTING.has(kind) ? 'holds' : 'open',
    who: '',
    changed_by: null,
    quote: null,
    valid_from: at,
    valid_to: null,
    supersedes: [],
    contradicts: [],
    source: [],
    sure: 'inferred',
    reason: null,
  };
  const due = dueOf(part, old, offset);
  const item = orderItem({ ...base, ...part, ...(due !== undefined && { due }), status: statusOf(part, kind, old, index) ?? base.status });
  // A quote stays with the one who said it.
  if (old && old.quote !== null && item.quote === old.quote) item.who = old.who;
  // A draft may carry `changed_by`, because lists are copied. What it says there does not count.
  item.changed_by = otherThan(item.who, old && rewords(part, old) ? agent : base.changed_by);
  if (isClosed(item) && item.valid_to === null) item.valid_to = at;
  // The day stands beside the quote, so it is the day of the quote. Without one it is that of the text. Nothing begins after its own end.
  if (old && part.valid_from === undefined && saysAnew(item, old) && !(item.valid_to !== null && item.valid_to < at)) item.valid_from = at;
  // An item that is opened again does not keep the end of its first life.
  if (old && isClosed(old) && !isClosed(item)) {
    if (part.valid_to === undefined) item.valid_to = null;
    if (part.reason === undefined) item.reason = null;
  }
  return item;
}

/** A day without a clock gets that of the draft. The day that the item has already keeps its own: somebody far away only carries it on. */
function dueOf({ due }: DraftItem, old: Item | undefined, offset: Offset): string | null | undefined {
  if (due == null || due.length > 10) return due;
  return old?.due !== undefined && old.due[10] !== 'T' && old.due.startsWith(due) ? old.due : dayBy(due, offset);
}

function statusOf({ status }: DraftItem, kind: Kind, old: Item | undefined, index: number): Status | undefined {
  // Models say "open" or "done" for a decision too, and there is only one thing they can mean.
  if (LASTING.has(kind) && (status === 'open' || status === 'done')) return 'holds';
  if (!LASTING.has(kind) && status === 'holds') {
    throw new CheckpointError('FORM', `draft.items[${index}] says "holds", but it is a ${kind}: that is "open" or "done". Only a decision, fact, rule or lesson holds.`);
  }
  // A list that is copied from the parent may repeat it.
  if (status === 'superseded' && old?.status !== 'superseded') {
    throw new CheckpointError('FORM', `draft.items[${index}] says "superseded", but only \`save\` sets that: name this item in "supersedes" of the new one.`);
  }
  return status;
}

/** How many items that still hold a whole list has forgotten. They are kept. */
export function countForgotten(parent: Item[], draft: DraftItem[]): number {
  const named = new Set(draft.map((item) => item.id));
  return parent.filter((item) => !isClosed(item) && !named.has(item.id)).length;
}
