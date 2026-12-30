import { CheckpointError } from '../errors.ts';
import { commitsHere, readObjects } from '../git/objects.ts';
import { packNow } from '../git/pack.ts';
import { tryGit } from '../git/run.ts';
import type { Store } from '../git/store.ts';
import { LIMITS, openDoor, type Door, type Limits, type News } from './ask.ts';
import type { Whose } from './ends.ts';
import { storeSent } from './pack.ts';
import { remember } from './remember.ts';
import { writeSize } from './size.ts';
import { makeLook, readCommit, type Looked } from './sent.ts';
import { findRemote, type Remote } from './servers.ts';
import type { ListAnswer, Sent } from './wire.ts';

export interface FetchOptions {
  /** Not needed when the store knows only one server. */
  remote?: string;
  /** What everybody in the project can read, and not the owner's own. */
  shared?: boolean;
  /** Called while it runs: when it has to wait, and after each few checkpoints. */
  during?: (news: News) => void;
  /** Ends the call. What came until then is stored, as with every other end. */
  signal?: AbortSignal;
  limits?: Partial<Limits>;
}
export interface FetchedLine {
  line: string;
  /** Where it ends at the server. */
  end: string;
  /**
   * `incomplete`: the server lacks the text of a checkpoint on it, so the line cannot be here. `refused`: a checkpoint on
   * it did not pass the look. The line stays where it was here, and each later fetch looks again.
   */
  state: 'new' | 'moved' | 'same' | 'incomplete' | 'refused';
  /** Only with `refused`: which one it is, and what is wrong with it. */
  checkpoint?: string;
  problem?: string;
}
export interface Fetched {
  remote: string;
  whose: Whose;
  /** How many checkpoints came, also those of a refused line that stand before the bad one. */
  checkpoints: number;
  lines: FetchedLine[];
}

/** So many are asked for at the same time. */
const AT_ONCE = 6;
/** What is stored in one step. */
const STEP = { count: 50, bytes: 16 * 1024 * 1024 };

const lie = (remote: Remote, what: string): CheckpointError => new CheckpointError('SERVER', `The server "${remote.name}" ${what} Nothing more was stored, and no line was moved.`);

/** Brings what is missing here and remembers where each line of the server ends. No branch is touched. */
export async function fetchFrom(store: Store, options: FetchOptions = {}): Promise<Fetched> {
  const whose: Whose = options.shared ? 'shared' : 'own';
  const remote = findRemote(store, options.remote);
  const door = openDoor(remote, whose, options.limits, options.during);
  const { signal } = options;
  signal?.addEventListener('abort', door.close);
  if (signal?.aborted) door.close();
  try {
    return await stoppable(signal, () => fetchThrough(store, door, remote, whose, options));
  } finally {
    signal?.removeEventListener('abort', door.close);
    door.close();
  }
}

/** The Ctrl-C of a person also reaches a git that is just running, so behind a stop neither its message nor what it seemed to find counts. */
export async function stoppable<T>(signal: AbortSignal | undefined, work: () => Promise<T>): Promise<T> {
  const stopped = (): CheckpointError => new CheckpointError('STOPPED', 'The call was stopped. Call it again: it goes on where it was.');
  const result = await work().catch((error: unknown) => {
    throw signal?.aborted ? stopped() : error;
  });
  if (signal?.aborted) throw stopped();
  return result;
}

async function fetchThrough(store: Store, door: Door, remote: Remote, whose: Whose, options: FetchOptions): Promise<Fetched> {
  const most = { ...LIMITS, ...options.limits };
  const { lines, missing, lacks } = await listMissing(store, door, remote, most);
  // What an unfinished line needs stays away as a whole: a checkpoint without its parent would make the store damaged.
  const whole = lines.filter(({ end }) => !reaches(missing, end, lacks));
  const wanted = inOrder(missing, whole.map(({ end }) => end), remote);
  const { count, bad } = await bring(store, door, remote, wanted, missing, most, options.during);
  const came = whole.filter(({ end }) => !bad.has(end));
  await checkComplete(store, came.map(({ end }) => end));
  const { before, now } = await remember(store, door, remote, whose, came.map(({ name, end }) => ({ line: name, end })));
  const states = lines.map((line): FetchedLine => {
    const refused = bad.get(line.end);
    if (refused) return { line: line.name, end: line.end, state: 'refused', ...refused };
    if (!whole.includes(line)) return { line: line.name, end: line.end, state: 'incomplete' };
    // Another fetch can be further than this one.
    const [old, end] = [before.get(line.name), now.get(line.name) ?? line.end];
    return { line: line.name, end, state: old === end ? 'same' : old === undefined ? 'new' : 'moved' };
  });
  return { remote: remote.name, whose, checkpoints: count, lines: states };
}

