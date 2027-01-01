import { lstatSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Script } from 'node:vm';
import { CheckpointError } from '../errors.ts';
import { DENSE } from '../form/letters.ts';
import type { Store } from '../git/store.ts';
import { parseJson } from '../json.ts';

export interface Rule {
  name: string;
  words?: string[];
  patterns?: string[];
}

const isTexts = (value: unknown): value is string[] => Array.isArray(value) && value.every((entry) => typeof entry === 'string' && entry.trim() !== '');

// Letters that stand right beside a word without belonging to it: scripts without spaces, and Korean, which writes endings onto its words.
const CLOSE = `[${DENSE}\\uac00-\\ud7a3]`;
const besideClose = new RegExp(`(?<=${CLOSE})[\\s_-]+|[\\s_-]+(?=${CLOSE})`, 'gu');
const nextToClose = new RegExp(`(?<=${CLOSE})(?=.)|(?<=.)(?=${CLOSE})`, 'gu');
const LETTER = `(?!${CLOSE})[\\p{L}\\p{N}]`;

/**
 * A word matches as a whole: no letter stands right before or behind it. Letters of the scripts above match wherever
 * they stand, with or without a space or a line break between them.
 */
function wordPattern(words: string): RegExp {
  const word = plain(words).trim().replace(/^[\s_-]+|[\s_-]+$/gu, '').replace(besideClose, '');
  const pattern = word
    .replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&')
    .replace(/[\s_-]+/gu, '[\\s_-]+')
    .replace(nextToClose, '[\\s_-]*');
  const [first, last] = [new RegExp(`^${CLOSE}`, 'u').test(word), new RegExp(`${CLOSE}$`, 'u').test(word)];
  return new RegExp(`${first ? '' : `(?<!${LETTER})`}${pattern}${last ? '' : `(?!${LETTER})`}`, 'iu');
}

// NFKC sorts the marks behind a letter, and for a hundred thousand of them that takes minutes. No language puts 30 on one.
// U+034F ends such a row, and is itself a letter that nobody sees. The two others become marks only in NFKC.
const MARKS = /[\p{M}\uff9e\uff9f]{30}/gu;

/** Undoes what hides a word from a plain comparison: all letters that nobody sees, as in form/shown.ts, other widths, line breaks. */
export function plain(text: string): string {
  return text.replace(MARKS, '$&\u034f').normalize('NFKC').replace(/[\p{Default_Ignorable_Code_Point}\ufff9-\ufffb]/gu, '').replace(/\s+/gu, ' ');
}

/** The patterns that can take for ever on a short text, with the number of their rule. */
const slow = new WeakMap<RegExp, number>();
/** One that only repeats single letters a fixed number of times has no choice, so it tries one way. */
const isQuick = (pattern: string): boolean => !/[*+?|]|\{\d+,|\)\{/.test(pattern.replace(/\\[^]|\(\?(?:[:=!]|<[=!])/g, (found) => (/^\\[\dk]/.test(found) ? '*' : '')));
function noteSlow(rule: RegExp, number: number): RegExp {
  if (!isQuick(rule.source)) slow.set(rule, number);
  return rule;
}

/** What `guard` runs. Only the clock of `vm` stops a pattern that is at work. */
const KEY = Symbol.for('codmir.checkpoint.guard');
const guard = new Script(`globalThis[Symbol.for('codmir.checkpoint.guard')]()`);
const SECONDS = 3;
let inside = false;

/**
 * Does some work with the rules. A store from another computer brings rules of its own, and a pattern in them can try so
 * many ways that it never ends. `letters` is how long the texts are: for long ones there is more time.
 */
export function inTime<T>(rules: RegExp[], letters: number, work: () => T): T {
  if (inside || !rules.some((rule) => slow.has(rule))) return work();
  let answer: { value: T } | undefined;
  inside = true;
  const place = globalThis as unknown as Record<symbol, unknown>;
  place[KEY] = () => void (answer = { value: work() });
  try {
    guard.runInThisContext({ timeout: SECONDS * 1000 + Math.ceil(letters / 200) });
    return answer!.value;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ERR_SCRIPT_EXECUTION_TIMEOUT') throw error;
    const numbers = [...new Set(rules.flatMap((rule) => slow.get(rule) ?? []))];
    throw new CheckpointError('RULES', `rules.json cannot be used, so nothing is written: a pattern takes more than ${SECONDS} seconds for one text. Look at rule number ${numbers.slice(0, 5).join(', ')}.`);
  } finally {
    inside = false;
    delete place[KEY];
  }
}

/** Errors here give the number of a rule and never its words. */
export function compileRules(value: unknown): RegExp[] {
  const bad = (what: string): never => {
    throw new CheckpointError('RULES', `rules.json cannot be used, so nothing is written: ${what}.`);
  };
  const file = value as { rules?: unknown } | null;
  if (typeof file !== 'object' || file === null || !Array.isArray(file.rules) || Object.keys(file).length !== 1) {
    return bad('it must be {"rules": [...]}');
  }
  return file.rules.flatMap((entry: unknown, index) => {
    const rule = (typeof entry === 'object' && entry !== null ? entry : {}) as Rule;
    const { name, words = [], patterns = [], ...rest } = rule;
    const which = `rule number ${index + 1}`;
    if (typeof name !== 'string' || name === '') return bad(`${which} has no name`);
    if (Object.keys(rest).length > 0) return bad(`${which} has an unknown field`);
    if (!isTexts(words) || !isTexts(patterns) || words.length + patterns.length === 0) return bad(`${which} needs a list of words or patterns`);
    if (words.some((word) => !/[\p{L}\p{N}]/u.test(plain(word)))) return bad(`${which} has a word without letters`);
    try {
      return [...words.map(wordPattern), ...patterns.map((pattern) => noteSlow(new RegExp(pattern, 'iu'), index + 1))];
    } catch {
      return bad(`${which} has a pattern that is not a regular expression`);
    }
  });
}

/** `init` always makes the file. Without it `save` goes on with no rules, and nobody hears that the own ones are gone. */
export const hasRules = (store: Store): boolean => lstatSync(join(store.dir, 'rules.json'), { throwIfNoEntry: false }) !== undefined;
export const NO_RULES = 'The store has no file "rules.json", so the filter knows no words of your own. If you wrote rules, put the file back. If not, a file with {"rules": []} keeps `verify` from saying this.\n';

export function loadRules(store: Store): RegExp[] {
  let text: string;
  try {
    text = readFileSync(join(store.dir, 'rules.json'), 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw new CheckpointError('RULES', 'rules.json cannot be read, so nothing is written.');
  }
  let value: unknown;
  try {
    value = parseJson(text);
  } catch {
    throw new CheckpointError('RULES', 'rules.json is not valid JSON, so nothing is written.');
  }
  return compileRules(value);
}
