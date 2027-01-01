import { accessSync, constants, existsSync, lstatSync, readdirSync, type Dirent } from 'node:fs';
import { join } from 'node:path';
import { CheckpointError } from './errors.ts';
import { readEvents } from './events.ts';
import { loadRules } from './filter/rules.ts';
import { fault } from './form/schema.ts';
import { readMany, tooLargeWords, type Blob } from './git/objects.ts';
import { git, readRows, tryGit } from './git/run.ts';
import { shownName, type Store } from './git/store.ts';
import { listOneByOne, type Place } from './one-by-one.ts';
import { loadReader } from './reader.ts';
import { recordAge, recordNames, recordText } from './record/files.ts';
import { readRecord } from './record/rows.ts';
import { lookAtSeal, type RecordState } from './record/seal.ts';
import { bytesProblem, lookAtCommit } from './remote/sent.ts';
import type { Sealed } from './form/types.ts';
import { FILES, isOfRules, makeChecker, type Checker } from './whole.ts';

export interface Verified {
  ok: boolean;
  checkpoints: number;
  problems: { checkpoint: string | null; problem: string }[];
  /** Checkpoints without an event. `events --rebuild` adds them. This is not a fault of the store. */
  without_event: number;
  /** Of each checkpoint whether the record that it was made from is still the same. Only "changed" and "cannot be told" are faults. */
  records: { checkpoint: string; record: RecordState }[];
}

