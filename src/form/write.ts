import type { Content, Envelope, Item } from './types.ts';

// The bytes of a checkpoint. One content has exactly one form, so `git diff` and `git blame` show only real changes.

function known<T extends object>(part: T, keys: (keyof T)[]): T {
  return Object.fromEntries(keys.filter((key) => part[key] !== undefined).map((key) => [key, part[key]])) as T;
}

export function orderEnvelope(e: Envelope): Envelope {
  return {
    format: e.format,
    title: e.title,
    lines: e.lines,
    branch: e.branch,
    parents: e.parents,
    agent: { name: e.agent.name, model: e.agent.model },
    session: e.session,
    happened: { from: e.happened.from, to: e.happened.to },
    recorded: e.recorded,
    time: known(e.time, ['worked_ms', 'waited_ms']),
    use: known(e.use, ['turns', 'input_tokens', 'output_tokens', 'cached_tokens']),
    source: e.source && { kind: e.source.kind, session: e.source.session, from: e.source.from, to: e.source.to },
    left_out: { keys: e.left_out.keys, rules: e.left_out.rules },
    ...(e.record && { record: { rows: e.record.rows, seal: e.record.seal } }),
  };
}

/** A `due` of null comes from a draft. What is stored has the key only with a date. */
export function orderItem(i: Omit<Item, 'due'> & { due?: string | null }): Item {
  return {
    id: i.id,
    kind: i.kind,
    text: i.text,
    status: i.status,
    who: i.who,
    changed_by: i.changed_by,
    quote: i.quote,
    valid_from: i.valid_from,
    valid_to: i.valid_to,
    ...(i.due != null && { due: i.due }),
    supersedes: i.supersedes,
    contradicts: i.contradicts,
    source: i.source,
    sure: i.sure,
    reason: i.reason,
  };
}

export function sortItems(items: Item[]): Item[] {
  return items.toSorted((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

export const writeItem = (item: Item): string => JSON.stringify(orderItem(item));
export const writeItems = (items: Item[]): string => sortItems(items).map((item) => `${writeItem(item)}\n`).join('');
export const writeEnvelope = (envelope: Envelope): string => `${JSON.stringify(orderEnvelope(envelope), null, 2)}\n`;

export function writeState(state: string): string {
  const text = state.replace(/\r\n?/g, '\n').trim();
  return text === '' ? '' : `${text}\n`;
}

export function writeFiles(content: Content): { 'checkpoint.json': string; 'items.jsonl': string; 'state.md': string } {
  return {
    'checkpoint.json': writeEnvelope(content.envelope),
    'items.jsonl': writeItems(content.items),
    'state.md': writeState(content.state),
  };
}
