import { randomUUID } from 'node:crypto';
import { lstatSync, readFileSync, renameSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { CheckpointError } from './errors.ts';
import type { Store } from './git/store.ts';
import { takeAway } from './record/disk.ts';

/** Not `*.lock`: `verify` calls an old one of those a fault that somebody has to delete, and this one stops nobody. */
const NAME = 'events.writing';
/** The beginning of a file that is put into its place in one move. `clearOld` takes away what a killed program left. */
export const NEW = 'servers.new.';
/** Whoever holds it gives it a new time each second. One that stays the same for so long was left by a program that was killed. */
const DEAD = 5000;
const EACH = 1000;
const LONGEST = 60_000;
/** After taking over a dead one. Two that do so at the same moment both see after it who was the last. */
const SETTLE = 100;

const codeOf = (error: unknown): string => (error as NodeJS.ErrnoException).code ?? '';

/**
 * One after the other, for work that looks what is there and then adds the rest. Like the lock of `reader.json`, only one
 * can make the file. In addition a dead one is taken over, because a `fetch` that is killed is a normal case. `still`
 * throws when somebody took this turn over, and belongs right before each write. `dead` is only for tests.
 */
export async function inTurn<T>(store: Store, work: (still: () => void) => Promise<T>, dead = DEAD): Promise<T> {
  const file = join(store.dir, NAME);
  const mine = randomUUID();
  await take(store, file, mine, dead);
  let touched = performance.now();
  const still = (): void => {
    if (textOf(file) !== mine) throw new CheckpointError('BUSY', 'This program stood still for so long that another one went on in its place. Call it again: nothing is lost.');
    if (performance.now() - touched < Math.min(EACH, dead / 4)) return;
    touched = performance.now();
    try {
      utimesSync(file, new Date(), new Date());
    } catch {
      throw notWritten();
    }
  };
  try {
    return await work(still);
  } finally {
    try {
      if (textOf(file) === mine) rmSync(file, { force: true });
    } catch {
      // The disk takes nothing any more, and why is said already. A file that stays is a dead one soon.
    }
  }
}

async function take(store: Store, file: string, mine: string, dead: number): Promise<void> {
  const begin = performance.now();
  let [seen, since] = ['', begin];
  while (performance.now() - begin < LONGEST) {
    if (make(file, mine)) return;
    const now = lookAt(file);
    if (now !== seen) [seen, since] = [now, performance.now()];
    // By how long it was seen here, and not by the time that stands on it: the clocks of two computers can differ.
    else if (now !== '' && performance.now() - since > dead) {
      takeOver(store, file, mine, seen);
      await wait(SETTLE);
      if (textOf(file) === mine) return;
    }
    await wait(5 + Math.random() * 20);
  }
  throw new CheckpointError('BUSY', 'Other programs wrote into this store all the time. Try it again.');
}

const notWritten = (): CheckpointError => new CheckpointError('STORE', 'The store cannot be written to. Look at the rights of its folder and at the room on the disk.');

/** False when somebody else has the turn. */
function make(file: string, mine: string): boolean {
  let made = false;
  try {
    writeFileSync(file, '', { mode: 0o600, flag: 'wx' });
    made = true;
    writeFileSync(file, mine);
    return true;
  } catch (error) {
    if (made) takeAway(file);
    // Windows says EPERM for a file that is just being deleted.
    else if (codeOf(error) === 'EEXIST' || (process.platform === 'win32' && codeOf(error) === 'EPERM')) return false;
    throw notWritten();
  }
}

/** In one move, so that there is no moment without the file in which a third one could make it. */
function takeOver(store: Store, file: string, mine: string, dead: string): void {
  const fresh = join(store.dir, `${NEW}${mine}`);
  try {
    writeFileSync(fresh, mine, { mode: 0o600, flag: 'wx' });
    if (lookAt(file) === dead) renameSync(fresh, file);
  } catch {
    throw notWritten();
  } finally {
    takeAway(fresh);
  }
}

/** A store can come from another computer, so this never opens a pipe or follows a link. */
function textOf(file: string): string {
  try {
    return lstatSync(file).isFile() ? readFileSync(file, 'utf8') : '';
  } catch {
    return '';
  }
}

/** Tells one lock from the next one, and a living one from a dead one. Empty when there is none. */
function lookAt(file: string): string {
  const about = lstatSync(file, { throwIfNoEntry: false });
  return about ? `${about.ino} ${about.mtimeMs} ${textOf(file)}` : '';
}
