import { CheckpointError } from '../errors.ts';
import type { LeftOut } from '../form/types.ts';
import type { Store } from '../git/store.ts';
import { anyHits, loadRules, plain, together } from './rules.ts';
import { looksLikeKey } from './shapes.ts';

/** Takes out what shall stand nowhere, before anything is checked or written, and only counts it. */
export interface Filter {
  leftOut: LeftOut;
  hit(text: string): keyof LeftOut | null;
  /** For work with many texts that can be begun again: one clock for all of them. */
  together<T>(letters: number, work: () => T): T;
  /** The text, or the other one when the text has a hit. */
  line<T>(text: string, instead: T): string | T;
  state(text: string): string;
  draft(draft: unknown): unknown;
}

export const NO_TITLE = 'Untitled';
export const NO_NAME = 'unnamed';
export const NO_REASON = 'The reason was left out.';

const keyBlock = /-----BEGIN (?=[^-\n]*PRIVATE KEY)[^-\n]*-----[\s\S]*?(?:-----END [^-\n]*-----|$)/g;

type Part = Record<string, unknown>;
const isPart = (value: unknown): value is Part => typeof value === 'object' && value !== null && !Array.isArray(value);

function* textsIn(value: unknown): Generator<string> {
  if (typeof value === 'string') yield value;
  else if (typeof value === 'object' && value !== null) {
    for (const [key, part] of Object.entries(value)) {
      if (!Array.isArray(value)) yield key;
      yield* textsIn(part);
    }
  }
}

export function makeFilter(rules: RegExp[]): Filter {
  const leftOut: LeftOut = { keys: 0, rules: 0 };

  /** The last text without a hit. A piece in which nothing was dropped comes here twice, and it can be very long. */
  let clean: string | undefined;

  function hit(text: string): keyof LeftOut | null {
    if (text === clean) return null;
    const found = look(text);
    if (!found) clean = text;
    return found;
  }

  function look(text: string): keyof LeftOut | null {
    const flat = plain(text);
    if (looksLikeKey(flat)) return 'keys';
    return anyHits(rules, text, flat) ? 'rules' : null;
  }

  function line<T>(text: string, instead: T): string | T {
    const found = hit(text);
    if (!found) return text;
    leftOut[found] += 1;
    return instead;
  }

  /** Drops the sentences with a hit. When the hit lies across sentences, the whole piece goes. */
  function sentences(text: string): string {
    if (!hit(text)) return text;
    const rest = text.split(/(?=\S)(?<=[.!?]\s+|[。！？])/u).filter((sentence) => line(sentence, null) !== null).join('').trimEnd();
    if (!/[\p{L}\p{N}]/u.test(rest)) return '';
    return line(rest, '');
  }

  function paragraph(text: string): string {
    const lines = text.split('\n').map(sentences).filter((entry) => entry.trim() !== '');
    const rest = lines.join('\n');
    return hit(rest) ? sentences(lines.join(' ')) : rest;
  }

  function state(text: string): string {
    const blocks = text.replace(/\r\n?/g, '\n').replace(keyBlock, () => {
      leftOut.keys += 1;
      return '';
    });
    const kept: string[] = [];
    for (const part of blocks.split(/\n\s*\n/u).map(paragraph)) {
      if (part.trim() === '') continue;
      const before = kept.at(-1);
      // For example a heading "Token" and the token below it.
      const across = before === undefined ? null : hit(`${before}\n${part}`);
      if (across) {
        leftOut[across] += 1;
        kept.pop();
      } else kept.push(part);
    }
    return kept.join('\n\n');
  }

  function itemHit(item: unknown): keyof LeftOut | null {
    for (const text of textsIn(item)) {
      const found = hit(text);
      if (found) return found;
    }
    if (!isPart(item)) return null;
    // A word like "token" can stand in one field and the token in the next one.
    return hit(['id', 'text', 'quote', 'reason', 'who'].map((key) => item[key]).filter((text) => typeof text === 'string').join(' '));
  }

  /** Drops the lines with a hit, and all of them when only together they give one. */
  function lines(list: unknown[]): unknown[] {
    const kept = list.filter((entry) => typeof entry !== 'string' || line(entry, null) !== null);
    const across = hit(kept.filter((entry) => typeof entry === 'string').join(' '));
    if (!across) return kept;
    leftOut[across] += 1;
    return [];
  }

  function envelope(value: Part): Part {
    const result = { ...value };
    if (typeof result['branch'] === 'string' && hit(result['branch'])) {
      throw new CheckpointError('REFUSED', 'The filter does not allow the name of this branch.');
    }
    if (typeof result['title'] === 'string') result['title'] = line(result['title'], NO_TITLE);
    if (Array.isArray(result['lines'])) result['lines'] = lines(result['lines']);
    if (typeof result['session'] === 'string') result['session'] = line(result['session'], null);
    if (isPart(result['agent'])) {
      const agent = { ...result['agent'] };
      if (typeof agent['name'] === 'string') agent['name'] = line(agent['name'], NO_NAME);
      if (typeof agent['model'] === 'string') agent['model'] = line(agent['model'], null);
      result['agent'] = agent;
    }
    if (isPart(result['source'])) {
      const found = [...textsIn(result['source'])].map(hit).find((entry) => entry !== null);
      if (found) {
        leftOut[found] += 1;
        result['source'] = null;
      }
    }
    return result;
  }

  function draft(value: unknown): unknown {
    if (!isPart(value)) return value;
    const result = { ...value };
    if (isPart(result['envelope'])) result['envelope'] = envelope(result['envelope']);
    if (typeof result['state'] === 'string') result['state'] = state(result['state']);
    if (Array.isArray(result['items'])) {
      result['items'] = result['items'].filter((item: unknown) => {
        const found = itemHit(item);
        if (found) leftOut[found] += 1;
        return found === null;
      });
    }
    return result;
  }

  return {
    leftOut,
    hit,
    together: (letters, work) => together(rules, letters, work),
    line,
    state,
    draft(value) {
      const before = { ...leftOut };
      return together(rules, 0, () => {
        Object.assign(leftOut, before);
        return draft(value);
      });
    },
  };
}

export const openFilter = (store: Store): Filter => makeFilter(loadRules(store));

/** For a name that cannot be replaced by another word. */
export function refuseHit(filter: Filter, name: string, what: string): void {
  if (filter.hit(name)) throw new CheckpointError('REFUSED', `The filter does not allow ${what}.`);
}
