import { CheckpointError } from './errors.ts';
import { fault } from './form/schema.ts';
import type { Draft, DraftItem } from './form/types.ts';
import type { Row } from './record/rows.ts';

export interface WrittenOptions {
  /** What the draft needs and the model does not know. Without `happened` it is the time of the first and the last row, with the offset that they have in `record`. `readRecord` gives rows in UTC. */
  envelope: Omit<Draft['envelope'], 'title'>;
  /** The rows that the model was given. `source` is looked up in them. */
  record?: Row[];
}
interface Answer {
  title: string;
  state: string;
  items: (DraftItem & { rows: number[] })[];
}

const refuse = (what: string): never => {
  throw new CheckpointError('FORM', `The answer cannot be used: ${what}`);
};

/**
 * Turns the answer to the prompt in docs/WRITING.md into a draft for `save` with `changes`. A text may have a code fence
 * and other words around the answer. No message repeats a piece of it.
 */
export function readWritten(answer: unknown, { envelope, record }: WrittenOptions): Draft {
  const value = completed(typeof answer === 'string' ? findAnswer(answer) : answer);
  const found = fault('written', value, 'answer');
  if (found) refuse(found);
  const { title, state, items } = value as Answer;
  const places = record && new Map(record.map(({ n, source }) => [n, source]));
  const times = (record ?? []).map(({ time }) => time).toSorted((a, b) => Date.parse(a) - Date.parse(b));
  return {
    envelope: { ...(times.length > 0 && { happened: { from: times[0]!, to: times.at(-1)! } }), ...envelope, title },
    state,
    items: items.map(({ rows, ...item }, index) => {
      const strange = places && rows.find((n) => !places.has(n));
      if (strange !== undefined) refuse(`answer.items[${index}].rows names the row ${strange}, and the record has no such row.`);
      // Several rows often come from the same turn, and a row may have no source.
      const source = [...new Set(rows.map((n) => places?.get(n)).filter((place) => place !== undefined))];
      // Null and [] mean that this stretch says nothing about it. Left out of the draft, a known item keeps what it has.
      return Object.fromEntries(Object.entries({ ...item, source }).filter(([, part]) => part !== null && part.length > 0)) as unknown as DraftItem;
    }),
  };
}

type Part = Record<string, unknown>;
const isPart = (value: unknown): value is Part => typeof value === 'object' && value !== null && !Array.isArray(value);

/** What a model leaves out when it has nothing to say there means the same as null or an empty list. */
function completed(value: unknown): unknown {
  if (!isPart(value) || !Array.isArray(value['items'])) return value;
  const items = value['items'].map((item: unknown) => {
    if (!isPart(item)) return item;
    const kind = typeof item['id'] === 'string' ? item['id'].split(':')[0] : undefined;
    return { kind, quote: null, rows: [], reason: null, supersedes: [], ...item };
  });
  return { ...value, items };
}

/** The one object in a text that has items and a state. */
function findAnswer(text: string): unknown {
  const found: unknown[] = [];
  // Of several places that break, the one after the longest piece is that of the answer. The others are signs in the words around it.
  let broken = { end: -1, length: -1 };
  for (let at = text.indexOf('{'); at >= 0; at = text.indexOf('{', at)) {
    const { end, whole } = scan(text, at);
    if (whole) {
      const value: unknown = JSON.parse(text.slice(at, end));
      if (isPart(value) && (Object.hasOwn(value, 'items') || Object.hasOwn(value, 'state'))) found.push(value);
    } else if (end - at > broken.length) broken = { end, length: end - at };
    at = Math.max(end, at + 1);
  }
  if (found.length > 1) refuse('there are two of them in the text.');
  if (found.length === 1) return found[0];
  if (broken.end < 0) return refuse('there is no JSON object in the text.');
  const lines = text.slice(0, broken.end).split('\n');
  const place = `line ${lines.length}, letter ${[...lines.at(-1)!].length + 1}`;
  return refuse(broken.end >= text.trimEnd().length ? `it breaks off in ${place}.` : `it is not valid JSON at ${place}.`);
}

const SPACE = /[ \t\r\n]*/y;
/** A text without its closing sign. A pattern with that sign would try every way to cut the letters when it is missing, and that takes for ever. */
const OPEN_STRING = /"(?:[^"\\\u0000-\u001f]+|\\(?:["\\/bfnrt]|u[0-9a-fA-F]{4}))*/y;
const PLAIN = /-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?|true|false|null/y;

/** Goes through one JSON value and gives where it ends, or the place where it stops being one. `JSON.parse` does not always say that. */
function scan(text: string, from: number): { end: number; whole: boolean } {
  let at = from;
  const pass = (pattern: RegExp): boolean => {
    pattern.lastIndex = at;
    const found = pattern.exec(text);
    if (found) at = pattern.lastIndex;
    return found !== null;
  };
  const letter = (one: string): boolean => {
    pass(SPACE);
    if (text[at] !== one) return false;
    at++;
    return true;
  };
  const word = (): boolean => {
    if (!pass(OPEN_STRING) || text[at] !== '"') return false;
    at++;
    return true;
  };
  const list = (close: string, entry: () => boolean): boolean => {
    if (letter(close)) return true;
    do if (!entry()) return false;
    while (letter(','));
    return letter(close);
  };
  const value = (depth: number): boolean => {
    pass(SPACE);
    if (depth > 50) return false;
    if (text[at] === '"') return word();
    if (letter('{')) return list('}', () => (pass(SPACE), text[at] === '"') && word() && letter(':') && value(depth + 1));
    if (letter('[')) return list(']', () => value(depth + 1));
    return pass(PLAIN);
  };
  const whole = value(0);
  return { end: at, whole };
}
