import { CheckpointError } from './errors.ts';
import { makeFilter } from './filter/filter.ts';
import { loadRules } from './filter/rules.ts';
import { storedFault } from './form/schema.ts';
import { add, counter, rank, type Counted } from './find/bm25.ts';
import { lastWords, type LastWords } from './find/items.ts';
import { onlyLetters, wordReader } from './find/words.ts';
import { itemFault } from './form/check.ts';
import type { Item, LeftOut } from './form/types.ts';
import type { Store } from './git/store.ts';
import { graph } from './history.ts';
import { parseJson } from './json.ts';
import { recordText } from './record/files.ts';
import { cleanRows, rowFault, type Row } from './record/rows.ts';
import type { Offset } from './times.ts';

export interface FindOptions {
  /** How many items, and how many places in the records. */
  limit?: number;
  /** Only what belongs to this branch. */
  branch?: string;
  /** Only one of the two. */
  only?: 'items' | 'rows';
}
export interface FoundRow extends Row {
  checkpoint: string;
  /** The clock of the checkpoint. A row keeps none of its own. */
  offset: Offset;
}
export interface Found {
  /** The best one first. */
  items: LastWords[];
  /** The rows of the best places, in the order of time. */
  rows: FoundRow[];
  /** What the filter of today kept back. */
  left_out: LeftOut;
  /** Records that could not be read. `verify` names them. */
  broken_records: number;
}

export const PLACES = 6;
/** A short row is only understood by its neighbours, so five of them are one place, and the places overlap. */
const ROWS = 5;
const STEP = 3;

/** Searches the items and the records by their words, without a model and without an index. */
export async function find(store: Store, question: string, options: FindOptions = {}): Promise<Found> {
  const { limit = PLACES, only } = options;
  const read = wordReader();
  const words = [...new Set(read(question))];
  if (words.length === 0) throw new CheckpointError('QUESTION', 'The question has no word that can be looked for. Name the matter, for example "shipping cost".');
  const count = counter(words, read);
  const weak = onlyLetters(words);
  const rules = loadRules(store);
  const entries = (await graph(store, options.branch === undefined ? {} : { ref: options.branch })).reverse();
  const found: Found = { items: [], rows: [], left_out: { keys: 0, rules: 0 }, broken_records: 0 };

  if (only !== 'rows') {
    const all = await lastWords(store, entries);
    const best = rank(all.map(({ item }) => count(textOf(item))), weak).slice(0, limit).map((index) => all[index]!);
    found.items = best.filter(({ item }) => {
      if (itemFault(item, 'An item')) throw new CheckpointError('FORM', 'The store holds an item that does not keep the form; `checkpoint verify` names it.');
      // The owner may have written a new rule since it was saved.
      const filter = makeFilter(rules);
      const { items } = filter.draft({ items: [item] }) as { items: Item[] };
      addTo(found.left_out, filter.leftOut);
      return items.length === 1;
    });
  }
  if (only !== 'items') {
    const { records, broken } = readRecords(store, entries.map(({ id }) => id), count);
    found.broken_records = broken;
    const offsets = new Map(entries.map(({ id, offset }) => [id, offset]));
    for (const { checkpoint, rows } of bestRows(records, limit, weak)) {
      if (rows.some((row) => storedFault((one) => rowFault(one, 'A row'), row))) {
        found.broken_records += 1;
        continue;
      }
      const clean = cleanRows(makeFilter(rules), rows);
      addTo(found.left_out, clean.left_out);
      found.rows.push(...clean.rows.map((row) => ({ checkpoint, offset: offsets.get(checkpoint)!, ...row })));
    }
    found.rows.sort((a, b) => Date.parse(a.time) - Date.parse(b.time) || a.n - b.n);
  }
  return found;
}

const textOf = ({ id, text, reason, quote, who }: Item): string => [id.replace(/[:~]/g, ' '), text, reason, quote, who].join(' ');

function addTo(sum: LeftOut, more: LeftOut): void {
  sum.keys += more.keys;
  sum.rules += more.rules;
}

interface Counts {
  checkpoint: string;
  rows: Row[];
  counted: Counted[];
}

function readRecords(store: Store, ids: string[], count: (text: string) => Counted): { records: Counts[]; broken: number } {
  const records: Counts[] = [];
  let broken = 0;
  for (const checkpoint of ids) {
    try {
      const text = recordText(store, checkpoint);
      if (text === null) continue;
      // `save` checked every row. Here only those are checked again that will be shown.
      const rows = text.trimEnd().split('\n').map(parseJson) as Row[];
      records.push({ checkpoint, rows, counted: rows.map((row) => count(row.text)) });
    } catch {
      broken++;
    }
  }
  return { records, broken };
}

/** The rows of the best places, by record. A row that two places share, or two records, is there once. */
function bestRows(records: Counts[], limit: number, weak: boolean[]): { checkpoint: string; rows: Row[] }[] {
  const places = records.flatMap((record) => {
    const starts = Array.from({ length: Math.max(1, Math.ceil((record.rows.length - ROWS) / STEP) + 1) }, (_, index) => index * STEP);
    return record.rows.length === 0 ? [] : starts.map((start) => ({ record, start, counted: add(record.counted.slice(start, start + ROWS)) }));
  });
  const seen = new Set<string>();
  const chosen = new Map<Counts, Set<number>>();
  let taken = 0;
  for (const index of rank(places.map(({ counted }) => counted), weak)) {
    if (taken === limit) break;
    const { record, start } = places[index]!;
    const fresh = record.rows.slice(start, start + ROWS).map((row, offset) => ({ at: start + offset, key: `${row.time} ${row.n} ${row.text}` })).filter(({ key }) => !seen.has(key));
    if (fresh.length === 0) continue;
    taken++;
    const rows = chosen.get(record) ?? new Set();
    chosen.set(record, rows);
    for (const { at, key } of fresh) {
      seen.add(key);
      rows.add(at);
    }
  }
  return [...chosen].map(([{ checkpoint, rows }, at]) => ({ checkpoint, rows: rows.filter((_, index) => at.has(index)) }));
}