/** Looks whether the store is whole, every checkpoint keeps the form, and the filter finds nothing in it. */
export async function verify(store: Store): Promise<Verified> {
  const problems: Verified['problems'] = [];
  const fsckNow = (): ReturnType<typeof tryGit> => tryGit(store.dir, ['-c', 'core.commitGraph=true', 'fsck', '--full', '--strict', '--no-dangling', '--no-progress']).catch((error: unknown) => {
    if (!(error instanceof CheckpointError) || error.code !== 'STORE') throw error;
    return { code: 1, out: Buffer.alloc(0), err: `error: ${error.message.split('. ')[0]}` };
  });
  let fsck = await fsckNow();
  // A save that packs the store takes away files that git has just listed. A real fault is still there at the next look.
  for (let tries = 0; tries < 2 && fsck.code !== 0; tries++) fsck = await fsckNow();
  if (fsck.code !== 0) {
    const faults = `${fsck.err}\n${fsck.out.toString('utf8')}`.split('\n').filter((line) => /error|missing|broken|corrupt/.test(line));
    // Newer versions of git take a lock file for a damaged branch, also that of a save that is running. We look for locks ourselves.
    const others = faults.filter((line) => !/^error: refs\/\S+\.lock: /.test(line));
    if (faults.length === 0 || others.length > 0) problems.push({ checkpoint: null, problem: `git fsck finds a fault: ${others[0] ?? `code ${fsck.code}`}` });
  }
  problems.push(...lookForLocks(store), ...lookForCuts(store));
  // Listed before the commits, so that the record of a save in the meantime is not taken for one without a checkpoint.
  const records = tryTo(() => recordNames(store), [], problems);
  const listed = await listPlaces(store).then((all) => ({ commits: all, unread: null, tooLong: null })).catch(() => listOneByOne(store).catch(() => null));
  if (listed === null) {
    problems.push({ checkpoint: null, problem: 'The history cannot be read.' });
    return { ok: false, checkpoints: 0, problems, without_event: 0, records: [] };
  }
  const { commits } = listed;
  const unread = new Set(listed.unread);
  if (listed.unread?.length === 0) problems.push({ checkpoint: null, problem: 'git cannot list the history, though every commit in it can be read.' });
  for (const id of unread) {
    const bytes = listed.tooLong?.get(id);
    problems.push({ checkpoint: id, problem: `This commit ${bytes === undefined ? 'cannot be read' : tooLargeWords(bytes)}, so nobody can tell here what came before it.` });
  }

  const names = commits.flatMap(({ id, parents }) => [id, ...FILES.map((file) => `${id}:${file}`), `${parents[0] ?? id}:items.jsonl`]);
  const tooLong = new Map<string, number>();
  const blobs = readMany(store, names, 500, (name, bytes) => void tooLong.set(name, bytes));
  const next = async (): Promise<Blob | null> => (await blobs.next()).value ?? null;
  let withRules = makeChecker(tryTo(() => loadRules(store), [], problems));
  /** Rules that take too long are named once, and the rest is looked at without them. */
  const check: Checker = (...about) => {
    try {
      return withRules(...about);
    } catch (error) {
      if (!isOfRules(error)) throw error;
      problems.push({ checkpoint: null, problem: (error as CheckpointError).message });
      withRules = makeChecker([]);
      return withRules(...about);
    }
  };
  const events = tryTo(() => new Set(readEvents(store).map((event) => event.id)), null, problems);
  let withoutEvent = 0;
  const states: Verified['records'] = [];

  for (const commit of commits) {
    const [own, envelope, list, state, before] = [await next(), await next(), await next(), await next(), await next()];
    const fail = (problem: string): void => void problems.push({ checkpoint: commit.id, problem });
    if (events && !events.has(`${commit.id}:${commit.parents.length > 1 ? 'merged' : 'saved'}`)) withoutEvent++;
    states.push({ checkpoint: commit.id, record: lookAtSeal(store, commit.id, sealIn(envelope?.text)) });
    const long = ['', ...FILES].find((file) => tooLong.has(file ? `${commit.id}:${file}` : commit.id));
    if (long !== undefined) {
      fail(`Its ${long || 'commit'} ${tooLargeWords(tooLong.get(long ? `${commit.id}:${long}` : commit.id)!)}.`);
      continue;
    }
    if (!own || !envelope || !list || !state) {
      fail('One of the three files is missing.');
      continue;
    }
    // The words of a text with such a byte are not those that the store holds, so nothing more is said about it.
    const bytes = bytesProblem(own, [envelope, list, state]);
    if (bytes) {
      fail(bytes.problem);
      continue;
    }
    // The text of the commit itself, as it would leave the computer. git log shows neither its mail addresses nor what else stands in its head.
    const read = lookAtCommit({ id: commit.id, commit: own.text });
    if ('problem' in read) fail(read.problem);
    // What is missing or cannot be read is not taken for a parent without items.
    const isHidden = commit.parents.length > 0 && (!before || unread.has(commit.parents[0]!));
    const message = own.text.slice(own.text.indexOf('\n\n') + 2);
    for (const problem of check('problem' in read ? { ...commit, message } : read, [envelope, list, state], isHidden ? undefined : (before?.text ?? null))) fail(problem.problem);
  }
  await loadReader(store).catch((error: unknown) => {
    if (!(error instanceof CheckpointError)) throw error;
    problems.push({ checkpoint: null, problem: error.message });
  });
  // Behind a commit that git cannot read there can be one to which a record belongs.
  const known = new Map(states.map(({ checkpoint, record }) => [checkpoint, record]));
  const mine = records.filter((name) => unread.size === 0 || !/^[0-9a-f]{40}\.jsonl$/.test(name) || known.has(name.slice(0, 40)));
  problems.push(...lookAtRecords(store, mine, known));
  return { ok: problems.length === 0, checkpoints: commits.length, problems, without_event: withoutEvent, records: states };
}

/** What one piece of the store makes impossible keeps nobody from hearing of the rest. */
function tryTo<T>(work: () => T, otherwise: T, problems: Verified['problems']): T {
  try {
    return work();
  } catch (error) {
    if (!(error instanceof CheckpointError)) throw error;
    problems.push({ checkpoint: null, problem: error.message });
    return otherwise;
  }
}

const MINUTE = 60 * 1000;

/**
 * A lock lives for a moment. An old one was left by a program that was killed, and whoever needs it next waits in vain.
 * A folder that keeps us out is named, and the others are looked at all the same.
 */
