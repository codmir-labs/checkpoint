import { makeBreath, stopped } from '../breathe.ts';
import { CheckpointError } from '../errors.ts';
import { loadRules } from '../filter/rules.ts';
import { commitsHere, readObjects } from '../git/objects.ts';
import { packNow } from '../git/pack.ts';
import { checkGit, tryGit } from '../git/run.ts';
import type { Store } from '../git/store.ts';
import { LIMITS, openDoor, type Door, type Given, type Limits, type News } from './ask.ts';
import { NO_SUCH_NAME, type Whose } from './ends.ts';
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
  /** Where it ends at the server. Null only with `refused`, when the list does not say it. */
  end: string | null;
  /**
   * `incomplete`: the server lacks the text of a checkpoint on it, so the line cannot be here. `refused`: a checkpoint on
   * it did not pass the look, the list is wrong about it, its name cannot be written here, or `events.jsonl` has no room for its events. The line stays where it was here, and each later fetch looks again.
   */
  state: 'new' | 'moved' | 'same' | 'incomplete' | 'refused';
  /** Only with `refused`: which one it is, and what is wrong with it. Without one the line itself is wrong. */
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

/** What came before a Ctrl-C is looked at and stored, and for no longer than this. */
const GRACE_MS = 500;

const lie = (remote: Remote, what: string): CheckpointError => new CheckpointError('SERVER', `The server "${remote.name}" ${what} Nothing more was stored, and no line was moved.`);

/** Brings what is missing here and remembers where each line of the server ends. No branch is touched. */
export async function fetchFrom(store: Store, options: FetchOptions = {}): Promise<Fetched> {
  const whose: Whose = options.shared ? 'shared' : 'own';
  const remote = findRemote(store, options.remote);
  // Before the server is asked for anything.
  await checkGit();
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
  const result = await work().catch((error: unknown) => {
    throw signal?.aborted ? stopped() : error;
  });
  if (signal?.aborted) throw stopped();
  return result;
}

async function fetchThrough(store: Store, door: Door, remote: Remote, whose: Whose, options: FetchOptions): Promise<Fetched> {
  const most = { ...LIMITS, ...options.limits };
  const { lines, badLines, missing, wrong, lacks } = await listMissing(store, door, remote, most, options.during);
  // What an unfinished line needs stays away as a whole: a checkpoint without its parent would make the store damaged.
  const cut = builtOn(missing, lacks);
  const whole = lines.filter(({ end }) => !cut.has(end));
  const wanted = inOrder(missing, whole.map(({ end }) => end), wrong);
  const { count, bad } = await bring(store, door, remote, wanted, missing, wrong, most, options);
  const came = whole.filter(({ end }) => !bad.has(end));
  await checkComplete(store, came.map(({ end }) => end));
  const { before, now, unheld, full } = await remember(store, door, remote, whose, came.map(({ name, end }) => ({ line: name, end })), { eventBytes: most.eventBytes, signal: options.signal });
  const states = lines.map((line): FetchedLine => {
    const refused = bad.get(line.end);
    if (refused === 'gone' || !whole.includes(line)) return { line: line.name, end: line.end, state: 'incomplete' };
    if (refused) return { line: line.name, end: line.end, state: 'refused', ...refused };
    const problem = unheld.has(line.name) ? NO_SUCH_NAME : full.get(line.name);
    if (problem !== undefined) return { line: line.name, end: line.end, state: 'refused', problem };
    // Another fetch can be further than this one.
    const [old, end] = [before.get(line.name), now.get(line.name) ?? line.end];
    return { line: line.name, end, state: old === end ? 'same' : old === undefined ? 'new' : 'moved' };
  });
  return { remote: remote.name, whose, checkpoints: count, lines: [...states, ...badLines.map((line): FetchedLine => ({ ...line, state: 'refused' }))] };
}

interface Missing {
  lines: ListAnswer['lines'];
  badLines: ListAnswer['bad'];
  /** What is not here, with its parents as the list names them. */
  missing: Map<string, string[]>;
  /** What the list says about some of these, and what cannot be so. */
  wrong: Map<string, string>;
  /** Those that the server cannot give: their text was taken out, or its list lacks them. */
  lacks: Set<string>;
}

/** Goes through the list from the newest row on, until everything is found that the ends of the lines need. */
async function listMissing(store: Store, door: Door, remote: Remote, most: Limits, during?: (news: News) => void): Promise<Missing> {
  const first = await door.list(null);
  if (first.lines.length + first.bad.length > most.lines) throw lie(remote, `has more than ${most.lines.toLocaleString('en')} lines, and that is too much.`);
  const missing: Missing['missing'] = new Map();
  const wrong: Missing['wrong'] = new Map();
  let named = 0;
  const lacks = new Set<string>();
  const here = await commitsHere(store, first.lines.map(({ end }) => end));
  const open = new Set(first.lines.map(({ end }) => end).filter((id) => !here.has(id)));
  const seen = new Set<string>();
  let page = first;
  for (let pages = 1; open.size > 0; pages++) {
    named += page.rows.reduce((sum, { parents }) => sum + (parents?.length ?? 0), 0);
    if (named > most.parents) throw lie(remote, 'names more parents in its list than checkpoints can have.');
    const have = await commitsHere(store, page.rows.flatMap(({ id, parents }) => [id, ...(parents ?? [])]));
    const count = seen.size;
    for (const { id, parents, removed } of page.rows) {
      seen.add(id);
      if (!open.delete(id)) continue;
      missing.set(id, parents ?? []);
      if (removed) lacks.add(id);
      if (parents === null) wrong.set(id, 'The list does not say what comes before it.');
      for (const parent of parents ?? []) if (!have.has(parent) && !missing.has(parent)) open.add(parent);
    }
    during?.({ kind: 'list', rows: seen.size });
    if (page.older === null || open.size === 0) break;
    if (seen.size === count) throw lie(remote, 'gives a list that never ends.');
    if (seen.size > most.rows) throw lie(remote, `has more than ${most.rows.toLocaleString('en')} checkpoints in its list, and that is too much.`);
    if (pages >= most.pages) throw lie(remote, `gives its list in more than ${most.pages.toLocaleString('en')} pieces, and that is too much.`);
    page = await door.list(page.older);
  }
  open.forEach((id) => lacks.add(id));
  return { lines: first.lines, badLines: first.bad, missing, wrong, lacks };
}

