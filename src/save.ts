import { commitOnTip, type Built, type Written } from './commit.ts';
import { CheckpointError } from './errors.ts';
import { openFilter, refuseHit } from './filter/filter.ts';
import { checkDraft } from './form/check.ts';
import type { Draft, DraftItem, Item, LeftOut } from './form/types.ts';
import { writeState } from './form/write.ts';
import { checkBranch } from './git/refs.ts';
import type { Store } from './git/store.ts';
import { countForgotten, layAndTell, type Laid } from './items/lay.ts';
import { endedBefore } from './items/ended.ts';
import { stageRecord } from './record/files.ts';
import { cleanRows, readRecord, type Row } from './record/rows.ts';
import { offsetHere, offsetIn, toUtc, utc, type Offset } from './times.ts';

export interface SaveOptions {
  /** The items are only what is new and changed, not the whole list. */
  changes?: boolean;
  /** Goes before the branch in the draft. */
  branch?: string;
  /** What happened, as text with one row per line or as rows. It stays on this computer, beside the git data. */
  record?: string | Row[];
  /**
   * False saves the record without its seal. Then the form stays 0.1, and the same draft has the same id wherever it is
   * saved, but nobody notices a changed row.
   */
  seal?: boolean;
}
export interface Saved extends Written {
  left_out: LeftOut;
  /** Only when `rules.json` took out more than is left. In a store of somebody else it is theirs. */
  mostly_left_out?: true;
  /** Items that still hold and that a whole list did not name. They were kept. */
  kept: number;
  /** Items that were taken back earlier and that the draft gave again in the same words. They stay taken back. */
  still_taken_back: string[];
  /** Items that were replaced earlier and that a list gave again in the same words. They stay replaced. `by` is the one in their place. */
  still_superseded: Laid['still_superseded'];
  /** Items that the draft gives with a quote and without `sure`, and that now stand as concluded by the agent. Nothing is refused for it. */
  quoted_as_inferred: string[];
  /** Only when a record was given. */
  record?: { rows: number; left_out: LeftOut };
}

/** Filters a draft, checks its form, writes it and moves the branch. */
export async function save(store: Store, input: Draft | string, options: SaveOptions = {}): Promise<Saved> {
  const filter = openFilter(store);
  if (options.branch !== undefined) refuseHit(filter, options.branch, 'the name of this branch');
  // The filter comes before the check, so that no message about the form can hold what the filter would take out.
  const raw: unknown = typeof input === 'string' ? parseDraft(input) : input;
  // Asked before the filter, because the filter may leave an empty state behind, and that is allowed.
  if (isPart(raw) && typeof raw['state'] === 'string' && raw['state'].trim() === '') throw new CheckpointError('FORM', 'draft.state is empty.');
  const clean = filter.draft(raw);
  const draft: unknown = tidy(clean);
  checkDraft(draft);
  const { envelope: given, items } = draft;
  const mostly = filter.leftOut.rules > items.length + draft.state.split(/\n\s*\n/u).filter((part) => part.trim() !== '').length;
  const branch = options.branch ?? given.branch ?? 'main';
  checkBranch(branch);
  const recorded = given.recorded ?? utc();
  const happened = given.happened ?? { from: recorded, to: recorded };
  const offset = clockOf(clean as Draft);
  let kept: number | null = null;
  let laid: Laid | undefined;
  const record = options.record === undefined ? null : cleanRows(filter, readRecord(options.record));
  const staged = record && stageRecord(store, record.rows, options.seal ?? true);

  const build = async (tip: string | null, parentItems: Item[]): Promise<Built> => {
    kept ??= options.changes ? 0 : countForgotten(parentItems, items);
    const present = new Set(parentItems.map(({ id }) => id));
    const ended = await endedBefore(store, tip, items.map(({ id }) => id).filter((id) => !present.has(id)));
    laid = layAndTell(parentItems, items, happened.to, given.agent.name, { ended, whole: !options.changes, offset: offset ?? offsetHere(recorded) });
    return {
      envelope: {
        title: given.title,
        lines: given.lines ?? [],
        branch,
        parents: tip === null ? [] : [tip],
        agent: { name: given.agent.name, model: given.agent.model ?? null },
        session: given.session ?? null,
        happened,
        recorded,
        time: given.time ?? {},
        use: given.use ?? {},
        source: given.source ?? null,
        left_out: { ...filter.leftOut },
        ...(staged?.sealed && { record: staged.sealed }),
      },
      state: writeState(draft.state),
      items: laid.items,
      offset,
    };
  };
  try {
    const written = await commitOnTip(store, branch, build, staged ?? undefined);
    return { ...written!, left_out: { ...filter.leftOut }, ...(mostly && { mostly_left_out: true as const }), kept: kept ?? 0, still_taken_back: laid!.still_taken_back, still_superseded: laid!.still_superseded, quoted_as_inferred: quotedAsInferred(items, laid!.items), ...(record && { record: { rows: record.rows.length, left_out: record.left_out } }) };
  } finally {
    staged?.drop();
  }
}

/** A draft that says itself whose words they are is asked nothing, and what did not count is not in the list. */
function quotedAsInferred(drafted: DraftItem[], now: Item[]): string[] {
  const inferred = new Set(now.filter(({ sure }) => sure === 'inferred').map(({ id }) => id));
  return drafted.filter(({ id, quote, sure }) => quote != null && sure === undefined && inferred.has(id)).map(({ id }) => id);
}

export function parseDraft(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    // The message of JSON.parse quotes the draft, so it is not passed on.
    throw new CheckpointError('FORM', 'The draft is not valid JSON.');
  }
}

type Part = Record<string, unknown>;
const isPart = (value: unknown): value is Part => typeof value === 'object' && value !== null && !Array.isArray(value);

function mapFields(value: unknown, change: Record<string, (value: unknown) => unknown>): unknown {
  if (!isPart(value)) return value;
  return Object.fromEntries(Object.entries(value).map(([key, part]) => [key, Object.hasOwn(change, key) ? change[key]!(part) : part]));
}

const oneLine = (value: unknown): unknown => (typeof value === 'string' ? value.replace(/\s+/gu, ' ').trim() : value);

/** The clock that a draft was written by. Without a time in its envelope there is none, and the commit gets that of this computer. */
function clockOf({ envelope: { happened, recorded } }: Draft): Offset | undefined {
  const time = happened?.to ?? recorded;
  return time === undefined ? undefined : offsetIn(time);
}

/** Times to UTC, texts to one line. All else is left for the check of the form. */
function tidy(draft: unknown): unknown {
  const lines = (value: unknown): unknown => (Array.isArray(value) ? value.map(oneLine) : value);
  const envelope = { recorded: toUtc, title: oneLine, lines, happened: (span: unknown) => mapFields(span, { from: toUtc, to: toUtc }) };
  const item = { valid_from: toUtc, valid_to: toUtc, due: toUtc, text: oneLine, quote: oneLine, reason: oneLine };
  return mapFields(draft, {
    envelope: (value) => mapFields(value, envelope),
    items: (value) => (Array.isArray(value) ? value.map((entry) => mapFields(entry, item)) : value),
  });
}
