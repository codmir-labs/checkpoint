import { findLine } from './blame.ts';
import { CheckpointError } from './errors.ts';
import { countWords, envelopeFault } from './form/check.ts';
import { storedFault } from './form/schema.ts';
import { readEnvelope, shownItem } from './form/read.ts';
import { shown } from './form/shown.ts';
import type { Item, LeftOut, Span } from './form/types.ts';
import { loadCheckpoint, offsetOfCommit, readMany, type Blob } from './git/objects.ts';
import { gitText } from './git/run.ts';
import type { Store } from './git/store.ts';
import { isClosed } from './items/compare.ts';
import { loadReader } from './reader.ts';
import { tipOf } from './seen.ts';
import { clock, shownDue, type Offset } from './times.ts';

export interface UnreadCheckpoint {
  id: string;
  title: string;
  branch: string;
  agent: string;
  happened: Span;
  recorded: string;
  offset: Offset;
  lines: string[];
  /** What it brought itself, as it left it. A merge does not repeat what a parent says. */
  new: Item[];
  changed: Item[];
  closed: Item[];
  taken_back: Item[];
  left_out: LeftOut;
}
export interface Unread {
  branch: string;
  /** The oldest first. A merge that brought nothing of its own is not among them. */
  checkpoints: UnreadCheckpoint[];
  /** How many merges are left out for that. */
  empty_merges: number;
  /** The picture of the newest one, or null when nothing is unread. */
  state: string | null;
  /** The words of `text`, and 0 when nothing is unread. */
  words: number;
  /** What `checkpoint unread` prints. */
  text: string;
}

/** Whether `merge` gave this title by itself, and not a person. */
const isOwnTitle = (title: string, branch: string): boolean => /^Merge \S+ into \S+$/.test(title) || title === `Merge what others saved on ${branch}`;

type Told = 'new' | 'changed' | 'closed' | 'taken_back';

/** What a person has not read yet on a branch, made to be read by a person. */
export async function unread(store: Store, options: { branch?: string } = {}): Promise<Unread> {
  const branch = options.branch ?? 'main';
  const { seen } = await loadReader(store);
  const tip = await tipOf(store, branch);
  const list = tip === null ? '' : await gitText(store.dir, ['rev-list', '--date-order', '--reverse', '--parents', tip, ...seen.map((id) => `^${id}`), '--']);
  const commits = list.split('\n').filter(Boolean).map((line) => line.split(' ') as [string, ...string[]]);
  if (tip === null || commits.length === 0) return { branch, checkpoints: [], empty_merges: 0, state: null, words: 0, text: `Nothing is unread on ${branch}.\n` };

  const checkpoints: UnreadCheckpoint[] = [];
  let emptyMerges = 0;
  const blobs = readMany(store, commits.flatMap(([id, ...parents]) => [id, `${id}:checkpoint.json`, `${id}:items.jsonl`, ...parents.map((parent) => `${parent}:items.jsonl`)]), 100);
  const nextBlob = async (): Promise<Blob> => {
    const { value } = await blobs.next();
    if (!value) throw new CheckpointError('FORM', 'The history holds a commit that is not a checkpoint; `checkpoint verify` names it.');
    return value;
  };
  const next = async (): Promise<string> => (await nextBlob()).text;
  for (const [id, ...parents] of commits) {
    const offset = offsetOfCommit(await nextBlob());
    const envelope = readEnvelope(await next());
    if (storedFault(envelopeFault, envelope)) throw new CheckpointError('FORM', 'The history holds a checkpoint that does not keep the form; `checkpoint verify` names it.');
    const items = await next();
    const before: string[] = [];
    for (const _ of parents) before.push(await next());
    const { title, agent, happened, recorded, lines, left_out } = envelope;
    const told = await brought(store, items, before, parents);
    // One that somebody gave a title of its own says something, also without an item.
    if (parents.length > 1 && [...lines, ...Object.values(told).flat()].length + left_out.keys + left_out.rules === 0 && isOwnTitle(title, envelope.branch)) emptyMerges++;
    else checkpoints.push({ id, title, branch: envelope.branch, agent: agent.name, happened, recorded, offset, lines, ...told, left_out });
  }
  const { state } = await loadCheckpoint(store, tip);
  const text = write(checkpoints, emptyMerges, tip, state);
  return { branch, checkpoints, empty_merges: emptyMerges, state, words: countWords(text), text };
}

