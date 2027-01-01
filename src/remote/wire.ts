import { branchFault } from '../form/check.ts';
import type { Whose } from './ends.ts';

// The form of docs/SERVER.md. Every answer is looked at before anything of it is used: a server can be wrong, or lie.

/** One push takes no more than this. What does not fit goes into the next one. */
export const PUSH_MOST = 50;
export const PUSH_BYTES = 4 * 1024 * 1024;

/** A checkpoint as it travels. `commit` is what `git cat-file commit <id>` prints. */
export interface Sent {
  id: string;
  commit: string;
  files: Record<'checkpoint.json' | 'items.jsonl' | 'state.md', string>;
}
export interface PushRequest {
  whose: Whose;
  line: string;
  from: string | null;
  to: string;
  checkpoints: Sent[];
}
export interface PushAnswer {
  already: boolean;
  end: string;
  noText: string[];
}
/** Of the list only what a program needs to bring the lines. The rest is for a page. */
export interface ListAnswer {
  lines: { name: string; end: string }[];
  /** Lines that cannot be used. In a shared place one push by hand can make one, so it stops no other. */
  bad: BadLine[];
  /** `parents` is null when the row does not say them. */
  rows: { id: string; parents: string[] | null; removed: boolean }[];
  older: string | null;
}
export interface BadLine {
  /** As a person can read it: what stands on no key is written out. */
  line: string;
  end: string | null;
  problem: string;
}
export interface Refusal {
  status: number;
  code: string | null;
  end: string | null;
  ids: string[];
  most: number | null;
  /** Only with `place-full`: it is the share of this person that is used up, and not the place. */
  yours?: true;
}

type Part = Record<string, unknown>;
const isPart = (value: unknown): value is Part => typeof value === 'object' && value !== null && !Array.isArray(value);
export const isId = (value: unknown): value is string => typeof value === 'string' && /^[0-9a-f]{40}$/.test(value);
const areIds = (value: unknown): value is string[] => Array.isArray(value) && value.every(isId);

export function readList(value: unknown, whose: Whose): ListAnswer | null {
  if (!isPart(value) || value['whose'] !== whose || !Array.isArray(value['lines']) || !Array.isArray(value['rows'])) return null;
  const { older } = value;
  if (older !== null && (typeof older !== 'string' || older === '' || !older.isWellFormed() || [...older].length > 1000)) return null;
  const given = (value['lines'] as unknown[]).map((line) => (isPart(line) ? line : {}));
  const times = new Map<unknown, number>();
  for (const { name } of given) times.set(name, (times.get(name) ?? 0) + 1);
  const lines: ListAnswer['lines'] = [];
  const bad: BadLine[] = [];
  for (const { name, end } of given) {
    const wrong = branchFault(name) !== null ? 'No line can have this name.' : times.get(name)! > 1 ? 'It is in the list more than once.' : isId(end) ? null : 'The list does not say where it ends.';
    if (wrong === null) lines.push({ name: name as string, end: end as string });
    else bad.push({ line: shownLine(name), end: isId(end) ? end : null, problem: wrong });
  }
  // A row without an id is like one that is not there: whatever needs it stays away.
  const rows = (value['rows'] as unknown[]).flatMap((row): ListAnswer['rows'] =>
    isPart(row) && isId(row['id']) ? [{ id: row['id'], parents: areIds(row['parents']) ? row['parents'] : null, removed: typeof row['removed'] === 'string' }] : [],
  );
  return { lines, bad, rows, older };
}

/** A wrong name for a terminal. It never reads like the name of a right line, also when it is cut. With letters that no name has it is cut soon: an agent reads it too, and a whole sentence could stand there. */
function shownLine(name: unknown): string {
  if (typeof name !== 'string' || name === '') return '(without a name)';
  const text = [...name.slice(0, 200)].slice(0, /[^\w./-]/.test(name) ? 20 : 100).join('');
  return text.replace(/[^\x20-\x7e]/gu, (letter) => `<U+${letter.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}>`).replaceAll(' ', '<U+0020>') + (text.length < name.length ? '…' : '');
}

export function readSent(value: unknown): Sent | null {
  if (!isPart(value) || !isId(value['id']) || typeof value['commit'] !== 'string' || !isPart(value['files'])) return null;
  const files = value['files'];
  const [envelope, items, state] = [files['checkpoint.json'], files['items.jsonl'], files['state.md']];
  if (typeof envelope !== 'string' || typeof items !== 'string' || typeof state !== 'string' || Object.keys(files).length !== 3) return null;
  return { id: value['id'], commit: value['commit'], files: { 'checkpoint.json': envelope, 'items.jsonl': items, 'state.md': state } };
}

export function readPushAnswer(value: unknown): PushAnswer | null {
  if (!isPart(value) || value['stored'] !== true || typeof value['already'] !== 'boolean' || !isId(value['end']) || !areIds(value['noText'])) return null;
  return { already: value['already'], end: value['end'], noText: value['noText'] };
}

/** A refusal is told by its status and code. The sentence of the server is not printed: it could hold anything. */
export function readRefusal(status: number, value: unknown): Refusal {
  const part = isPart(value) ? value : {};
  const { code, end, ids, most, yours } = part;
  return {
    status,
    code: typeof code === 'string' && /^[a-z-]{1,40}$/.test(code) ? code : null,
    end: isId(end) ? end : null,
    ids: areIds(ids) ? ids : [],
    most: Number.isSafeInteger(most) && (most as number) > 0 ? (most as number) : null,
    ...(yours === true ? { yours } : {}),
  };
}
