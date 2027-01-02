import { setTimeout as wait } from 'node:timers/promises';
import { CheckpointError, nothingSaved } from './errors.ts';
import { appendEvents, commitEvents } from './events.ts';
import { checkContent, formatOf } from './form/check.ts';
import type { Content, Counts, Envelope, Item } from './form/types.ts';
import { loadItems, writeCommit } from './git/objects.ts';
import { packWhenMany } from './git/pack.ts';
import { branchTip, isReached, moveBranch, notMoved, type NotMoved } from './git/refs.ts';
import type { Store } from './git/store.ts';
import { compareItems, countChanges } from './items/compare.ts';
import type { Offset } from './times.ts';

export interface Written {
  id: string;
  branch: string;
  title: string;
  counts: Counts;
}

/** What a checkpoint is made of, and the clock that its commit names. Without one it is that of this computer. */
export type Built = Omit<Content, 'envelope'> & { envelope: Omit<Envelope, 'format'>; offset?: Offset | undefined };

/** Something that lies beside a checkpoint and has to be there when the branch stands on it. */
export interface Beside {
  before(id: string): void;
  missed(id: string): void;
  /** Throws when it could not be put there. */
  moved(id: string): void;
}

const TRIES = 6;

/**
 * Builds a checkpoint on the tip of a branch and moves the branch. When somebody else was faster, it is built again
 * on their checkpoint, so nobody's work is lost. `build` gives null when there is nothing to write.
 * `beside` is called with the id before the branch moves, and again when it did or did not.
 */
export async function commitOnTip(
  store: Store,
  branch: string,
  build: (tip: string | null, parentItems: Item[]) => Promise<Built | null>,
  beside?: Beside,
): Promise<Written | null> {
  let seen: string | null = null;
  let fault: NotMoved = { why: 'moved on' };
  for (let tries = 0; tries < TRIES; tries++) {
    const tip = await branchTip(store, branch);
    if (tip === null && branch !== 'main') throw new CheckpointError('NOT_FOUND', 'There is no such branch. `checkpoint branch <name>` starts one.');
    // Somebody else moved on, so the tries begin again: only a branch that stands still and cannot be moved is a fault.
    if (tip !== seen) tries = 0;
    seen = tip;
    const parentItems = await loadItems(store, tip);
    const built = await build(tip, parentItems);
    if (built === null) return null;
    const content: Content = { ...built, envelope: { ...built.envelope, format: formatOf(built.envelope, built.items) } };
    checkContent(content);
    const comparison = compareItems(parentItems, content.items);
    const counts = countChanges(comparison);
    const id = await writeCommit(store, content, counts, built.offset);
    beside?.before(id);
    const found = await moveBranch(store, branch, id, tip).catch((error: unknown) => {
      beside?.missed(id);
      throw error;
    });
    if (found === null) {
      // The branch stands on it, so each of the two is tried whatever becomes of the other one, and what is lacking is said.
      const lacking: string[] = [];
      try {
        beside?.moved(id);
      } catch {
        lacking.push('its record could not be kept.');
      }
      try {
        appendEvents(store, commitEvents(store, id, content.envelope, comparison));
      } catch {
        lacking.push('its event could not be written. `checkpoint events --rebuild` adds it.');
      }
      if (lacking.length > 0) throw new CheckpointError('STORE', `The checkpoint ${id} is saved, but ${lacking.join(' Also ')}`);
      await packWhenMany(store);
      return { id, branch, title: content.envelope.title, counts };
    }
    if (beside && !(await isReached(store, id))) beside.missed(id);
    fault = found;
    // Waiting does not change what git cannot do here at all, for example without the right to write.
    if (fault.why === 'fault') break;
    await wait(Math.random() * 40);
  }
  throw fault.why === 'fault' ? nothingSaved(notMoved(fault)) : notMoved(fault);
}
