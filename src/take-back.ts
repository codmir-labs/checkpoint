import { commitOnTip, type Written } from './commit.ts';
import { CheckpointError } from './errors.ts';
import { clip } from './events.ts';
import { NO_NAME, NO_REASON, NO_TITLE, openFilter } from './filter/filter.ts';
import { countWords, STATE_WORDS } from './form/check.ts';
import { FORMAT, type LeftOut } from './form/types.ts';
import { writeState } from './form/write.ts';
import { loadCheckpoint } from './git/objects.ts';
import type { Store } from './git/store.ts';
import { isClosed } from './items/compare.ts';
import { layOver } from './items/lay.ts';
import { utc } from './times.ts';

export interface TakeBackOptions {
  reason: string;
  branch?: string;
  agent?: { name: string; model?: string | null };
  now?: Date;
}

/** Says that an item was wrong. It stands once more, with the reason, and is gone from the next checkpoint. */
export async function takeBack(store: Store, item: string, options: TakeBackOptions): Promise<Written & { left_out: LeftOut }> {
  // Whoever calls it from plain JavaScript can forget what the types ask for.
  const { branch = 'main', reason: why } = (options as Partial<TakeBackOptions> | undefined) ?? {};
  const filter = openFilter(store);
  const given = (typeof why === 'string' ? why : '').replace(/\s+/gu, ' ').trim();
  if (given === '') throw new CheckpointError('FORM', 'Taking something back needs a reason.');
  const reason = filter.line(given, NO_REASON);
  const agent = { name: filter.line(options.agent?.name ?? 'checkpoint', NO_NAME), model: filter.line(options.agent?.model ?? '', null) || null };
  const title = filter.line(clip(`Take back ${item}`), NO_TITLE);
  const now = utc(options.now);

  const written = await commitOnTip(store, branch, async (tip, parentItems) => {
    const old = parentItems.find((entry) => entry.id === item);
    if (tip === null || !old) throw new CheckpointError('NOT_FOUND', 'The newest checkpoint of this branch has no item with this id.');
    if (old.status === 'taken_back') throw new CheckpointError('EXISTS', 'This item is taken back already.');
    const parent = await loadCheckpoint(store, tip);
    return {
      envelope: {
        format: FORMAT,
        title,
        lines: [],
        branch,
        parents: [tip],
        agent,
        session: null,
        happened: { from: now, to: now },
        recorded: now,
        time: {},
        use: {},
        source: null,
        left_out: { ...filter.leftOut },
      },
      state: writeState(filter.state(withNote(parent.state, `Taken back since this was written: ${old.text}`))),
      items: layOver(parentItems, [{ id: item, status: 'taken_back', reason, valid_to: isClosed(old) ? old.valid_to : now }], now, agent.name),
      // Not the clock of this computer, as in a merge.
      offset: parent.offset,
    };
  });
  return { ...written!, left_out: { ...filter.leftOut } };
}

/** The picture may still speak of the item, so a note goes below it as long as there is room. */
function withNote(state: string, note: string): string {
  const text = `${state.trim()}\n\n${note}`;
  return countWords(text) <= STATE_WORDS ? text : state;
}