function lookForLocks(store: Store): Verified['problems'] {
  const problems: Verified['problems'] = [];
  const name = (problem: string): void => void problems.push({ checkpoint: null, problem });
  const look = (place: string): void => {
    let entries: Dirent[];
    try {
      // Without this right the names can be read and nothing else, not even how old a lock is.
      accessSync(join(store.dir, place), constants.X_OK);
      entries = readdirSync(join(store.dir, place), { withFileTypes: true });
    } catch (error) {
      // git takes an empty folder of branches away, also while this looks.
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') name(`The folder "${shownName(place)}" in the store cannot be read, so nobody can tell whether an old lock file lies in it. Look at its rights.`);
      return;
    }
    for (const entry of entries) {
      const file = place === '' ? entry.name : `${place}/${entry.name}`;
      if (entry.isDirectory()) {
        // The objects lie in 256 folders of their own, and git locks nothing there. An `init` that came too late has a folder of its own for a moment.
        if (!/^(?:records|init\.new\..+|objects\/[0-9a-f]{2})$/.test(file)) look(file);
        continue;
      }
      const about = file.endsWith('.lock') ? lstatSync(join(store.dir, file), { throwIfNoEntry: false }) : undefined;
      if (about && Date.now() - about.mtimeMs > MINUTE) name(`The lock file "${shownName(file)}" is older than a minute and can stop every save and every \`seen\`. If no program is using the store, delete it.`);
    }
  };
  look('');
  return problems;
}

/** With one of these files git leaves out what stands before some commits, or puts something else there, and says nothing of it. */
function lookForCuts(store: Store): Verified['problems'] {
  return ['shallow', 'info/grafts']
    .filter((name) => existsSync(join(store.dir, name)))
    .map((name) => ({ checkpoint: null, problem: `The file "${name}" hides a part of the history from git, so nobody can tell here whether all of it is whole. A copy by \`git clone --depth\` has the file "shallow".` }));
}

/** One that does not keep the form has none that counts, and is named for that. */
function sealIn(envelope: string | undefined): Sealed | undefined {
  try {
    const { record } = JSON.parse(envelope ?? '') as { record?: Sealed };
    return fault('record', record, 'record') === null ? record : undefined;
  } catch {
    return undefined;
  }
}

/** A checkpoint without a record is no fault: records do not travel. A record without a checkpoint is one. */
function lookAtRecords(store: Store, names: string[], states: Map<string, RecordState>): Verified['problems'] {
  return names.flatMap((name): Verified['problems'] => {
    const id = name.replace(/\.jsonl$/, '');
    if (id === name || !states.has(id)) {
      // A save puts the record there a moment before the branch moves, and may be doing so right now.
      const ours = /^(?:[0-9a-f]{40}\.jsonl|.+\.part)$/.test(name);
      if (ours && recordAge(store, name) < MINUTE) return [];
      return [{ checkpoint: null, problem: `The file "records/${shownName(name)}" belongs to no checkpoint.${ours ? ' A save that was broken off leaves one like it, and it can be deleted.' : ''}` }];
    }
    if (states.get(id) === 'changed') return [{ checkpoint: id, problem: `Its record "records/${name}" was changed after it was saved, or the salt beside it was.` }];
    try {
      const text = recordText(store, id);
      // As strict as for a new one: all else reads a row with a number that is too large, and only here somebody hears of it.
      if (text) readRecord(text);
      if (states.get(id) !== 'cannot be told') return [];
      return [{ checkpoint: id, problem: `Its record "records/${name}" is here, and its salt "salts/${id}" is not, or cannot be used. So nobody can tell whether a row was changed.` }];
    } catch (error) {
      return [{ checkpoint: id, problem: error instanceof CheckpointError ? error.message : 'Its record cannot be read.' }];
    }
  });
}

/** Every parent before its children. */
async function listPlaces(store: Store): Promise<Place[]> {
  const out = await git(store.dir, ['log', '-z', '--branches', '--topo-order', '--reverse', '--format=tformat:%H%x00%P%x00%T', '--']);
  return readRows(out, 3).map(([id, parents, tree]) => ({ id: id!, parents: parents!.split(' ').filter(Boolean), tree: tree! }));
}