interface Missing {
  lines: ListAnswer['lines'];
  /** What is not here, with its parents as the list names them. */
  missing: Map<string, string[]>;
  /** Those that the server cannot give: their text was taken out, or its list lacks them. */
  lacks: Set<string>;
}

/** Goes through the list from the newest row on, until everything is found that the ends of the lines need. */
async function listMissing(store: Store, door: Door, remote: Remote, most: Limits): Promise<Missing> {
  const first = await door.list(null);
  if (first.lines.length > most.lines) throw lie(remote, `has more than ${most.lines.toLocaleString('en')} lines, and that is too much.`);
  const missing: Missing['missing'] = new Map();
  let named = 0;
  const lacks = new Set<string>();
  const here = await commitsHere(store, first.lines.map(({ end }) => end));
  const open = new Set(first.lines.map(({ end }) => end).filter((id) => !here.has(id)));
  const seen = new Set<string>();
  let page = first;
  for (let pages = 1; open.size > 0; pages++) {
    named += page.rows.reduce((sum, { parents }) => sum + parents.length, 0);
    if (named > most.parents) throw lie(remote, 'names more parents in its list than checkpoints can have.');
    const have = await commitsHere(store, page.rows.flatMap(({ id, parents }) => [id, ...parents]));
    const count = seen.size;
    for (const { id, parents, removed } of page.rows) {
      seen.add(id);
      if (!open.delete(id)) continue;
      missing.set(id, parents);
      if (removed) lacks.add(id);
      for (const parent of parents) if (!have.has(parent) && !missing.has(parent)) open.add(parent);
    }
    if (page.older === null || open.size === 0) break;
    if (seen.size === count) throw lie(remote, 'gives a list that never ends.');
    if (seen.size > most.rows) throw lie(remote, `has more than ${most.rows.toLocaleString('en')} checkpoints in its list, and that is too much.`);
    if (pages >= most.pages) throw lie(remote, `gives its list in more than ${most.pages.toLocaleString('en')} pieces, and that is too much.`);
    page = await door.list(page.older);
  }
  open.forEach((id) => lacks.add(id));
  return { lines: first.lines, missing, lacks };
}

/** Whether something that the server cannot give stands before this end. */
function reaches(missing: Missing['missing'], end: string, lacks: Set<string>): boolean {
  if (lacks.size === 0) return false;
  const seen = new Set<string>();
  const open = [end];
  for (let id = open.pop(); id !== undefined; id = open.pop()) {
    if (lacks.has(id)) return true;
    if (seen.has(id)) continue;
    seen.add(id);
    open.push(...(missing.get(id) ?? []));
  }
  return false;
}

/** What the ends need, parents before their children. */
function inOrder(missing: Missing['missing'], ends: string[], remote: Remote): string[] {
  const order: string[] = [];
  const state = new Map<string, 'open' | 'done'>();
  const stack = [...ends];
  for (let id = stack.at(-1); id !== undefined; id = stack.at(-1)) {
    const parents = missing.get(id);
    if (parents === undefined || state.get(id) === 'done') {
      stack.pop();
      continue;
    }
    if (state.get(id) === 'open') {
      state.set(id, 'done');
      order.push(id);
      stack.pop();
      continue;
    }
    state.set(id, 'open');
    for (const parent of parents) {
      if (state.get(parent) === 'open') throw lie(remote, 'gives a list that goes in a circle.');
      if (missing.has(parent)) stack.push(parent);
    }
  }
  return order;
}

interface Bad {
  checkpoint: string;
  problem: string;
}
interface Brought {
  count: number;
  /** What did not pass the look, and all that is built on it. */
  bad: Map<string, Bad>;
}

/**
 * Gets the checkpoints, looks at each one and stores them in steps. Parents come first, so whatever is in the store has
 * all that comes before it. In a shared place anybody can have sent a bad one, so it stops only what is built on it.
 *
 * Whatever ends the call, what came whole is stored first. With a server that gives only a few at a time, the next call
 * would otherwise ask for the same ones again, and never come to an end.
 */
