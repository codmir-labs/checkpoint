import { makeBreath, stopped } from '../breathe.ts';
import { CheckpointError } from '../errors.ts';
import { sizeOfEvents } from '../events.ts';
import { loadRules } from '../filter/rules.ts';
import { commitsHere, readObjects } from '../git/objects.ts';
import { packNow } from '../git/pack.ts';
import { branches } from '../git/refs.ts';
import { checkGit, tryGit } from '../git/run.ts';
import type { Store } from '../git/store.ts';
import { LIMITS, openDoor, type Door, type Given, type Limits, type News } from './ask.ts';
import { endsNow, NO_SUCH_NAME, type Whose } from './ends.ts';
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
  /** The line that somebody waits for. It comes first, also when the server has too many lines to go through. */
  line?: string;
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
   * it did not pass the look, the list is wrong about it, its name cannot be written here, `events.jsonl` has no room for its events, or a limit ended the call before it was whole. The line stays where it was here, and each later fetch looks again.
   */
  state: 'new' | 'moved' | 'same' | 'incomplete' | 'refused';
  /** Only with `refused`: which one it is, and what is wrong with it. Without one the line itself is wrong. */
  checkpoint?: string;
  problem?: string;
  /** Only with `refused`, when a limit of this call kept it away and not a fault. `pull` of this line lets it go first. */
  late?: true;
}
export interface Fetched {
  remote: string;
  whose: Whose;
  /** How many checkpoints came, also those of a refused line that stand before the bad one. */
  checkpoints: number;
  lines: FetchedLine[];
  /** How many lines of the server were not looked at, because it has more than one call goes through. Mostly 0. */
  not_looked_at: number;
}

/** So many are asked for at the same time. */
const AT_ONCE = 6;
/** So many texts that take too long even alone are waited for. Then the line here is too slow for what is left. */
const SLOW = 3;
/** What is stored in one step. */
const STEP = { count: 50, bytes: 16 * 1024 * 1024 };

/** What came before a Ctrl-C is looked at and stored, and for no longer than this. */
const GRACE_MS = 500;

const lie = (remote: Remote, what: string): CheckpointError => new CheckpointError('SERVER', `The server "${remote.name}" ${what} Nothing more was stored, and no line was moved.`);

/** Brings what is missing here and remembers where each line of the server ends. No branch is touched. */
export const fetchFrom = (store: Store, options: FetchOptions = {}): Promise<Fetched> => fetchLines(store, options);

