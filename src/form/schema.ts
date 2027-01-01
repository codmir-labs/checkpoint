import { readFileSync } from 'node:fs';

// The library checks against the published schemas themselves, so code and schema cannot drift apart.
// This reads only the keywords that our schema uses and refuses all others.

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
type Schema = { [key: string]: Json };

type Parts = { [name: string]: Schema };
const partsOf = (name: string): Parts => (JSON.parse(readFileSync(new URL(`../../schema/${name}.schema.json`, import.meta.url), 'utf8')) as { $defs: Parts }).$defs;

// Each file stands for itself, so they share some parts. A test looks that these are the same.
const defs: Parts = { ...partsOf('record-0.1'), ...partsOf('draft-0.1'), ...partsOf('checkpoint-0.2') };
const notes = new Set(['$schema', '$id', '$defs', 'title', 'description']);
const patterns = new Map<string, RegExp>();

function matches(pattern: string, text: string): boolean {
  let regex = patterns.get(pattern);
  if (!regex) patterns.set(pattern, (regex = new RegExp(pattern, 'u')));
  return regex.test(text);
}

function typeOf(value: unknown): string {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  if (Number.isInteger(value)) return 'integer';
  return typeof value;
}

/** Names of fields come from the draft too. One that does not look like a name is not repeated. */
export function fieldName(name: string): string {
  return /^[A-Za-z_][A-Za-z_]{0,24}$/.test(name) ? `"${name}"` : 'with a strange name';
}

/** Gives the first fault as a sentence without the value, or null. */
export function fault(name: string, value: unknown, where: string): string | null {
  const schema = defs[name];
  if (!schema) throw new Error(`The schema has no part "${name}".`);
  return check(schema, value, where);
}

/**
 * The same for what is in a store already. Until version 0.1.5 a number could be larger than the form allows, and what
 * was written then stays readable: only what is new is refused for it.
 */
export function storedFault(look: (value: unknown) => string | null, value: unknown): string | null {
  const small = (_: string, part: unknown): unknown => (typeof part === 'number' ? Math.min(part, Number.MAX_SAFE_INTEGER) : part);
  return look(value) && look(JSON.parse(JSON.stringify(value), small));
}

function check(schema: Schema | false, value: unknown, where: string): string | null {
  if (schema === false) return `${where} cannot stand there: an item of this kind has none.`;
  for (const [word, rule] of Object.entries(schema)) {
    if (notes.has(word) || word === 'then') continue;
    const found = checkWord(word, rule as never, value, where, schema);
    if (found) return found;
  }
  return null;
}

function checkWord(word: string, rule: never, value: unknown, where: string, schema: Schema): string | null {
  const text = typeof value === 'string' ? value : null;
  const list = Array.isArray(value) ? value : null;
  const object = typeOf(value) === 'object' ? (value as Record<string, unknown>) : null;
  switch (word) {
    case '$ref':
      return fault((rule as string).replace('#/$defs/', ''), value, where);
    case 'type': {
      const wanted = [rule].flat() as string[];
      return wanted.includes(typeOf(value)) ? null : `${where} must be ${wanted.map(typeWord).join(' or ')}.`;
    }
    case 'const':
      return value === rule ? null : `${where} must be "${rule as string}".`;
    case 'enum':
      return (rule as unknown[]).includes(value) ? null : `${where} must be one of ${(rule as string[]).join(', ')}.`;
    case 'pattern':
      if (text === null || (text.isWellFormed() && matches(rule, text))) return null;
      if (hasUnknownKind(rule, text)) return `${where} must begin with one of ${kinds.join(', ')}, then a colon and a name, like task:invite-mail.`;
      return `${where} does not have the right form${hint(rule)}.`;
    case 'minLength':
      return text !== null && text.length < (rule as number) ? `${where} is empty.` : null;
    case 'maxLength':
      return text !== null && [...text].length > (rule as number) ? `${where} is longer than ${rule as number} letters.` : null;
    case 'minimum':
      return typeof value === 'number' && value < (rule as number) ? `${where} must be at least ${rule as number}.` : null;
    case 'maximum':
      return typeof value === 'number' && value > (rule as number) ? `${where} must be at most ${rule as number}.` : null;
    case 'maxItems':
      return list && list.length > (rule as number) ? `${where} has more than ${rule as number} entries.` : null;
    case 'uniqueItems':
      return list && new Set(list).size < list.length ? `${where} names something twice.` : null;
    case 'items':
      return first(list?.entries() ?? [], ([index, entry]) => check(rule, entry, `${where}[${index}]`));
    case 'required':
      return first(object ? (rule as string[]) : [], (key) => (Object.hasOwn(object!, key) ? null : `${where} has no "${key}".`));
    case 'additionalProperties': {
      const known = schema['properties'] as object;
      return first(Object.keys(object ?? {}), (key) => (Object.hasOwn(known, key) ? null : `${where} has an unknown field ${fieldName(key)}.`));
    }
    case 'properties':
      return first(object ? Object.entries(rule as Record<string, Schema>) : [], ([key, part]) =>
        Object.hasOwn(object!, key) ? check(part, object![key], `${where}.${key}`) : null,
      );
    case 'allOf':
      return first(rule as Schema[], (part) => check(part, value, where));
    case 'if':
      return check(rule, value, where) === null ? check(schema['then'] as Schema, value, where) : null;
    default:
      throw new Error(`The schema uses "${word}", which this program does not read.`);
  }
}

function first<T>(entries: Iterable<T>, look: (entry: T) => string | null): string | null {
  for (const entry of entries) {
    const found = look(entry);
    if (found) return found;
  }
  return null;
}

function typeWord(type: string): string {
  const words: Record<string, string> = { string: 'text', integer: 'a whole number', array: 'a list', object: 'an object', null: 'null' };
  return words[type] ?? type;
}

const kinds = defs['kind']!['enum'] as string[];

/** An id like `note:x` has a kind, a colon and a name. Only the kind is one that we do not know. */
const hasUnknownKind = (pattern: string, text: string): boolean => pattern === defs['id']!['pattern'] && text.includes(':') && !kinds.includes(text.slice(0, text.indexOf(':')));

function hint(pattern: string): string {
  if (pattern === defs['time']!['pattern']) return ' (a time like 2026-01-31T09:30:00Z)';
  if (pattern === defs['dayOrTime']!['pattern']) return ' (a day like 2026-01-31 or a time like 2026-01-31T09:30:00Z)';
  if (pattern === defs['due']!['pattern']) return ' (a day with its clock like 2026-01-31Z or 2026-01-31-08:00, or a minute like 2026-01-31T09:30:00Z)';
  if (pattern === defs['dueOrNull']!['pattern']) return ' (a day like 2026-01-31, or with its clock like 2026-01-31Z or 2026-01-31-08:00, or a minute like 2026-01-31T09:30:00Z)';
  if (pattern === defs['id']!['pattern']) return ' (a kind, a colon and a name, like task:invite-mail)';
  if (pattern === defs['line']!['pattern']) return ' (one line, no space at the ends, no control characters)';
  return '';
}
