import { createHash } from 'node:crypto';
import { readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { CheckpointError } from './errors.ts';
import { readEvents } from './events.ts';
import { makeFilter } from './filter/filter.ts';
import { loadRules } from './filter/rules.ts';
import { envelopeFault, itemFault, itemsFault, stateFault } from './form/check.ts';
import { writeMessage } from './form/message.ts';
import { readEnvelope, readItems } from './form/read.ts';
import type { Content, Item, LeftOut } from './form/types.ts';
import { writeEnvelope, writeItem, writeState } from './form/write.ts';
import { readMany, type Blob } from './git/objects.ts';
import { git, tryGit } from './git/run.ts';
import type { Store } from './git/store.ts';
import { compareItems, countChanges, isClosed } from './items/compare.ts';
import { loadReader } from './reader.ts';
import { recordAge, recordNames, recordText } from './record/files.ts';
import { readRecord } from './record/rows.ts';
import { remember } from './walk.ts';

export interface Verified {
  ok: boolean;
  checkpoints: number;
  problems: { checkpoint: string | null; problem: string }[];
  /** Checkpoints without an event. `events --rebuild` adds them. This is not a fault of the store. */
  without_event: number;
}

const FILES = ['checkpoint.json', 'items.jsonl', 'state.md'];

/** Looks whether the store is whole, every checkpoint keeps the form, and the filter finds nothing in it. */
export async function verify(store: Store): Promise<Verified> {
  const problems: Verified['problems'] = [];
  const check = (): ReturnType<typeof tryGit> => tryGit(store.dir, ['fsck', '--full', '--strict', '--no-dangling', '--no-progress']);
  let fsck = await check();
  // A save that packs the store takes away files that git has just listed. A real fault is still there at the next look.
  for (let tries = 0; tries < 2 && fsck.code !== 0; tries++) fsck = await check();
  if (fsck.code !== 0) {
    const faults = `${fsck.err}\n${fsck.out.toString('utf8')}`.split('\n').filter((line) => /error|missing|broken|corrupt/.test(line));
    // Newer versions of git take a lock file for a damaged branch, also that of a save that is running. We look for locks ourselves.
    const others = faults.filter((line) => !/^error: refs\/\S+\.lock: /.test(line));
    if (faults.length === 0 || others.length > 0) problems.push({ checkpoint: null, problem: `git fsck finds a fault: ${others[0] ?? `code ${fsck.code}`}` });
  }
  problems.push(...lookForLocks(store));
  // Listed before the commits, so that the record of a save in the meantime is not taken for one without a checkpoint.
  const records = recordNames(store);
  const commits = await listWithMessages(store).catch(() => null);
  if (commits === null) {
    problems.push({ checkpoint: null, problem: 'The history cannot be read.' });
    return { ok: false, checkpoints: 0, problems, without_event: 0 };
  }

  const names = commits.flatMap(({ id, parents }) => [...FILES.map((file) => `${id}:${file}`), `${parents[0] ?? id}:items.jsonl`]);
  const blobs = readMany(store, names);
  const next = async (): Promise<Blob | null> => (await blobs.next()).value ?? null;
  const rules = loadRules(store);
  const count = (draft: object): number => sum(filterOnce(rules, draft));
  // Most lines stay the same through many checkpoints, so each different one is looked at once.
  const lines = remember((text) => lookAtLine(text, count), 50_000);
  const items = (text: string): Item[] => readItems(text, (line) => lines(line).item);
  const inState = remember((text) => count({ state: text }));
  const events = new Set(readEvents(store).map((event) => event.id));
  let withoutEvent = 0;

  for (const commit of commits) {
    const [envelope, list, state, before] = [await next(), await next(), await next(), await next()];
    const fail = (problem: string): void => void problems.push({ checkpoint: commit.id, problem });
    if (!events.has(`${commit.id}:${commit.parents.length > 1 ? 'merged' : 'saved'}`)) withoutEvent++;
    if (!envelope || !list || !state) {
      fail('One of the three files is missing.');
      continue;
    }
    if (treeId([envelope, list, state]) !== commit.tree) fail('The tree holds more than the three files, or a file with other rights.');
    try {
      const content: Content = { envelope: readEnvelope(envelope.text), state: state.text, items: items(list.text) };
      const looks = list.text.split('\n').slice(0, -1).map((line) => lines(line));
      const wrong = envelopeFault(content.envelope) ?? stateFault(content.state) ?? itemsFault(content.items, () => looks.find((look) => look.fault)?.fault ?? null);
      if (wrong) throw new CheckpointError('FORM', wrong);
      const parentItems = commit.parents[0] && before ? items(before.text) : [];
      const fault = against(content, commit, parentItems, envelope.text) ?? (looks.every((look) => look.oneForm) ? null : 'items.jsonl is not written in the one form.');
      if (fault) fail(fault);
      const found = count({ envelope: content.envelope }) + inState(state.text) + looks.reduce((all, look) => all + look.hits, 0);
      if (found > 0) fail(`The filter finds ${found} ${found === 1 ? 'piece' : 'pieces'} in it that should not be there.`);
    } catch (error) {
      if (!(error instanceof CheckpointError)) throw error;
      fail(error.message);
    }
  }
  await loadReader(store).catch((error: unknown) => {
    if (!(error instanceof CheckpointError)) throw error;
    problems.push({ checkpoint: null, problem: error.message });
  });
  problems.push(...lookAtRecords(store, records, new Set(commits.map(({ id }) => id))));
  return { ok: problems.length === 0, checkpoints: commits.length, problems, without_event: withoutEvent };
}

const MINUTE = 60 * 1000;

/** A lock lives for a moment. An old one was left by a program that was killed, and whoever needs it next waits in vain. */
function lookForLocks(store: Store): Verified['problems'] {
  const files = (place: string): string[] =>
    readdirSync(join(store.dir, place), { withFileTypes: true }).flatMap((entry) => {
      const file = place === '' ? entry.name : `${place}/${entry.name}`;
      // The objects lie in 256 folders of their own, and git locks nothing there. An `init` that came too late has a folder of its own for a moment.
      if (entry.isDirectory()) return /^(?:records|init\.new\..+|objects\/[0-9a-f]{2})$/.test(file) ? [] : files(file);
      const about = file.endsWith('.lock') ? statSync(join(store.dir, file), { throwIfNoEntry: false }) : undefined;
      return about && Date.now() - about.mtimeMs > MINUTE ? [file] : [];
    });
  return files('').map((file) => ({ checkpoint: null, problem: `The lock file "${shownName(file)}" is older than a minute and can stop every save and every \`seen\`. If no program is using the store, delete it.` }));
}

/** A store can come from another computer, and the name of a file is printed on a terminal. */
const shownName = (file: string): string => file.replace(/[^\x20-\x7e]/g, '?');

/** A checkpoint without a record is no fault: records do not travel. A record without a checkpoint is one. */
function lookAtRecords(store: Store, names: string[], ids: Set<string>): Verified['problems'] {
  return names.flatMap((name): Verified['problems'] => {
    const id = name.replace(/\.jsonl$/, '');
    if (id === name || !ids.has(id)) {
      // A save puts the record there a moment before the branch moves, and may be doing so right now.
      const ours = /^(?:[0-9a-f]{40}\.jsonl|.+\.part)$/.test(name);
      if (ours && recordAge(store, name) < MINUTE) return [];
      return [{ checkpoint: null, problem: `The file "records/${shownName(name)}" belongs to no checkpoint.${ours ? ' A save that was broken off leaves one like it, and it can be deleted.' : ''}` }];
    }
    try {
      const text = recordText(store, id);
      if (text) readRecord(text);
      return [];
    } catch (error) {
      return [{ checkpoint: id, problem: error instanceof CheckpointError ? error.message : 'Its record cannot be read.' }];
    }
  });
}

interface Look {
  item: Item;
  fault: string | null;
  hits: number;
  oneForm: boolean;
}

function lookAtLine(line: string, count: (draft: object) => number): Look {
  const item = readItems(`${line}\n`)[0]!;
  const fault = itemFault(item, 'An item');
  return { item, fault, hits: count({ items: [item] }), oneForm: fault === null && writeItem(item) === line };
}

interface Commit {
  id: string;
  parents: string[];
  tree: string;
  message: string;
}

async function listWithMessages(store: Store): Promise<Commit[]> {
  const out = await git(store.dir, ['log', '-z', '--branches', '--topo-order', '--reverse', '--encoding=UTF-8', '--format=tformat:%H%x00%P%x00%T%x00%B%x01', '--']);
  return out.toString('utf8').split('\x01').map((entry) => entry.replace(/^\0/, '')).filter(Boolean).map((entry) => {
    const [id, parents, tree, message] = entry.split('\0');
    return { id: id!, parents: parents!.split(' ').filter(Boolean), tree: tree!, message: message! };
  });
}

function against(content: Content, commit: Commit, parentItems: Item[], written: string): string | null {
  const { envelope, state, items } = content;
  if (envelope.parents.join() !== commit.parents.join()) return 'The envelope names other parents than the commit.';
  if (writeEnvelope(envelope) !== written) return 'checkpoint.json is not written in the one form.';
  if (writeState(state) !== state) return 'state.md is not written in the one form.';
  const comparison = compareItems(parentItems, items);
  if (writeMessage(envelope, countChanges(comparison)).trimEnd() !== commit.message.trimEnd()) return 'The commit message does not say the same as the tree.';
  const lost = comparison.gone.filter((item) => !isClosed(item)).length;
  return lost > 0 ? `${lost} ${lost === 1 ? 'item' : 'items'} of the parent disappeared without being closed.` : null;
}

/** The id git gives to a tree with exactly these three files. */
function treeId(blobs: Blob[]): string {
  const body = Buffer.concat(FILES.flatMap((name, index) => [Buffer.from(`100644 ${name}\0`), Buffer.from(blobs[index]!.id, 'hex')]));
  const kind = blobs[0]!.id.length === 64 ? 'sha256' : 'sha1';
  return createHash(kind).update(`tree ${body.length}\0`).update(body).digest('hex');
}

function filterOnce(rules: RegExp[], draft: object): LeftOut {
  const filter = makeFilter(rules);
  try {
    filter.draft(draft);
  } catch {
    filter.leftOut.rules += 1; // the name of the branch
  }
  return filter.leftOut;
}

const sum = ({ keys, rules }: LeftOut): number => keys + rules;