/** The same. `onLine` is called as soon as the line that somebody waits for is here and remembered, and what it waits for comes before all other lines. */
export async function fetchLines(store: Store, options: FetchOptions, onLine?: (fetched: Fetched) => Promise<void>): Promise<Fetched> {
  const whose: Whose = options.shared ? 'shared' : 'own';
  const remote = findRemote(store, options.remote);
  // Before the server is asked for anything.
  await checkGit();
  const door = openDoor(remote, whose, options.limits, options.during);
  const { signal } = options;
  signal?.addEventListener('abort', door.close);
  if (signal?.aborted) door.close();
  try {
    return await stoppable(signal, () => fetchThrough(store, door, remote, whose, options, onLine));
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

async function fetchThrough(store: Store, door: Door, remote: Remote, whose: Whose, options: FetchOptions, onLine?: (fetched: Fetched) => Promise<void>): Promise<Fetched> {
  const most = { ...LIMITS, ...options.limits };
  const remembered = await endsNow(store, remote.name, whose);
  /** In a shared place anybody can make lines. Those that somebody waits for, or that came before, have their turn first. */
  const turnOf = (name: string): number => (name === options.line ? 0 : remembered.has(name) ? 1 : 2);
  const { lines, badLines, others, missing, wrong, lacks, far, long, tooMuch, bytes } = await listMissing(store, door, remote, most, turnOf, options.during);
  // What an unfinished line needs stays away as a whole: a checkpoint without its parent would make the store damaged.
  const cut = builtOn(missing, lacks);
  const unread = builtOn(missing, far);
  const whole = lines.filter(({ end }) => !cut.has(end) && !unread.has(end));
  const lengths = lengthsOf(missing, inOrder(missing, whole.map(({ end }) => end), wrong));
  const lengthOf = ({ end }: { end: string }): number => lengths.get(end) ?? 0;
  const mine = new Set((await branches(store)).map(({ name }) => name));
  // The last one is the first one of the order. Those with the name of a branch here come before the others: a few hundred
  // known lines whose texts are too long would use up each call, and nobody keeps what is wrong with them. Of the rest
  // those come first that need the least, so a long line cannot use up the call.
  const turns = whole.toSorted((a, b) => turnOf(b.name) - turnOf(a.name) || Number(mine.has(a.name)) - Number(mine.has(b.name)) || lengthOf(b) - lengthOf(a));
  const wanted = inOrder(missing, turns.map(({ end }) => end), wrong);
  const brought: Brought = { count: 0, bad: new Map([...wrong].map(([id, problem]) => [id, { checkpoint: id, problem }])), slow: false };
  const { bad } = brought;
  const before = new Map<string, string>();
  const now = new Map<string, string>();
  const [unheld, full] = [new Set<string>(), new Map<string, string>()];
  const keep = async (these: ListAnswer['lines'], eventBytes: number): Promise<void> => {
    const came = these.filter(({ end }) => !bad.has(end));
    await checkComplete(store, came.map(({ end }) => end));
    const found = await remember(store, door, remote, whose, came.map(({ name, end }) => ({ line: name, end })), { eventBytes, signal: options.signal });
    for (const { name } of these) {
      if (found.before.has(name)) before.set(name, found.before.get(name)!);
      if (found.now.has(name)) now.set(name, found.now.get(name)!);
    }
    found.unheld.forEach((name) => unheld.add(name));
    found.full.forEach((problem, name) => full.set(name, problem));
  };
  const stateOf = (line: ListAnswer['lines'][number]): FetchedLine => {
    const refused = bad.get(line.end);
    if (refused === 'gone' || cut.has(line.end)) return { line: line.name, end: line.end, state: 'incomplete' };
    if (refused && refused !== 'late') return { line: line.name, end: line.end, state: 'refused', ...refused };
    const isOver = unread.has(line.end) || refused !== undefined || (full.has(line.name) && sizeOfEvents(store) < most.eventBytes * LINE_ROOM);
    const problem = unread.has(line.end) ? tooMuch : refused ? (brought.slow ? TOO_SLOW : sayLate(most)) : unheld.has(line.name) ? NO_SUCH_NAME : full.get(line.name);
    // The one that had the first turn gets no earlier one, and nobody goes after one that is too long itself.
    if (problem !== undefined) return { line: line.name, end: line.end, state: 'refused', problem, ...(isOver && line.name !== options.line && !long.has(line.end) ? { late: true } : {}) };
    // Another fetch can be further than this one.
    const [old, end] = [before.get(line.name), now.get(line.name) ?? line.end];
    return { line: line.name, end, state: old === end ? 'same' : old === undefined ? 'new' : 'moved' };
  };

  const go = bring(store, door, wanted, missing, bytes, most, options, brought);
  const [first, rest] = [whole.filter(({ name }) => name === options.line), whole.filter(({ name }) => name !== options.line)];
  // It has room of its own for its events too, or others could use up all of it and no command would bring this line any more.
  await go(inOrder(missing, first.map(({ end }) => end), new Map()).length);
  if (!(await isOwnWhole(store))) {
    // What is missing can come with another line, and until then nothing moves.
    await go(wanted.length);
    if (!(await isOwnWhole(store))) throw new CheckpointError('STORE', 'Something of a branch is missing in this store, so no line was moved. `checkpoint verify` looks what it is. When it cannot come back here, `checkpoint init` in another folder and a fetch there bring all that a server has.');
  }
  await keep(first, most.eventBytes * LINE_ROOM);
  for (const state of first.map(stateOf).filter(({ state }) => state !== 'refused' && state !== 'incomplete')) {
    await onLine?.({ remote: remote.name, whose, checkpoints: brought.count, lines: [state], not_looked_at: others });
    options.during?.({ kind: 'came', line: state.line });
  }
  await go(wanted.length);
  await keep(rest, most.eventBytes);
  return { remote: remote.name, whose, checkpoints: brought.count, lines: [...lines.map(stateOf), ...badLines.map((line): FetchedLine => ({ ...line, state: 'refused' }))], not_looked_at: others };
}

/** The line that somebody waits for may make `events.jsonl` so many times as long as others may: until 320 MB. Until version 0.1.15 others could fill 256 MB. */
const LINE_ROOM = 5;

const sayLate = (most: Limits): string => `More than ${writeSize(most.fetchBytes)} came in this call, and this line was not whole by then. What came is kept: fetch again if you expect so much.`;
/** What came whole is here by then, also of this line. */
const TOO_SLOW = 'Your connection is too slow for a text on this line or on the lines before it: what one request asks for has to come within a minute, and it did not when it was asked for alone either. What came is kept. A faster connection brings the rest.';

interface Missing {
  lines: ListAnswer['lines'];
  badLines: ListAnswer['bad'];
  /** How many lines are in none of the two, because there are too many. */
  others: number;
  /** What is not here, with its parents as the list names them. */
  missing: Map<string, string[]>;
  /** What the list says about some of these, and what cannot be so. */
  wrong: Map<string, string>;
  /** Those that the server cannot give: their text was taken out, or its list lacks them. */
  lacks: Set<string>;
  /** Those that nobody has looked for to the end, because the list has more than one call reads. */
  far: Set<string>;
  /** Ends of lines that need so much of the list themselves that nobody goes on below it for them. */
  long: Set<string>;
  /** What a person reads about a line that needs one of these. */
  tooMuch: string;
  /** What came beside the list. */
  bytes: number;
}

/** This part of the answers of one call is for what stands below the list, and as many more parents may be named there. */
const BELOW = 1 / 5;

/** Goes through the list from the newest row on, until everything is found that the ends of the lines need. */
async function listMissing(store: Store, door: Door, remote: Remote, most: Limits, turnOf: (name: string) => number, during?: (news: News) => void): Promise<Missing> {
  const first = await door.list(null);
  const count = first.lines.length + first.bad.length;
  const isTaken = (name: string): boolean => count <= most.lines || turnOf(name) < 2;
  const lines = first.lines.filter(({ name }) => isTaken(name));
  const badLines = first.bad.filter(({ line }) => isTaken(line));
  const missing: Missing['missing'] = new Map();
  const wrong: Missing['wrong'] = new Map();
  let named = 0;
  const lacks = new Set<string>();
  const here = await commitsHere(store, lines.map(({ end }) => end));
  const open = new Set(lines.map(({ end }) => end).filter((id) => !here.has(id)));
  const seen = new Set<string>();
  let page = first;
  let pages = 1;
  /** What the list has too much of. Then it is read no further, and what was found in it still counts. */
  let much = '';
  // The rest is for the texts below. Otherwise small pieces would use up all requests, and then no line comes from there.
  const mostPages = Math.floor(most.pages * (1 - BELOW));
  for (; open.size > 0; pages++) {
    named += page.rows.reduce((sum, { parents }) => sum + (parents?.length ?? 0), 0);
    if (named > most.parents) much = `names more than ${most.parents.toLocaleString('en')} parents`;
    if (much !== '') break;
    const have = await commitsHere(store, page.rows.flatMap(({ id, parents }) => [id, ...(parents ?? [])]));
    const before = seen.size;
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
    if (seen.size === before) throw lie(remote, 'gives a list that never ends.');
    if (seen.size > most.rows) much = `has more than ${most.rows.toLocaleString('en')} rows`;
    if (pages >= mostPages) much = `comes in more than ${mostPages.toLocaleString('en')} pieces`;
    if (much !== '') break;
    page = await door.list(page.older);
  }
  const tooMuch = `The list of the server ${much}, and one fetch reads no more. This line needs something that stands below that. So long a list is no ordinary work: tell whoever runs the server.`;
  const found: Missing = { lines, badLines, others: count - lines.length - badLines.length, missing, wrong, lacks, far: open, long: new Set(), tooMuch, bytes: 0 };
  if (much === '') {
    open.forEach((id) => lacks.add(id));
    open.clear();
  }
  if (open.size > 0) found.bytes = await askBelow(store, door, found, turnOf, { ...most, pages: most.pages - pages, parents: Math.max(most.parents - named, most.parents * BELOW) }, (asked) => during?.({ kind: 'list', rows: seen.size + asked }));
  return found;
}

/**
 * Looks for what stands below the part of the list that was read. The text of a checkpoint names its parents too, and
 * each server gives it, so the way goes on from one to the next without the list. The line that somebody waits for has
 * the first turn alone. The others take their turns, and one that already needs a great part of the list is what made it
 * too long, so nobody goes after that one.
 */
async function askBelow(store: Store, door: Door, { lines, missing, lacks, far, long }: Missing, turnOf: (name: string) => number, most: Limits, during: (asked: number) => void): Promise<number> {
  let asked = 0;
  let named = 0;
  let bytes = 0;
  for (const turn of [0, 1, 2]) {
    const all = lines.filter(({ name }) => turnOf(name) === turn).map(({ end }) => end);
    const lengths = lengthsOf(missing, inOrder(missing, all, new Map()));
    for (const end of all) if ((lengths.get(end) ?? 0) > most.rows / 10) long.add(end);
    const ends = all.filter((end) => !long.has(end));
    const open = [...new Set([...ends, ...inOrder(missing, ends, new Map()).flatMap((id) => missing.get(id)!)])].filter((id) => far.has(id));
    // A long line below the list that nobody here knows would otherwise cost each later call thousands of requests in vain.
    const room = turn < 2 ? most.pages : asked + Math.floor((most.pages - asked) / 5);
    for (let at = 0; at < open.length && asked < room && named <= most.parents && bytes <= most.fetchBytes / 2; ) {
      const ids = open.slice(at, at + Math.min(AT_ONCE, room - asked));
      at += ids.length;
      asked += ids.length;
      const part = await Promise.all(ids.map((id) => door.files(id)));
      await checkKey(door, part);
      for (const [index, given] of part.entries()) {
        const id = ids[index]!;
        bytes += given.bytes;
        // It stays one that nobody has looked for.
        if ('tooSlow' in given) continue;
        far.delete(id);
        if ('gone' in given) {
          lacks.add(id);
          continue;
        }
        // What is wrong with it is found when its turn comes to be stored.
        const parents = ('id' in given && given.id === id && readCommit(given)?.parents) || [];
        missing.set(id, parents);
        named += parents.length;
      }
      const next = [...new Set(ids.flatMap((id) => missing.get(id) ?? []))].filter((id) => !missing.has(id) && !lacks.has(id) && !far.has(id));
      const here = await commitsHere(store, next);
      for (const id of next.filter((one) => !here.has(one))) {
        far.add(id);
        open.push(id);
      }
      during(asked);
    }
  }
  return bytes;
}

/** A 404 is also what a key gets that has just ended, and then no text is gone. The list says which of the two it is. */
async function checkKey(door: Door, part: (Given | undefined)[]): Promise<void> {
  if (part.some((given) => given && 'gone' in given && given.gone === 'perhaps')) await door.list(null);
}

/** How many checkpoints stand one on the other up to each of these, by an order in which parents come first. */
function lengthsOf(missing: Missing['missing'], order: string[]): Map<string, number> {
  const lengths = new Map<string, number>();
  for (const id of order) lengths.set(id, 1 + missing.get(id)!.reduce((most, parent) => Math.max(most, lengths.get(parent) ?? 0), 0));
  return lengths;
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
  /** How many were stored. */
  count: number;
  /** What did not pass the look, and all that is built on it. `gone`: the server does not have the text. `late`: the call ended before its turn. */
  bad: Map<string, Bad | 'gone' | 'late'>;
  /** Whether those that are late are so because the line here is slow. */
  slow: boolean;
}

/**
 * Gets the checkpoints, looks at each one and stores them in steps. What it gives goes on until so many of them had their
 * turn, and writes into `brought` what became of them. Parents come first, so whatever is in the store has
 * all that comes before it. In a shared place anybody can have sent a bad one, so it stops only what is built on it.
 *
 * Whatever ends the call, what came whole is stored first. With a server that gives only a few at a time, the next call
 * would otherwise ask for the same ones again, and never come to an end.
 */
function bring(store: Store, door: Door, wanted: string[], missing: Missing['missing'], before: number, most: Limits, { during, signal }: FetchOptions, brought: Brought): (until: number) => Promise<void> {
  const look = makeLook(loadRules(store));
  const breathe = makeBreath(signal, GRACE_MS);
  const { bad } = brought;
  let ready: { sent: Sent; looked: Looked }[] = [];
  let bytes = 0;
  /** What came in this call, also what nobody can use. */
  let all = before;
  /** Six large texts at once can be too much for a line that brings each one of them in time. */
  let atOnce = AT_ONCE;
  let slow = 0;
  const items = new Map<string, string>();
  const itemsOf = async (id: string | undefined): Promise<string | null> => {
    if (id === undefined) return null;
    return items.get(id) ?? old.get(id) ?? (await readObjects(store, [`${id}:items.jsonl`]))[0]?.text ?? null;
  };
  /** Of those that were here before. One git for all of a step, because thousands of lines can each go on by one. What it cannot read is asked for alone, and then the fault has its name. */
  let old = new Map<string, string>();
  const readOld = async (asked: string[]): Promise<void> => {
    const ids = [...new Set(asked.flatMap((id) => missing.get(id)!.slice(0, 1)))].filter((id) => !missing.has(id));
    const found = ids.length === 0 ? [] : await readObjects(store, ids.map((id) => `${id}:items.jsonl`)).catch(() => []);
    old = new Map(found.flatMap((blob, index) => (blob === null ? [] : [[ids[index]!, blob.text] as const])));
  };
  const onBad = (id: string): boolean => {
    if (bad.has(id)) return true;
    const found = missing.get(id)!.map((parent) => bad.get(parent)).find((one) => one !== undefined);
    if (found) bad.set(id, found);
    return found !== undefined;
  };
  const flush = async (): Promise<void> => {
    if (ready.length > 0) await storeSent(store, ready);
    brought.count += ready.length;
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
    const looked = look(given, await itemsOf(missing.get(id)![0]));
    return 'problem' in looked ? looked : { sent: given, looked };
  };
  const step = async (asked: string[]): Promise<void> => {
    const part = await Promise.all(asked.map(get));
    for (const [index, given] of part.entries()) {
      if (reason !== undefined || !given || !('tooSlow' in given)) continue;
      atOnce = 1;
      if (slow < SLOW) part[index] = await get(asked[index]!);
      if (part[index] && 'tooSlow' in part[index]) slow++;
    }
    if (reason === undefined) await checkKey(door, part).catch((error: unknown) => (reason ??= error));
    await readOld(asked);
    for (const [index, given] of part.entries()) {
      const id = asked[index]!;
      all += given?.bytes ?? 0;
      if (onBad(id)) continue;
      // What is built on one that did not come cannot be stored without it. When it was a request that failed, the call ends behind this step.
      if (given === undefined || 'gone' in given) {
        bad.set(id, 'gone');
        continue;
      }
      if ('tooSlow' in given) {
        bad.set(id, 'late');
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
  let at = 0;
  return async (until) => {
    if (at === until) return;
    try {
      while (at < until && reason === undefined) {
        if (all > most.fetchBytes || slow >= SLOW) {
          // What is whole by now still moves, and so the next call has less to bring.
          for (const id of wanted.slice(at, until)) if (!onBad(id)) bad.set(id, 'late');
          at = until;
          break;
        }
        const some = wanted.slice(at, Math.min(at + atOnce, until));
        at += some.length;
        await step(some.filter((id) => !onBad(id)));
        if (reason === undefined) during?.({ kind: 'far', done: at, of: wanted.length });
      }
    } catch (error) {
      reason ??= error;
    }
    await flush();
    if (reason !== undefined) throw reason;
    brought.slow = slow > 0;
    if (at === wanted.length && brought.count > STEP.count) await packNow(store);
  };
}

/** The look at what comes passes over what is missing of an own branch, and that is a damage to hear of. */
const isOwnWhole = async (store: Store): Promise<boolean> => (await tryGit(store.dir, ['rev-list', '--objects', '--quiet', '--branches', '--'])).code === 0;

/** The last look before a name leads to something: git goes through all that the ends need and that no name leads to yet. */
async function checkComplete(store: Store, ends: string[]): Promise<void> {
  if (ends.length === 0) return;
  // Without `--ignore-missing` a remembered end that is gone from the store would stop every fetch. It passes over an end of now too, so these are looked at first.
  const here = await commitsHere(store, ends);
  const { code } = await tryGit(store.dir, ['rev-list', '--ignore-missing', '--objects', '--quiet', '--stdin'], `${ends.join('\n')}\n--not\n--branches\n--remotes\n`);
  if (code !== 0 || ends.some((end) => !here.has(end))) throw new CheckpointError('STORE', 'What came from the server is not complete in this store, so no line was moved. `checkpoint verify` looks whether the store is whole.');
}