/** All that stands on something that the server cannot give, and that itself. Found in one walk, because a list can have many lines on one long history. */
function builtOn(missing: Missing['missing'], lacks: Set<string>): Set<string> {
  const found = new Set(lacks);
  if (found.size === 0) return found;
  const children = new Map<string, string[]>();
  for (const [id, parents] of missing) {
    for (const parent of parents) {
      if (!children.has(parent)) children.set(parent, []);
      children.get(parent)!.push(id);
    }
  }
  for (const id of found) children.get(id)?.forEach((child) => found.add(child));
  return found;
}

/** What the ends need, parents before their children. What is found to come before itself goes into `wrong`. */
function inOrder(missing: Missing['missing'], ends: string[], wrong: Missing['wrong']): string[] {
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
      if (state.get(parent) === 'open') wrong.set(id, 'By the list it comes before itself.');
      else if (missing.has(parent)) stack.push(parent);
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
  /** What did not pass the look, and all that is built on it. `gone`: the server does not have the text. */
  bad: Map<string, Bad | 'gone'>;
}

/**
 * Gets the checkpoints, looks at each one and stores them in steps. Parents come first, so whatever is in the store has
 * all that comes before it. In a shared place anybody can have sent a bad one, so it stops only what is built on it.
 *
 * Whatever ends the call, what came whole is stored first. With a server that gives only a few at a time, the next call
 * would otherwise ask for the same ones again, and never come to an end.
 */
async function bring(store: Store, door: Door, remote: Remote, wanted: string[], missing: Missing['missing'], wrong: Missing['wrong'], most: Limits, { during, signal }: FetchOptions): Promise<Brought> {
  const look = makeLook(loadRules(store));
  const breathe = makeBreath(signal, GRACE_MS);
  const bad: Brought['bad'] = new Map([...wrong].map(([id, problem]) => [id, { checkpoint: id, problem }]));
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
    if (bad.has(id)) return true;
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
  const get = (id: string): Promise<Given | undefined> =>
    door.files(id).catch((error: unknown) => {
      reason ??= error;
      door.hurry();
      return undefined;
    });
  /** Why this one cannot be stored, or what the look found out about it. */
  const lookAt = async (id: string, given: Given): Promise<{ sent: Sent; looked: Looked } | { problem: string }> => {
    if ('unreadable' in given) return { problem: 'It says that it cannot read this one, and whoever runs it can look why. A computer that has it goes on as before.' };
    if ('tooLong' in given) return { problem: `The answer with it is longer than ${writeSize(most.answerBytes)}, and no more than that is read.` };
    if (!('id' in given)) return { problem: 'The answer with it does not keep the form.' };
    if (given.id !== id) return { problem: 'The answer holds another one.' };
    // Before the look, which would take the wrong parent for a fault of the checkpoint.
    const parents = readCommit(given)?.parents;
    if (parents && parents.join() !== missing.get(id)!.join()) return { problem: 'The list names other parents for it than the checkpoint itself, or the same in another order.' };
    const looked = look(given, await before(missing.get(id)![0]));
    return 'problem' in looked ? looked : { sent: given, looked };
  };
  const step = async (asked: string[]): Promise<void> => {
    const part = await Promise.all(asked.map(get));
    // A 404 is also what a key gets that has just ended, and then no text is gone. The list says which of the two it is.
    if (reason === undefined && part.some((given) => given && 'gone' in given && given.gone === 'perhaps')) await door.list(null).catch((error: unknown) => (reason ??= error));
    for (const [index, given] of part.entries()) {
      const id = asked[index]!;
      all += given?.bytes ?? 0;
      if (all > most.fetchBytes) reason ??= new CheckpointError('SERVER', `More than ${writeSize(most.fetchBytes)} came from the server "${remote.name}", so this call ends here. What came is kept: fetch again if you expect so much.`);
      if (onBad(id)) continue;
      // What is built on one that did not come cannot be stored without it. When it was a request that failed, the call ends behind this step.
      if (given === undefined || 'gone' in given) {
        bad.set(id, 'gone');
        continue;
      }
      await breathe();
      const found = await lookAt(id, given);
      if ('problem' in found) {
        bad.set(id, { checkpoint: id, problem: found.problem });
        continue;
      }
      items.set(id, found.sent.files['items.jsonl']);
      ready.push(found);
      bytes += given.bytes;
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
