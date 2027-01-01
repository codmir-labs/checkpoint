import { CheckpointError } from './errors.ts';
import { envelopeFault } from './form/check.ts';
import { readMessage } from './form/message.ts';
import { readEnvelope, shownItem } from './form/read.ts';
import { storedFault } from './form/schema.ts';
import type { Item, Span } from './form/types.ts';
import { readMany } from './git/objects.ts';
import { resolveRef } from './git/refs.ts';
import type { Store } from './git/store.ts';
import { isClosed } from './items/compare.ts';
import { listCommits } from './walk.ts';
import { git, readRows } from './git/run.ts';
import { offsetIn, type Offset } from './times.ts';

export interface BlameEntry {
  id: string;
  did: 'brought' | 'changed' | 'closed' | 'taken back';
  /** The agent that wrote the checkpoint, as the envelope has it: git takes some signs out of a name. Who said the matter stands in the item. */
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
  const shown = await git(store.dir, ['log', '-z', '--no-walk=unsorted', '--date=raw', '--format=tformat:%ad%x00%B', ...found.map(({ id }) => id), '--']);
  const rows = readRows(shown, 2);
  const agents: string[] = [];
  for await (const blob of readMany(store, found.map(({ id }) => `${id}:checkpoint.json`))) agents.push(agentIn(found[agents.length]!.id, blob?.text ?? ''));
  const entries = found.map(({ id, line, before }, at): BlameEntry => {
    const [date, message] = rows[at]!;
    const now = shownItem(line);
    const old = before.filter((entry) => entry !== null).map(shownItem);
    const { title, branch, happened, recorded } = readMessage(message!.trimEnd());
    return { id, did: verb(old, now), agent: agents[at]!, title, branch, happened, recorded, offset: offsetIn(date!), item: now };
  });
  return entries.sort((a, b) => Date.parse(a.recorded) - Date.parse(b.recorded));
}

function agentIn(id: string, text: string): string {
  const envelope = readEnvelope(text);
  if (storedFault(envelopeFault, envelope)) throw new CheckpointError('FORM', `The checkpoint ${id.slice(0, 10)} in this history does not keep the form; \`checkpoint verify\` says why.`);
  return envelope.agent.name;
}

function verb(old: Item[], now: Item): BlameEntry['did'] {
  if (old.length === 0) return 'brought';
  if (now.status === 'taken_back' && old.every((item) => item.status !== 'taken_back')) return 'taken back';
  return isClosed(now) && !old.every(isClosed) ? 'closed' : 'changed';
}
