import { makeBreath } from '../breathe.ts';
import { CheckpointError } from '../errors.ts';
import { addMissing, commitEvents, sizeOfEvents, type CheckpointEvent } from '../events.ts';
import { openFilter } from '../filter/filter.ts';
import { commitsHere } from '../git/objects.ts';
import { comesAfter } from '../git/refs.ts';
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
  /** Whether `end` is built on `old`. An end that is not in the store any more binds nobody. */
  const builds = async (end: string, old: string): Promise<boolean> => {
    const name = `${end} ${old}`;
    if (!known.has(name)) known.set(name, (await commitsHere(store, [old])).size === 0 || (await comesAfter(store, end, old)));
    return known.get(name)!;
  };
  const changed = said.filter(({ line, end }) => before.get(line) !== end);
  if (changed.length === 0) return { before, now: before, unheld: new Set() };

  const odd = new Set<string>();
  for (const { line, end } of changed) if (before.has(line) && !(await builds(end, before.get(line)!))) odd.add(line);
  const again = new Map(odd.size === 0 ? [] : (await door.list(null)).lines.map(({ name, end }) => [name, end]));
  const taken = changed.filter(({ line, end }) => !odd.has(line) || again.get(line) === end);
  const events = await eventsOf(store, remote, taken.map(({ end }) => end), eventBytes, signal);

  // The events come before the ends, so a call that is cut off in between does both again. Whoever builds the events
  // anew has a turn too, and never sees the one without the other.
  return inTurn(store, async (still) => {
    if (!isKnown(store, remote)) throw new CheckpointError('REMOTE', `The server "${remote.name}" was taken away in the meantime, so nothing of it is remembered.`);
    const now = await endsNow(store, remote.name, whose);
    const moves: Said[] = [];
    for (const one of taken) {
      const old = now.get(one.line);
      if (old === one.end) continue;
      const wentBack = odd.has(one.line) && old === before.get(one.line);
      if (old === undefined || wentBack || (await builds(one.end, old))) moves.push(one);
      still();
    }
    still();
    addMissing(store, events);
    const unheld = new Set<string>();
    const breathe = makeBreath(signal);
    for (const [index, { line, end }] of moves.entries()) {
      // Each one is written to the disk. Those that are there by now have their events, so a stop leaves nothing half done.
      if (index % 100 === 99) await breathe();
      still();
      if (writeEnd(store, { remote: remote.name, whose, line }, end)) now.set(line, end);
      else unheld.add(line);
    }
    clearOld(store);
    return { before, now, unheld };
  });
}

/** What came in has its event here too, so that whoever reads the stream learns of it. */
async function eventsOf(store: Store, remote: Remote, ends: string[], most: number, signal: AbortSignal | undefined): Promise<CheckpointEvent[]> {
  if (ends.length === 0) return [];
  // `--ignore-missing` is for a remembered end that is gone. One of now would be passed over too, and its events with it.
  if ((await commitsHere(store, ends)).size < new Set(ends).size) throw new CheckpointError('STORE', 'What came from the server is not in this store any more, so no line was moved. `checkpoint verify` looks whether the store is whole.');
  const filter = openFilter(store);
  const events: CheckpointEvent[] = [];
  const breathe = makeBreath(signal);
  let bytes = sizeOfEvents(store);
  for await (const { checkpoint, parentItems } of walk(store, ['--ignore-missing', ...ends, '--not', '--branches', '--remotes'])) {
    await breathe();
    for (const event of commitEvents(store, checkpoint.id, checkpoint.envelope, compareItems(parentItems, checkpoint.items), filter)) {
      bytes += Buffer.byteLength(JSON.stringify(event));
      if (bytes > most) throw new CheckpointError('SERVER', `With what came from the server "${remote.name}" the file events.jsonl would be longer than ${writeSize(most)}, so no line was moved. So many events are no ordinary work: look at who sent them.`);
      events.push(event);
    }
  }
  return events;
}
