import { readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tryGit } from './run.ts';
import type { Store } from './store.ts';

/** More loose objects than this are packed. A checkpoint has five. */
export const LOOSE = 300;
/** Whoever packs puts this file there, so that not all who save at the same moment do the same work. */
const BUSY = 'packing';
const STALE = 10 * 60 * 1000;

const countLoose = (store: Store): number =>
  readdirSync(join(store.dir, 'objects')).filter((name) => /^[0-9a-f]{2}$/.test(name)).reduce((sum, name) => sum + readdirSync(join(store.dir, 'objects', name)).length, 0);

/**
 * Packs the store when many loose objects lie in it. It takes in every object, also those of a save that is just running
 * and that no branch reaches yet, and deletes only what the new pack has. It never throws: what was saved is saved.
 */
export async function packWhenMany(store: Store): Promise<void> {
  const busy = join(store.dir, BUSY);
  try {
    if (countLoose(store) <= LOOSE) return;
    // Only to save work. Two at the same time would do no harm, so a file that somebody left behind is simply old some day.
    const about = statSync(busy, { throwIfNoEntry: false });
    if (about && Date.now() - about.mtimeMs > STALE) rmSync(busy, { force: true });
    writeFileSync(busy, '', { flag: 'wx' });
  } catch {
    return;
  }
  try {
    // The loose objects go when the pack is there, so its index has to be on the disk as well.
    await tryGit(store.dir, ['-c', 'core.fsync=committed,reference,pack-metadata', 'repack', '--geometric=2', '-d', '-n', '-q']);
  } catch {
    // git could not be started. The next save tries again.
  } finally {
    rmSync(busy, { force: true });
  }
}