/** The items whose line stands in no parent, as `blame` sees it. */
async function brought(store: Store, items: string, before: string[], parents: string[]): Promise<Record<Told, Item[]>> {
  const told: Record<Told, Item[]> = { new: [], changed: [], closed: [], taken_back: [] };
  const known = new Set(before.flatMap((text) => text.split('\n')));
  let fresh = items.split('\n').filter((line) => line !== '' && !known.has(line));
  // What a side closed some checkpoints ago stands closed once more in the merge, and that side has told it already.
  if (parents.length > 1 && fresh.length > 0) {
    const sides = await Promise.all(parents.slice(1).map((other) => gitText(store.dir, ['rev-list', `${parents[0]}...${other}`, '--'])));
    const ids = [...new Set(sides.flatMap((side) => side.split('\n').filter(Boolean)))];
    for await (const blob of readMany(store, ids.map((id) => `${id}:items.jsonl`), 50)) {
      const there = new Set(blob?.text.split('\n'));
      fresh = fresh.filter((line) => !there.has(line));
      if (fresh.length === 0) break;
    }
  }
  for (const line of fresh) {
    const now = shownItem(line);
    const old = before.map((text) => findLine(text, now.id)).filter((found) => found !== null).map(shownItem);
    told[verb(old, now)].push(now);
  }
  return told;
}

function verb(old: Item[], now: Item): Told {
  if (now.status === 'taken_back' && !old.some((item) => item.status === 'taken_back')) return 'taken_back';
  if (isClosed(now) && (old.length === 0 || !old.every(isClosed))) return 'closed';
  return old.length === 0 ? 'new' : 'changed';
}

function writeItem(did: string, item: Item, offset: Offset): string {
  const more = [`  ${did}  ${item.id}  ${item.text}`];
  if (item.due !== undefined) more.push(`      Due ${shownDue(item.due, offset)}.`);
  if (item.reason !== null) more.push(`      Why: ${item.reason}`);
  if (item.quote !== null) more.push(`      ${item.who}: "${item.quote}"`);
  if (item.changed_by !== null) more.push(`      Words last changed by ${item.changed_by}, not by ${item.who}.`);
  if (item.contradicts.length > 0) more.push(`      Contradicts ${item.contradicts.join(', ')}.`);
  return more.join('\n');
}

function writeCheckpoint(c: UnreadCheckpoint): string {
  const pieces = c.left_out.keys + c.left_out.rules;
  const items = [
    ...c.new.map((item) => writeItem('new', item, c.offset)),
    ...c.changed.map((item) => writeItem('changed', item, c.offset)),
    ...[...c.closed, ...c.taken_back].map((item) => writeItem(item.status.replace('_', ' '), item, c.offset)),
  ];
  return [
    `${c.id.slice(0, 10)}  ${clock(c.happened.to, c.offset)}  ${c.branch}  ${c.title}`,
    ...c.lines.map((line) => `  ${line}`),
    ...(pieces > 0 ? [`  The filter left out ${pieces === 1 ? '1 piece' : `${pieces} pieces`}.`] : []),
    ...(items.length > 0 ? ['', ...items] : []),
  ].join('\n');
}

/** Each checkpoint, and the newest picture once at the end: the older ones it has taken the place of. */
function write(checkpoints: UnreadCheckpoint[], emptyMerges: number, tip: string, state: string): string {
  const left = emptyMerges === 0 ? [] : [emptyMerges === 1 ? '1 merge that brought nothing of its own is left out.' : `${emptyMerges} merges that brought nothing of their own are left out.`];
  return shown(`${[...checkpoints.map(writeCheckpoint), ...left, `How things stand at ${tip.slice(0, 10)}:`].join('\n\n')}\n\n${state || '(no state)\n'}`);
}
