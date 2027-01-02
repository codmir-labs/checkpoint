import { readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { takeAway } from '../record/disk.ts';
import { tryGit } from './run.ts';
import type { Store } from './store.ts';

/** More loose objects than this are packed. A checkpoint has five. */
export const LOOSE = 300;
/** Whoever packs puts this file there, so that not all who save at the same moment do the same work. */
const BUSY = 'packing';
const STALE = 10 * 60 * 1000;

const countLoose = (store: Store): number =>
  readdirSync(join(store.dir, 'objects')).filter((name) => /^[0-9a-f]{2}$/.test(name)).reduce((sum, name) => sum + readdirSync(join(store.dir, 'objects', name)).length, 0);

/** A packing that was killed leaves its half pack behind, and git takes that away only in a clean-up that we never start. */
function clearHalfPacks(store: Store): void {
  const packs = join(store.dir, 'objects/pack');
  for (const name of readdirSync(packs).filter((one) => /^(?:tmp_|\.tmp-)/.test(one))) {
    const about = statSync(join(packs, name), { throwIfNoEntry: false });
    if (about && Date.now() - about.mtimeMs > STALE) rmSync(join(packs, name), { force: true });
  }
}

/** Whether git says that there is no room. */
export const isFull = (error: unknown): boolean => /: (?:No space left on device|Disk quota exceeded)$/.test((error as Error).message);

/**
 * On a full disk git leaves what it had written of a file, and that took the last room. Nobody else needs these files:
 * who is writing one now has no room either, and a `save` begins again.
 */
export function clearHalfFiles(store: Store): void {
  const objects = join(store.dir, 'objects');
  try {
    // Only real folders: in a store from somebody else one of them can be a link that leads out of it.
    for (const { name: folder } of readdirSync(objects, { withFileTypes: true }).filter((one) => one.isDirectory() && /^(?:[0-9a-f]{2}|pack)$/.test(one.name))) {
      for (const name of readdirSync(join(objects, folder)).filter((one) => /^(?:tmp_|\.tmp-)/.test(one))) takeAway(join(objects, folder, name));
    }
  } catch {
    // A folder went just now, or it cannot be read. What git said is the reason to hear.
  }
}

/**
 * Packs the store when many loose objects lie in it. It takes in every object, also those of a save that is just running
 * and that no branch reaches yet, and deletes only what the new pack has. It never throws: what was saved is saved.
 */
export async function packWhenMany(store: Store): Promise<void> {
  if (isMany(store)) await packNow(store);
}

function isMany(store: Store): boolean {
  try {
    return countLoose(store) > LOOSE;
  } catch {
    return false;
  }
}

/** The same at once. A `fetch` stores its checkpoints whole, and git can say in a pack how little one differs from the next. */
export async function packNow(store: Store): Promise<void> {
  const busy = join(store.dir, BUSY);
  try {
    // Only to save work. Two at the same time would do no harm, so a file that somebody left behind is simply old some day.
    const about = statSync(busy, { throwIfNoEntry: false });
    if (about && Date.now() - about.mtimeMs > STALE) rmSync(busy, { force: true });
    writeFileSync(busy, '', { flag: 'wx' });
  } catch {
    return;
  }
  try {
    clearHalfPacks(store);
    // The loose objects go when the pack is there, so its index has to be on the disk as well.
    await tryGit(store.dir, ['-c', 'core.fsync=committed,reference,pack-metadata', 'repack', '--geometric=2', '-d', '-n', '-q']);
  } catch {
    // git could not be started, or a half pack cannot be deleted. The next save tries again.
  } finally {
    try {
      rmSync(busy, { force: true });
    } catch {
      // The disk takes nothing any more. The file is simply old some day.
    }
  }
}
