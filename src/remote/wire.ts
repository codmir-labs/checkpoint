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
  rows: { id: string; parents: string[]; removed: boolean }[];
  older: string | null;
}
export interface Refusal {
  status: number;
  code: string | null;
  end: string | null;
  ids: string[];
  most: number | null;
}

type Part = Record<string, unknown>;
const isPart = (value: unknown): value is Part => typeof value === 'object' && value !== null && !Array.isArray(value);
export const isId = (value: unknown): value is string => typeof value === 'string' && /^[0-9a-f]{40}$/.test(value);
const areIds = (value: unknown): value is string[] => Array.isArray(value) && value.every(isId);

export function readList(value: unknown, whose: Whose): ListAnswer | null {
  if (!isPart(value) || value['whose'] !== whose || !Array.isArray(value['lines']) || !Array.isArray(value['rows'])) return null;
  const { older } = value;
  if (older !== null && (typeof older !== 'string' || older === '' || older.length > 1000)) return null;
  const lines: ListAnswer['lines'] = [];
  for (const line of value['lines'] as unknown[]) {
    if (!isPart(line) || !isId(line['end']) || branchFault(line['name']) !== null) return null;
    lines.push({ name: line['name'] as string, end: line['end'] });
  }
  if (new Set(lines.map(({ name }) => name)).size < lines.length) return null;
  const rows: ListAnswer['rows'] = [];
  for (const row of value['rows'] as unknown[]) {
    if (!isPart(row) || !isId(row['id']) || !areIds(row['parents'])) return null;
    rows.push({ id: row['id'], parents: row['parents'], removed: typeof row['removed'] === 'string' });
  }
  return { lines, rows, older };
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
  const { code, end, ids, most } = part;
  return {
    status,
    code: typeof code === 'string' && /^[a-z-]{1,40}$/.test(code) ? code : null,
    end: isId(end) ? end : null,
    ids: areIds(ids) ? ids : [],
    most: Number.isSafeInteger(most) && (most as number) > 0 ? (most as number) : null,
  };
}
