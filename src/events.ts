import { constants } from 'node:buffer';
import { randomUUID } from 'node:crypto';
import { appendFileSync, closeSync, existsSync, openSync, readFileSync, readSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { CheckpointError } from './errors.ts';
import { NO_TITLE, openFilter, type Filter } from './filter/filter.ts';
import type { Counts, Envelope, Item, Span } from './form/types.ts';
import { gitText, tryGit } from './git/run.ts';
import { shownName, type Store } from './git/store.ts';
import { parseJson } from './json.ts';
import { compareItems, countChanges, type Comparison } from './items/compare.ts';
import { takeAway } from './record/disk.ts';
import { Dates } from './dates.ts';
import { passedEvents, tryToTell } from './passed.ts';
import { inTurn } from './turn.ts';
import { linesOf, NoCheckpoint, walk } from './walk.ts';
import { utc } from './times.ts';

export type EventType = 'checkpoint.saved' | 'checkpoint.merged' | 'memory.taken_back' | 'branch.started' | 'handover.made' | 'due.passed';

/** One thing that happened, in the form of CloudEvents 1.0. */
export interface CheckpointEvent {
  specversion: '1.0';
  id: string;
  source: string;
  type: EventType;
  subject: string;
  time: string;
  datacontenttype: 'application/json';
  data: {
    checkpoint: string;
    branch: string;
    /** Not in `memory.taken_back`: the event of its checkpoint stands before it and has the title. */
    title?: string;
    happened: Span;
    recorded: string;
    counts: Counts;
    lines: string[];
    item?: string;
    for?: string;
    /** The date of `item` that has passed, as the item has it. */
    due?: string;
  };
}

const LINES = 5;
const LETTERS = 100;
export const NO_LINE = 'A line was left out.';

export function clip(text: string, letters = LETTERS): string {
  const all = [...text];
  return all.length <= letters ? text : `${all.slice(0, letters - 1).join('').trimEnd()}…`;
}

function shortLines(c: Comparison): string[] {
  const lines = [
    ...c.taken_back.map((item) => `taken back: ${item.text}`),
    ...c.closed.map((item) => `${item.status}: ${item.text}`),
    ...c.new.map((item) => `new ${item.kind}: ${item.text}`),
    ...c.changed.map(({ now }) => `changed ${now.kind}: ${now.text}`),
  ];
  return lines.slice(0, LINES);
}

export function makeEvent(store: Store, type: EventType, id: string, time: string, data: CheckpointEvent['data']): CheckpointEvent {
  return { specversion: '1.0', id, source: `urn:uuid:${store.id}`, type, subject: data.checkpoint, time, datacontenttype: 'application/json', data };
}

/**
 * The events of a commit follow from the commit alone, so they can be built anew with the same ids.
 * The texts go through the filter once more, because a rule can be younger than an item.
 */
export function commitEvents(store: Store, id: string, envelope: Envelope, c: Comparison, filter: Filter = openFilter(store)): CheckpointEvent[] {
  return filter.together(0, () => buildEvents(store, id, envelope, c, filter));
}

function buildEvents(store: Store, id: string, envelope: Envelope, c: Comparison, filter: Filter): CheckpointEvent[] {
  const { branch, happened, recorded, parents } = envelope;
  const clean = (line: string): string => filter.line(line, NO_LINE);
  const title = filter.line(envelope.title, NO_TITLE);
  const lines = envelope.lines.length > 0 ? envelope.lines.map(clean) : shortLines(c).map(clean).map((line) => clip(line));
  const about = { happened, recorded, counts: countChanges(c), lines };
  const merged = parents.length > 1;
  return [
    makeEvent(store, merged ? 'checkpoint.merged' : 'checkpoint.saved', `${id}:${merged ? 'merged' : 'saved'}`, recorded, { checkpoint: id, branch, title, ...about }),
    ...c.taken_back.map((item: Item) =>
      makeEvent(store, 'memory.taken_back', `${id}:taken_back:${item.id}`, recorded, {
        checkpoint: id,
        branch,
        ...about,
        lines: [`taken back: ${item.text}`, `reason: ${item.reason ?? ''}`].map(clean).map((line) => clip(line)),
        item: item.id,
      }),
    ),
  ];
}

/** For what is not a commit: a branch was started, a handover was made. */
export function otherEvent(store: Store, type: 'branch.started' | 'handover.made', data: CheckpointEvent['data'], time = utc()): CheckpointEvent {
  return makeEvent(store, type, randomUUID(), time, data);
}

const fileOf = (store: Store): string => join(store.dir, 'events.jsonl');
export const sizeOfEvents = (store: Store): number => statSync(fileOf(store), { throwIfNoEntry: false })?.size ?? 0;
const writeEvents = (events: CheckpointEvent[]): string => events.map((event) => `${JSON.stringify(event)}\n`).join('');

/** One write at the end of the file, so the lines of two writers do not mix. */
export function appendEvents(store: Store, events: CheckpointEvent[]): void {
  appendFileSync(fileOf(store), `${endsInALine(fileOf(store)) ? '' : '\n'}${writeEvents(events)}`);
}

/** Adds those that are not there yet. It belongs into a turn, or two that do so at once write the same ones. */
export function addMissing(store: Store, events: CheckpointEvent[]): void {
  if (events.length === 0) return;
  const known = new Set(readEvents(store).map(({ id }) => id));
  const missing = events.filter(({ id }) => !known.has(id));
  if (missing.length === 0) return;
  try {
    appendEvents(store, missing);
  } catch {
    throw new CheckpointError('STORE', 'The events could not be written into the store. Look at the rights of its folder and at the room on the disk, and call it again.');
  }
}

/** A program that died while writing, or a full disk, leaves half a line. The next event must not be glued to it. */
function endsInALine(file: string): boolean {
  const size = statSync(file, { throwIfNoEntry: false })?.size ?? 0;
  if (size === 0) return true;
  const handle = openSync(file, 'r');
  try {
    const end = Buffer.alloc(1);
    readSync(handle, end, 0, 1, size - 1);
    return end[0] === 10;
  } finally {
    closeSync(handle);
  }
}

function parseEvent(line: string): CheckpointEvent | null {
  try {
    const event = parseJson(line) as CheckpointEvent | null;
    return typeof event?.id === 'string' ? event : null;
  } catch {
    return null; // A program that died while writing leaves half a line. The rebuild puts it right.
  }
}

const MOST_LINES = 2_000_000;
const tooLong = (): CheckpointError => new CheckpointError('STORE', '"events.jsonl" in the store is too long to be read. Delete it, and `checkpoint events --rebuild` makes it anew from the history, without the handovers and the starts of branches.');

/** One line after the other: a file with nothing but line feeds has more of them than fit into one list. */
function eventsIn(text: string): CheckpointEvent[] {
  const events: CheckpointEvent[] = [];
  let lines = 0;
  for (let at = 0, end = 0; at < text.length; at = end + 1) {
    if (++lines > MOST_LINES) throw tooLong();
    end = text.indexOf('\n', at);
    if (end === -1) end = text.length;
    const event = end === at ? null : parseEvent(text.slice(at, end));
    if (event !== null) events.push(event);
  }
  return events;
}

export function readEvents(store: Store, since?: string): CheckpointEvent[] {
  if (sizeOfEvents(store) > constants.MAX_STRING_LENGTH) throw tooLong();
  let text = '';
  try {
    if (existsSync(fileOf(store))) text = readFileSync(fileOf(store), 'utf8');
  } catch {
    throw new CheckpointError('STORE', '"events.jsonl" in the store cannot be read. Look at its rights, and whether it is a file.');
  }
  const events = eventsIn(text);
  if (since === undefined) return events;
  const at = events.findIndex((event) => event.id === since);
  if (at === -1) throw new CheckpointError('NOT_FOUND', 'There is no event with this id.');
  return events.slice(at + 1);
}

/** Hears why the dates that have passed could not be told. Whoever follows hears it once, until the reason is another one. */
export type Trouble = (error: CheckpointError) => void;

/** The same after a look at the dates: what has passed since the last look is written into the file first. */
export async function readEventsNow(store: Store, since?: string, trouble: Trouble = () => {}): Promise<CheckpointEvent[]> {
  const found = await tryToTell(store, new Dates(store));
  if (found) trouble(found);
  return readEvents(store, since);
}

/**
 * Gives the events that are there and then each new one, until the signal ends it. Every `datesEveryMs` it looks whether
 * a date has passed. It never sleeps until a date: a clock can be set, and a computer can sleep.
 */
export async function* followEvents(store: Store, options: { since?: string; signal?: AbortSignal; everyMs?: number; datesEveryMs?: number; trouble?: Trouble } = {}): AsyncGenerator<CheckpointEvent> {
  const { signal, everyMs = 300, datesEveryMs = 15_000, trouble = () => {} } = options;
  const file = fileOf(store);
  // By their ids and not by the last one: in a file that is built anew another event can stand before it.
  const given = new Set<string>();
  const dates = new Dates(store);
  let looked = -Infinity;
  let said = '';
  let place = { ino: 0, size: 0 };
  let rest = Buffer.alloc(0);
  while (!signal?.aborted) {
    // Not by the clock of the day, which can go back.
    if (performance.now() - looked >= datesEveryMs) {
      const found = await tryToTell(store, dates);
      if (found && found.message !== said) trouble(found);
      said = found?.message ?? '';
      looked = performance.now();
    }
    const now = existsSync(file) ? statSync(file) : { ino: 0, size: 0 };
    if (now.ino !== place.ino || now.size < place.size) {
      // The first look, or the file was built anew.
      const size = now.size;
      const all = readEvents(store);
      if (place.ino === 0 && options.since !== undefined) {
        const at = all.findIndex((event) => event.id === options.since);
        if (at === -1) throw new CheckpointError('NOT_FOUND', 'There is no event with this id.');
        for (const { id } of all.slice(0, at + 1)) given.add(id);
      }
      place = { ino: now.ino, size };
      rest = Buffer.alloc(0);
      yield* fresh(all);
    }
    // Also what came between the look at the size and the reading.
    yield* fresh(readOn());
    try {
      await wait(everyMs, undefined, { signal });
    } catch {
      return;
    }
  }

  function* fresh(events: CheckpointEvent[]): Generator<CheckpointEvent> {
    for (const event of events) {
      if (given.has(event.id)) continue;
      given.add(event.id);
      yield event;
    }
  }

  function readOn(): CheckpointEvent[] {
    const size = existsSync(file) ? statSync(file).size : 0;
    if (size <= place.size) return [];
    const chunk = Buffer.alloc(size - place.size);
    const handle = openSync(file, 'r');
    const read = readSync(handle, chunk, 0, chunk.length, place.size);
    closeSync(handle);
    place.size += read;
    rest = Buffer.concat([rest, chunk.subarray(0, read)]);
    const end = rest.lastIndexOf(10) + 1;
    const events = rest.toString('utf8', 0, end).split('\n').map(parseEvent).filter((event) => event !== null);
    rest = rest.subarray(end);
    return events;
  }
}

/**
 * Builds the file anew from the history. Events that are not commits are carried over from the old file, also of dates:
 * one that was told by a clock that was wrong would otherwise be told twice. A `fetch` adds
 * its events and moves its ends in one turn, and this writes in one too, so nothing that came in is left out.
 */
export async function rebuildEvents(store: Store): Promise<number> {
  const filter = openFilter(store);
  for (;;) {
    const before = await refsNow(store);
    const built: CheckpointEvent[] = [];
    try {
      for await (const step of walk(store)) {
        built.push(...commitEvents(store, step.checkpoint.id, step.checkpoint.envelope, compareItems(step.parentItems, step.checkpoint.items), filter));
      }
    } catch (error) {
      throw (error instanceof NoCheckpoint && (await ofAServer(store, error.id))) || error;
    }
    const passed = await passedEvents(store, new Dates(store));
    const inHistory = new Set(passed.map(({ id }) => id));
    const count = await inTurn(store, async (still) => {
      if ((await refsNow(store)) !== before) return null;
      const old = readEvents(store);
      const carried = old.filter(({ type }) => type === 'branch.started' || type === 'handover.made');
      const events = [...carried, ...built, ...passed, ...old.filter(({ type, id }) => type === 'due.passed' && !inHistory.has(id))];
      const places = placesOfDates(old);
      const at = new Map(events.map((event) => [event, places.get(event.id) ?? Date.parse(event.time)]));
      events.sort((a, b) => at.get(a)! - at.get(b)!);
      const fresh = `${fileOf(store)}.${randomUUID()}`;
      try {
        writeFileSync(fresh, writeEvents(events));
        still();
        renameSync(fresh, fileOf(store));
      } catch (error) {
        takeAway(fresh);
        if (error instanceof CheckpointError) throw error;
        throw new CheckpointError('STORE', 'The events could not be built anew, and "events.jsonl" is as it was. Look at the rights of the store and at the room on the disk.');
      }
      // Somebody saved in the meantime, and that event may have gone into the old file.
      return (await refsNow(store)) === before ? events.length : null;
    });
    if (count !== null) return count;
  }
}

/** `verify` goes by the branches, so it does not name one to which only the line of a server leads. */
async function ofAServer(store: Store, id: string): Promise<CheckpointError | null> {
  const { code, out } = await tryGit(store.dir, ['rev-list', '--stdin', '--not', '--branches'], linesOf([id]));
  if (code !== 0 || !out.toString('utf8').includes(id)) return null;
  const [ref] = (await gitText(store.dir, ['for-each-ref', '--format=%(refname)', `--contains=${id}`, 'refs/remotes/'])).split('\n');
  return ref ? new CheckpointError('FORM', `No event was built: what the store remembers of a server under "${shownName(ref)}" leads to a commit that is not a checkpoint. No \`fetch\` stores one like it. \`git --git-dir=<store> update-ref -d <that name>\` forgets it, and your branches stay.`) : null;
}

/**
 * A date is often told late, and then its event stands behind younger ones. It stays there, or whoever reads on from one
 * of those with `since` would miss it.
 */
function placesOfDates(old: CheckpointEvent[]): Map<string, number> {
  const places = new Map<string, number>();
  let latest = -Infinity;
  for (const { type, id, time } of old) {
    latest = Math.max(latest, Date.parse(time) || 0);
    if (type === 'due.passed') places.set(id, latest);
  }
  return places;
}

const refsNow = (store: Store): Promise<string> => gitText(store.dir, ['for-each-ref', '--format=%(objectname) %(refname)', 'refs/heads/', 'refs/remotes/']);
