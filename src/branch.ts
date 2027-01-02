import { CheckpointError } from './errors.ts';
import { appendEvents, clip, otherEvent } from './events.ts';
import { openFilter, refuseHit } from './filter/filter.ts';
import { loadCheckpoint } from './git/objects.ts';
import { branchTip, checkBranch, moveBranch, notMoved, resolveRef } from './git/refs.ts';
import type { Store } from './git/store.ts';
import { utc } from './times.ts';

/** Starts a branch at a checkpoint. */
export async function startBranch(store: Store, name: string, options: { from?: string; now?: Date } = {}): Promise<{ name: string; id: string }> {
  refuseHit(openFilter(store), name, 'the name of this branch');
  checkBranch(name);
  const id = await resolveRef(store, options.from ?? 'main');
  const { envelope } = await loadCheckpoint(store, id);
  const there = new CheckpointError('EXISTS', 'There is a branch with this name already.');
  if ((await branchTip(store, name)) !== null) throw there;
  const found = await moveBranch(store, name, id, null);
  if (found) throw found.why === 'moved on' ? there : notMoved(found);
  const { title, happened, recorded } = envelope;
  const counts = { new: 0, changed: 0, closed: 0, taken_back: 0 };
  const lines = [clip(`starts at: ${title}`)];
  try {
    appendEvents(store, [otherEvent(store, 'branch.started', { checkpoint: id, branch: name, title, happened, recorded, counts, lines }, utc(options.now))]);
  } catch {
    // No commit says that a branch was started, so nothing can build this event later.
    throw new CheckpointError('STORE', `The branch ${name} is started at ${id.slice(0, 10)}, and you can save on it. Only its event could not be written, and \`checkpoint events --rebuild\` does not add that one.`);
  }
  return { name, id };
}
