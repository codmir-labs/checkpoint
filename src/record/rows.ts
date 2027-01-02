import { CheckpointError } from '../errors.ts';
import type { Filter } from '../filter/filter.ts';
import { isRealTime } from '../form/check.ts';
import { fault, storedFault } from '../form/schema.ts';
import type { LeftOut, Span } from '../form/types.ts';
import { parseJson } from '../json.ts';
import { toUtc } from '../times.ts';

/** One line of a record: what was asked, said, done or told at one moment. */
export interface Row {
  n: number;
  time: string;
  kind: string;
  text: string;
  source?: string;
}

const refuse = (what: string): never => {
  throw new CheckpointError('RECORD', `The record cannot be used: ${what}`);
};

export function rowFault(row: unknown, where: string): string | null {
  return fault('row', row, where) ?? (isRealTime((row as Row).time) ? null : `${where} has a time that does not exist.`);
}

/** Of a record that is in a store already. */
export const readStored = (record: string): Row[] => readRecord(record, (row, where) => storedFault((one) => rowFault(one, where), row));

/** Checks every row. No message holds a piece of the record. */
export function readRecord(record: string | Row[], look: typeof rowFault = rowFault): Row[] {
  const lines: unknown[] = typeof record === 'string' ? record.replace(/^\ufeff/, '').split('\n') : record;
  const seen = new Set<number>();
  const rows: Row[] = [];
  lines.forEach((line, index) => {
    if (typeof line === 'string' && line.trim() === '') return;
    const where = `line ${index + 1}`;
    const row = tidy(typeof line === 'string' ? parse(line, where) : line);
    const found = look(row, where);
    if (found) refuse(found);
    const { n, time, kind, text, source } = row as Row;
    if (seen.has(n)) refuse(`${where} has a number that stood there before.`);
    seen.add(n);
    rows.push({ n, time, kind, text, ...(source !== undefined && { source }) });
  });
  return rows.length > 0 ? rows : refuse('it has no row.');
}

/** When the first and the last row of a record happened, each with the offset that stands there. `readRecord` gives them in UTC. */
export function spanOf(record: string): Span {
  readRecord(record);
  const lines = record.replace(/^\ufeff/, '').split('\n').filter((line) => line.trim() !== '');
  const times = lines.map((line) => (JSON.parse(line) as Row).time).toSorted((a, b) => Date.parse(a) - Date.parse(b));
  return { from: times[0]!, to: times.at(-1)! };
}

function parse(line: string, where: string): unknown {
  try {
    return parseJson(line);
  } catch {
    return refuse(`${where} is not valid JSON.`);
  }
}

/** Times to UTC, line breaks and tabs to spaces, as in a draft. Other control characters stay, and the form refuses them. */
function tidy(value: unknown): unknown {
  if (typeof value !== 'object' || value === null) return value;
  const { time, text } = value as Record<string, unknown>;
  return { ...value, ...(time !== undefined && { time: toUtc(time) }), ...(typeof text === 'string' && { text: text.replace(/\s+/gu, ' ').trim() }) };
}

/** Leaves out the rows that the filter does not allow, and says how many. */
export function cleanRows(filter: Pick<Filter, 'hit' | 'together'>, rows: Row[]): { rows: Row[]; left_out: LeftOut } {
  return filter.together(rows.reduce((sum, { text }) => sum + text.length, 0), () => clean(filter, rows));
}

function clean(filter: Pick<Filter, 'hit'>, rows: Row[]): { rows: Row[]; left_out: LeftOut } {
  const left_out: LeftOut = { keys: 0, rules: 0 };
  const kept: Row[] = [];
  let before: Row | null = null;
  for (const row of rows) {
    const found = filter.hit(row.text) ?? filter.hit([row.source, row.kind, row.text].join(' '));
    // One row can say "here is the token" and the next one be the token.
    const across: keyof LeftOut | null = !found && before ? filter.hit(`${before.text} ${row.text}`) : null;
    if (across) kept.pop();
    if (found) left_out[found] += 1;
    else if (across) left_out[across] += 2;
    else kept.push(row);
    before = found || across ? null : row;
  }
  return { rows: kept, left_out };
}

export const writeRows = (rows: Row[]): string => rows.map((row) => `${JSON.stringify(row)}\n`).join('');
