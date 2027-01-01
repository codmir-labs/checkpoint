import { CheckpointError } from './errors.ts';
import { Dates } from './dates.ts';
import { addMissing, clip, makeEvent, NO_LINE, readEvents, type CheckpointEvent } from './events.ts';
import { NO_TITLE, openFilter, type Filter } from './filter/filter.ts';
import { branches } from './git/refs.ts';
import type { Store } from './git/store.ts';
import { utc } from './times.ts';
import { inTurn } from './turn.ts';

/** One for each item and date, whichever checkpoint or branch has them. */
const idOf = (item: string, due: string): string => `due:${item}:${due}`;

/**
 * The events of all dates that are over. They follow from the history alone, so it is the same whether somebody looked
 * at that moment or a week later: a date has passed when an open item still had it in a checkpoint that spoke for its
 * branch then. One that was over already when it was saved passes with that checkpoint. `known` are the ids that are not
 * asked for.
 */
export async function passedEvents(store: Store, dates: Dates, now = Date.now(), known: () => string[] = () => []): Promise<CheckpointEvent[]> {
  // Not the lines of a server: what somebody else promised there is theirs until you take it in.
  const own = await branches(store);
  await dates.readTo([...new Set(own.map(({ id }) => id))]);
  const here = new Map(own.map(({ name, id }) => [name, id]));
  const found = new Map<string, { time: number; make: () => CheckpointEvent }>();
  let opened: Filter | undefined;
  for (const step of dates.steps.values()) {
    const { id: checkpoint, envelope, recorded, dated } = step;
    const until = Dates.untilOf(step, here);
    for (const { item, end } of dated.values()) {
      const time = Math.max(end, recorded);
      const id = idOf(item.id, item.due);
      if (end > now || until <= time || (found.get(id)?.time ?? Infinity) <= time) continue;
      // Only when there is something to tell: a broken rules.json stops nobody who just reads.
      const make = (): CheckpointEvent => {
        const filter = (opened ??= openFilter(store));
        return makeEvent(store, 'due.passed', id, utc(time), {
          checkpoint,
          branch: envelope.branch,
          title: filter.line(envelope.title, NO_TITLE),
          happened: envelope.happened,
          recorded: envelope.recorded,
          counts: { new: 0, changed: 0, closed: 0, taken_back: 0 },
          lines: [clip(filter.line(`due passed: ${item.text}`, NO_LINE))],
          item: item.id,
          due: item.due,
        });
      };
      found.set(id, { time, make });
    }
  }
  if (found.size > 0) for (const id of known()) found.delete(id);
  return [...found.values()].sort((a, b) => a.time - b.time).map(({ make }) => make());
}

/** Writes those that are not in the file yet. Two programs that look at the same moment take turns, so each one stands there once. */
export async function tellPassed(store: Store, dates: Dates, now?: number): Promise<void> {
  const missing = await passedEvents(store, dates, now, () => readEvents(store).map(({ id }) => id));
  if (missing.length === 0) return;
  await inTurn(store, async () => {
    try {
      addMissing(store, missing);
    } catch {
      throw new CheckpointError('STORE', 'The events cannot be written. Look at the rights of the file and at the room on the disk.');
    }
  });
}

/**
 * The same for whoever wants the other events in any case. Somebody may only read the store, others may hold the turn, or
 * the rules are broken: then this gives the reason, and a later look does it.
 */
export async function tryToTell(store: Store, dates: Dates): Promise<CheckpointError | null> {
  try {
    await tellPassed(store, dates);
    return null;
  } catch (error) {
    if (error instanceof CheckpointError) return error;
    throw error;
  }
}