async function bring(store: Store, door: Door, remote: Remote, wanted: string[], missing: Missing['missing'], most: Limits, during?: (news: News) => void): Promise<Brought> {
  const look = makeLook(store);
  const bad: Brought['bad'] = new Map();
  let ready: { sent: Sent; looked: Looked }[] = [];
  let bytes = 0;
  let all = 0;
  let count = 0;
  const items = new Map<string, string>();
  const before = async (id: string | undefined): Promise<string | null> => {
    if (id === undefined) return null;
    return items.get(id) ?? (await readObjects(store, [`${id}:items.jsonl`]))[0]?.text ?? null;
  };
  const onBad = (id: string): boolean => {
    const found = missing.get(id)!.map((parent) => bad.get(parent)).find((one) => one !== undefined);
    if (found) bad.set(id, found);
    return found !== undefined;
  };
  const flush = async (): Promise<void> => {
    if (ready.length > 0) await storeSent(store, ready);
    count += ready.length;
    ready = [];
    bytes = 0;
    items.clear();
  };
  /** The first reason to end counts. */
  let reason: unknown;
  const get = (id: string): Promise<Sent | null | 'too long' | 'unreadable' | undefined> =>
    door.files(id).catch((error: unknown) => {
      reason ??= error;
      door.hurry();
      return undefined;
    });
  /** What a server that keeps its own list never does. */
  const faultOf = (id: string, sent: Sent | null): CheckpointError | null => {
    const name = `the checkpoint ${id.slice(0, 10)}`;
    if (sent === null) return new CheckpointError('SERVER', `The server "${remote.name}" has ${name} in its list and does not give it. What came before it is kept: fetch again later.`);
    if (sent.id !== id) return lie(remote, `gives another checkpoint than ${id.slice(0, 10)}, which it was asked for.`);
    // Before the look, which would take the wrong parent for a fault of the checkpoint.
    const parents = readCommit(sent)?.parents;
    if (parents && parents.join() !== missing.get(id)!.join()) return lie(remote, `names other parents for ${name} in its list than the checkpoint itself.`);
    return null;
  };
  const step = async (asked: string[]): Promise<void> => {
    const part = await Promise.all(asked.map(get));
    for (const [index, sent] of part.entries()) {
      const id = asked[index]!;
      const size = !sent || sent === 'unreadable' ? 0 : sent === 'too long' ? most.answerBytes : sent.commit.length + Object.values(sent.files).reduce((sum, text) => sum + text.length, 0);
      all += size;
      if (all > most.fetchBytes) reason ??= new CheckpointError('SERVER', `More than ${writeSize(most.fetchBytes)} came from the server "${remote.name}", so this call ends here. What came is kept: fetch again if you expect so much.`);
      if (onBad(id)) continue;
      if (sent === 'too long') {
        bad.set(id, { checkpoint: id, problem: `The answer with it is longer than ${writeSize(most.answerBytes)}, and no more than that is read.` });
        continue;
      }
      if (sent === 'unreadable') {
        bad.set(id, { checkpoint: id, problem: 'It says that it cannot read this one, and whoever runs it can look why. A computer that has it goes on as before.' });
        continue;
      }
      const fault = sent === undefined ? reason : faultOf(id, sent);
      if (!sent || fault) {
        // What is built on this one cannot be stored without it. The call ends behind this step, so nobody hears of it as a bad one.
        reason ??= fault;
        bad.set(id, { checkpoint: id, problem: '' });
        continue;
      }
      const looked = look(sent, await before(missing.get(id)![0]));
      if ('problem' in looked) {
        bad.set(id, { checkpoint: id, problem: looked.problem });
        continue;
      }
      items.set(id, sent.files['items.jsonl']);
      ready.push({ sent, looked });
      bytes += size;
      if (ready.length >= STEP.count || bytes > STEP.bytes) await flush();
    }
  };
  try {
    for (let at = 0; at < wanted.length && reason === undefined; at += AT_ONCE) {
      await step(wanted.slice(at, at + AT_ONCE).filter((id) => !onBad(id)));
      if (reason === undefined) during?.({ kind: 'far', done: Math.min(at + AT_ONCE, wanted.length), of: wanted.length });
    }
  } catch (error) {
    reason ??= error;
  }
  await flush();
  if (reason !== undefined) throw reason;
  if (count > STEP.count) await packNow(store);
  return { count, bad };
}

/** The last look before a name leads to something: git goes through all that the ends need and that no name leads to yet. */
async function checkComplete(store: Store, ends: string[]): Promise<void> {
  // The look below passes over what is missing of an own branch, and that is a damage to hear of.
  const own = await tryGit(store.dir, ['rev-list', '--objects', '--quiet', '--branches', '--']);
  if (own.code !== 0) throw new CheckpointError('STORE', 'Something of a branch is missing in this store, so no line was moved. `checkpoint verify` looks what it is. When it cannot come back here, `checkpoint init` in another folder and a fetch there bring all that a server has.');
  if (ends.length === 0) return;
  // Without `--ignore-missing` a remembered end that is gone from the store would stop every fetch. It passes over an end of now too, so these are looked at first.
  const here = await commitsHere(store, ends);
  const { code } = await tryGit(store.dir, ['rev-list', '--ignore-missing', '--objects', '--quiet', '--stdin'], `${ends.join('\n')}\n--not\n--branches\n--remotes\n`);
  if (code !== 0 || ends.some((end) => !here.has(end))) throw new CheckpointError('STORE', 'What came from the server is not complete in this store, so no line was moved. `checkpoint verify` looks whether the store is whole.');
}
