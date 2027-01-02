import { makeBreath } from '../breathe.ts';
import { CheckpointError } from '../errors.ts';
import { addMissing, commitEvents, readEvents, sizeOfEvents, type CheckpointEvent } from '../events.ts';
import { openFilter } from '../filter/filter.ts';
import { commitsHere } from '../git/objects.ts';
import { goOn } from '../git/refs.ts';
import type { Store } from '../git/store.ts';
import { compareItems } from '../items/compare.ts';
import { inTurn } from '../turn.ts';
import { walk } from '../walk.ts';
import { LIMITS, type Door } from './ask.ts';
import { clearOld, endsNow, writeEnd, type Whose } from './ends.ts';
import { isKnown, type Remote } from './servers.ts';
import { writeSize } from './size.ts';

/** Where a line ends, as an answer of the server said it. */
export interface Said {
  line: string;
  end: string;
}
export interface Remembered {
  /** What the store remembered when this began. */
  before: Map<string, string>;
  /** What it remembers now. */
  now: Map<string, string>;
  /** Lines whose name the disk does not take, or where something else stands. */
  unheld: Set<string>;
  /** Lines that stay where they were, because `events.jsonl` has no room for what is new on them, each with the sentence that says so. */
  full: Map<string, string>;
}

/**
 * Remembers where lines end at the server, and writes the events of what came with them.
 *
 * An answer can be late: another `fetch` or `push` in this store has asked after us and was done before us. So an end
 * that is not built on the remembered one is only taken when the server, asked once more, still names it. Then the line
 * itself went back there, for example because the server came out of a backup.
 */
export async function remember(store: Store, door: Door, remote: Remote, whose: Whose, said: Said[], { eventBytes = LIMITS.eventBytes, signal }: { eventBytes?: number; signal?: AbortSignal | undefined } = {}): Promise<Remembered> {
  const before = await endsNow(store, remote.name, whose);
  const known = new Map<string, boolean>();
  const breathe = makeBreath(signal);
  /** Looks for each of these whether it is built on the end that was remembered. One that is not in the store any more binds nobody. */
  const look = async (these: Said[], ends: Map<string, string>): Promise<void> => {
    const pairs = these.flatMap(({ line, end }) => (ends.has(line) && !known.has(`${end} ${ends.get(line)}`) ? [{ end, old: ends.get(line)! }] : []));
    if (pairs.length === 0) return;
    const here = await commitsHere(store, pairs.map(({ old }) => old));
    const both = pairs.filter(({ old }) => here.has(old));
    const found = await goOn(store, both, breathe);
    for (const { end, old } of pairs) known.set(`${end} ${old}`, true);
    both.forEach(({ end, old }, index) => known.set(`${end} ${old}`, found[index]!));
  };
  const builds = (end: string, old: string): boolean => known.get(`${end} ${old}`)!;
  const changed = said.filter(({ line, end }) => before.get(line) !== end);
  if (changed.length === 0) return { before, now: before, unheld: new Set(), full: new Map() };

  await look(changed, before);
  const odd = new Set(changed.filter(({ line, end }) => before.has(line) && !builds(end, before.get(line)!)).map(({ line }) => line));
  const again = new Map(odd.size === 0 ? [] : (await door.list(null)).lines.map(({ name, end }) => [name, end]));
  const taken = changed.filter(({ line, end }) => !odd.has(line) || again.get(line) === end);
  const { events, tooMany, size, needs } = await eventsOf(store, taken.map(({ end }) => end), eventBytes, signal);
  const full = new Map(taken.flatMap(({ line, end }) => (tooMany.has(end) ? [[line, tooMany.get(end)!] as const] : [])));

  // The events come before the ends, so a call that is cut off in between does both again. Whoever builds the events
  // anew has a turn too, and never sees the one without the other.
  const done = await inTurn(store, async (still) => {
    if (!isKnown(store, remote)) throw new CheckpointError('REMOTE', `The server "${remote.name}" was taken away in the meantime, so nothing of it is remembered.`);
    // Another `fetch` in this store can have used the room since it was counted.
    const sizeNow = sizeOfEvents(store);
    if (events.length > 0 && sizeNow !== size && sizeNow + needs > eventBytes) return null;
    const now = await endsNow(store, remote.name, whose);
    const moves: Said[] = [];
    const left = taken.filter(({ line }) => !full.has(line));
    // Nearly always nothing is left to look at: only what another `fetch` moved since.
    await look(left.filter(({ line, end }) => now.get(line) !== end), now);
    for (const one of left) {
      const old = now.get(one.line);
      if (old === one.end) continue;
      const wentBack = odd.has(one.line) && old === before.get(one.line);
      if (old === undefined || wentBack || builds(one.end, old)) moves.push(one);
      still();
    }
    still();
    addMissing(store, events);
    const unheld = new Set<string>();
    for (const [index, { line, end }] of moves.entries()) {
      // Each one is written to the disk. Those that are there by now have their events, so a stop leaves nothing half done.
      if (index % 100 === 99) await breathe();
      still();
      if (writeEnd(store, { remote: remote.name, whose, line }, end)) now.set(line, end);
      else unheld.add(line);
    }
    clearOld(store);
    return { before, now, unheld, full };
  });
  return done ?? remember(store, door, remote, whose, said, { eventBytes, signal });
}

interface Events {
  events: CheckpointEvent[];
  /** The ends for whose events there is no room, and what a person reads about it. */
  tooMany: Map<string, string>;
  /** How long the file was when the room was counted, and how much these take. */
  size: number;
  needs: number;
}

