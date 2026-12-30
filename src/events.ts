import { randomUUID } from 'node:crypto';
import { appendFileSync, closeSync, existsSync, openSync, readFileSync, readSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { CheckpointError } from './errors.ts';
import { NO_TITLE, openFilter, type Filter } from './filter/filter.ts';
import type { Counts, Envelope, Item, Span } from './form/types.ts';
import { gitText } from './git/run.ts';
import type { Store } from './git/store.ts';
import { compareItems, countChanges, type Comparison } from './items/compare.ts';
import { inTurn } from './turn.ts';
import { walk } from './walk.ts';
import { utc } from './times.ts';

export type EventType = 'checkpoint.saved' | 'checkpoint.merged' | 'memory.taken_back' | 'branch.started' | 'handover.made';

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
    title: string;
    happened: Span;
    recorded: string;
    counts: Counts;
    lines: string[];
    item?: string;
    for?: string;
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

function makeEvent(store: Store, type: EventType, id: string, time: string, data: CheckpointEvent['data']): CheckpointEvent {
  return { specversion: '1.0', id, source: `urn:uuid:${store.id}`, type, subject: data.checkpoint, time, datacontenttype: 'application/json', data };
}

/**
 * The events of a commit follow from the commit alone, so they can be built anew with the same ids.
 * The texts go through the filter once more, because a rule can be younger than an item.
 */
export function commitEvents(store: Store, id: string, envelope: Envelope, c: Comparison, filter: Filter = openFilter(store)): CheckpointEvent[] {
  const { branch, happened, recorded, parents } = envelope;
  const clean = (line: string): string => filter.line(line, NO_LINE);
  const title = filter.line(envelope.title, NO_TITLE);
  const lines = envelope.lines.length > 0 ? envelope.lines.map(clean) : shortLines(c).map(clean).map((line) => clip(line));
  const data = { checkpoint: id, branch, title, happened, recorded, counts: countChanges(c), lines };
  const merged = parents.length > 1;
  return [
    makeEvent(store, merged ? 'checkpoint.merged' : 'checkpoint.saved', `${id}:${merged ? 'merged' : 'saved'}`, recorded, data),
    ...c.taken_back.map((item: Item) =>
      makeEvent(store, 'memory.taken_back', `${id}:taken_back:${item.id}`, recorded, {
        ...data,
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
  if (missing.length > 0) appendEvents(store, missing);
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
    const event = JSON.parse(line) as CheckpointEvent | null;
    return typeof event?.id === 'string' ? event : null;
  } catch {
    return null; // A program that died while writing leaves half a line. The rebuild puts it right.
  }
}

export function readEvents(store: Store, since?: string): CheckpointEvent[] {
  const text = existsSync(fileOf(store)) ? readFileSync(fileOf(store), 'utf8') : '';
  const events = text.split('\n').map(parseEvent).filter((event) => event !== null);
  if (since === undefined) return events;
  const at = events.findIndex((event) => event.id === since);
  if (at === -1) throw new CheckpointError('NOT_FOUND', 'There is no event with this id.');
  return events.slice(at + 1);
}

/** Gives the events that are there and then each new one, until the signal ends it. */
export async function* followEvents(store: Store, options: { since?: string; signal?: AbortSignal; everyMs?: number } = {}): AsyncGenerator<CheckpointEvent> {
  const { signal, everyMs = 300 } = options;
  const file = fileOf(store);
  let last = options.since;
  let place = { ino: 0, size: 0 };
  let rest = Buffer.alloc(0);
  while (!signal?.aborted) {
    const now = existsSync(file) ? statSync(file) : { ino: 0, size: 0 };
    if (now.ino !== place.ino || now.size < place.size) {
      // The first look, or the file was built anew: go on behind the last event that was given.
      const size = now.size;
      const all = readEvents(store);
      const at = last === undefined ? -1 : all.findIndex((event) => event.id === last);
      if (at === -1 && last !== undefined && place.ino === 0) throw new CheckpointError('NOT_FOUND', 'There is no event with this id.');
      place = { ino: now.ino, size };
      rest = Buffer.alloc(0);
      const seen = new Set<string>();
      for (const event of all.slice(at + 1)) {
        seen.add(event.id);
        last = event.id;
        yield event;
      }
      // What came between the look at the size and the reading was given already.
      for (const event of readOn()) if (!seen.has(event.id)) yield event;
    } else {
      yield* readOn();
    }
    try {
      await wait(everyMs, undefined, { signal });
    } catch {
      return;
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
    last = events.at(-1)?.id ?? last;
    return events;
  }
}

/**
 * Builds the file anew from the history. Events that are not commits are carried over from the old file. A `fetch` adds
 * its events and moves its ends in one turn, and this writes in one too, so nothing that came in is left out.
 */
export async function rebuildEvents(store: Store): Promise<number> {
  const filter = openFilter(store);
  for (;;) {
    const before = await refsNow(store);
    const built: CheckpointEvent[] = [];
    for await (const step of walk(store)) {
      built.push(...commitEvents(store, step.checkpoint.id, step.checkpoint.envelope, compareItems(step.parentItems, step.checkpoint.items), filter));
    }
    const count = await inTurn(store, async (still) => {
      if ((await refsNow(store)) !== before) return null;
      const events = [...readEvents(store).filter((event) => event.type === 'branch.started' || event.type === 'handover.made'), ...built];
      const at = new Map(events.map((event) => [event, Date.parse(event.time)]));
      events.sort((a, b) => at.get(a)! - at.get(b)!);
      const fresh = `${fileOf(store)}.${randomUUID()}`;
      writeFileSync(fresh, writeEvents(events));
      still();
      renameSync(fresh, fileOf(store));
      // Somebody saved in the meantime, and that event may have gone into the old file.
      return (await refsNow(store)) === before ? events.length : null;
    });
    if (count !== null) return count;
  }
}

const refsNow = (store: Store): Promise<string> => gitText(store.dir, ['for-each-ref', '--format=%(objectname) %(refname)', 'refs/heads/', 'refs/remotes/']);
