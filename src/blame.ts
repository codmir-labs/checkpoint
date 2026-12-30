import { CheckpointError } from './errors.ts';
import { readMessage } from './form/message.ts';
import { shownItem } from './form/read.ts';
import type { Item, Span } from './form/types.ts';
import { readMany } from './git/objects.ts';
import { resolveRef } from './git/refs.ts';
import type { Store } from './git/store.ts';
import { isClosed } from './items/compare.ts';
import { listCommits } from './walk.ts';
import { git } from './git/run.ts';
import { offsetIn, type Offset } from './times.ts';

export interface BlameEntry {
  id: string;
  did: 'brought' | 'changed' | 'closed' | 'taken back';
  /** The agent that wrote the checkpoint. Who said the matter stands in the item. */
  agent: string;
  title: string;
  branch: string;
  happened: Span;
  recorded: string;
  offset: Offset;
  /** The item as this checkpoint left it, with who said it. */
  item: Item;
}

/** Finds the line of one item in items.jsonl. The id is the first key of a line and needs no escaping. */
export function findLine(text: string, item: string): string | null {
  const start = `{"id":"${item}",`;
  const at = text.startsWith(start) ? 0 : text.indexOf(`\n${start}`) + 1;
  if (at === 0 && !text.startsWith(start)) return null;
  return text.slice(at, text.indexOf('\n', at));
}

/** Which checkpoints brought an item and changed it, the oldest first. A merge that only took it over is not named. */
export async function blame(store: Store, item: string, ref = 'main'): Promise<BlameEntry[]> {
  const commits = await listCommits(store, [await resolveRef(store, ref)]);
  const lines = new Map<string, string | null>();
  const found: { id: string; line: string; before: (string | null)[] }[] = [];
  let index = 0;
  for await (const blob of readMany(store, commits.map(({ id }) => `${id}:items.jsonl`))) {
    const { id, parents } = commits[index++]!;
    const line = findLine(blob?.text ?? '', item);
    lines.set(id, line);
    const before = parents.map((parent) => lines.get(parent) ?? null);
    if (line !== null && !before.includes(line)) found.push({ id, line, before });
  }
  if (found.length === 0) throw new CheckpointError('NOT_FOUND', 'No checkpoint in this history has an item with this id.');
  const shown = await git(store.dir, ['log', '-z', '--no-walk=unsorted', '--date=raw', '--format=tformat:%ad%x01%an%x01%B', ...found.map(({ id }) => id), '--']);
  const messages = shown.toString('utf8').split('\0');
  const entries = found.map(({ id, line, before }, at): BlameEntry => {
    const [date, agent, message] = messages[at]!.split('\x01');
    const now = shownItem(line);
    const old = before.filter((entry) => entry !== null).map(shownItem);
    if (/[\p{Cc}\u2028-\u202e\u2066-\u2069]/u.test(agent!)) throw new CheckpointError('FORM', `The checkpoint ${id} has control characters in the name of its author.`);
    const { title, branch, happened, recorded } = readMessage(message!.trimEnd());
    return { id, did: verb(old, now), agent: agent!, title, branch, happened, recorded, offset: offsetIn(date!), item: now };
  });
  return entries.sort((a, b) => Date.parse(a.recorded) - Date.parse(b.recorded));
}

function verb(old: Item[], now: Item): BlameEntry['did'] {
  if (old.length === 0) return 'brought';
  if (now.status === 'taken_back' && old.every((item) => item.status !== 'taken_back')) return 'taken back';
  return isClosed(now) && !old.every(isClosed) ? 'closed' : 'changed';
}