/** What came in has its event here too, so that whoever reads the stream learns of it. */
async function eventsOf(store: Store, ends: string[], most: number, signal: AbortSignal | undefined): Promise<Events> {
  const tooMany: Events['tooMany'] = new Map();
  if (ends.length === 0) return { events: [], tooMany, size: 0, needs: 0 };
  // `--ignore-missing` is for a remembered end that is gone. One of now would be passed over too, and its events with it.
  if ((await commitsHere(store, ends)).size < new Set(ends).size) throw new CheckpointError('STORE', 'What came from the server is not in this store any more, so no line was moved. `checkpoint verify` looks whether the store is whole.');
  const filter = openFilter(store);
  const breathe = makeBreath(signal);
  const size = sizeOfEvents(store);
  /** A call that was cut off can have written some of them already. */
  let there: Set<string> | undefined;
  const news = new Map<string, New>();
  let bytes = size;
  /** Gives the events of all that the ends bring, until there is no room for more. What each checkpoint needs goes on into `news`. */
  const build = async (from: string[]): Promise<CheckpointEvent[]> => {
    let events: CheckpointEvent[] = [];
    for await (const { checkpoint, parentItems } of walk(store, ['--ignore-missing', ...from, '--not', '--branches', '--remotes'])) {
      await breathe();
      there ??= new Set(readEvents(store).map(({ id }) => id));
      const fresh = commitEvents(store, checkpoint.id, checkpoint.envelope, compareItems(parentItems, checkpoint.items), filter).filter(({ id }) => !there!.has(id));
      const needs = fresh.reduce((sum, event) => sum + Buffer.byteLength(JSON.stringify(event)) + 1, 0);
      news.set(checkpoint.id, { parents: checkpoint.envelope.parents, needs });
      bytes += needs;
      // Otherwise a flood would fill the memory.
      if (bytes > most) events = [];
      else for (const event of fresh) events.push(event);
    }
    return events;
  };
  const all = await build(ends);
  if (bytes === size || bytes <= most) return { events: all, tooMany, size, needs: bytes - size };

  const fit = await whatFits(news, new Set(ends), most - size, breathe);
  // When the file was nearly full before, this line is not the reason.
  const problem =
    size * 2 > most
      ? `The file events.jsonl in this store has ${writeSize(size)} already, and what comes from a server makes it no longer than ${writeSize(most)}. \`checkpoint events --rebuild\` makes it anew from the history. Is it as long after that, and your own history is not that long, then the lines of a server fill it: take that server away with \`checkpoint remote remove\`, build it anew once more, and add the server again.`
      : `With what is new on it the file events.jsonl in this store would be longer than ${writeSize(most)}. So many events are no ordinary work: tell whoever runs the server.`;
  for (const end of ends) if (!fit.has(end)) tooMany.set(end, problem);
  bytes = size;
  const events = fit.size === 0 ? [] : await build([...fit]);
  return { events, tooMany, size, needs: bytes - size };
}

export interface New {
  parents: string[];
  /** The bytes of its events. */
  needs: number;
}

/**
 * The ends for which there is room, those that need the least first: a flood cannot use up the room before the others had
 * their turn. What two of them share is counted once.
 */
export async function whatFits(news: Map<string, New>, ends: Set<string>, room: number, breathe: () => Promise<void>): Promise<Set<string>> {
  const taken = new Set<string>();
  // What does not fit never fits later: of what it needs no more can be taken by others than the room shrinks by.
  const tooMuch = new Set<string>();
  /** What one needs beside all that is taken, until the next one is. Thousands of lines can stand on one long history. */
  const known = new Map<string, number>();
  const open = (id: string): boolean => news.has(id) && !taken.has(id);
  const fits = (needs: number): boolean => needs === 0 || needs <= room;

  /** These and all that comes before them, as far as it is not taken. */
  const gather = (from: string[]): { ids: Set<string>; needs: number } => {
    const ids = new Set(from.filter(open));
    let needs = 0;
    for (const id of ids) {
      needs += news.get(id)!.needs;
      if (tooMuch.has(id) || !fits(needs)) return { ids, needs: Infinity };
      for (const parent of news.get(id)!.parents) if (open(parent)) ids.add(parent);
    }
    return { ids, needs };
  };
  const needsOf = (end: string): number => {
    const way: string[] = [];
    let needs = 0;
    for (let at: string | undefined = end; at !== undefined && open(at); ) {
      const before = known.get(at);
      if (before !== undefined) {
        needs = before;
        break;
      }
      way.push(at);
      const parents: string[] = news.get(at)!.parents.filter(open);
      // Where histories came together, what both sides have is counted once.
      if (parents.length > 1) needs = gather(parents).needs;
      at = parents.length === 1 ? parents[0] : undefined;
    }
    for (const id of way.reverse()) {
      needs += news.get(id)!.needs;
      if (!fits(needs)) tooMuch.add(id);
      known.set(id, needs);
    }
    return needs;
  };

  const all: { end: string; needs: number }[] = [];
  for (const end of ends) {
    await breathe();
    all.push({ end, needs: needsOf(end) });
  }
  const fit = new Set<string>();
  for (const { end } of all.sort((a, b) => a.needs - b.needs)) {
    await breathe();
    if (tooMuch.has(end) || !fits(needsOf(end))) continue;
    const { ids, needs } = gather([end]);
    ids.forEach((id) => taken.add(id));
    if (ids.size > 0) known.clear();
    room -= needs;
    fit.add(end);
  }
  return fit;
}
