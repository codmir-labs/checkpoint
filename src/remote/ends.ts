import { randomUUID } from 'node:crypto';
import { closeSync, fsyncSync, lstatSync, mkdirSync, openSync, readdirSync, renameSync, rmSync, statSync, writeSync } from 'node:fs';
import { join } from 'node:path';
import { CheckpointError } from '../errors.ts';
import { branchFault } from '../form/check.ts';
import { gitText, tryGit } from '../git/run.ts';
import type { Store } from '../git/store.ts';
import { takeAway } from '../record/disk.ts';
import { NEW } from '../turn.ts';

/** Whose checkpoints: those that only the owner reads, or those of everybody in the project. */
export type Whose = 'own' | 'shared';

/** The end of a line at a server, as the store last saw it. */
export interface End {
  remote: string;
  whose: Whose;
  line: string;
}

/** The name that a person writes: `home:main`, or `home:shared:main`. No branch can have a ":" in it. */
export const nameOfEnd = ({ remote, whose, line }: End): string => `${remote}:${whose === 'shared' ? 'shared:' : ''}${line}`;

export function readEndName(name: string): End | null {
  const [, remote, shared, line] = /^([a-z0-9-]{1,40}):(shared:)?([^:]+)$/.exec(name) ?? [];
  return remote === undefined || branchFault(line) !== null ? null : { remote, whose: shared ? 'shared' : 'own', line: line! };
}

// git keeps the checkpoints that these lead to. The name of a line becomes the name of a file, and two lines must never
// get the same one. A "+" stands for the "/", because a server can have the lines "a" and "a/b" from two computers, and git
// cannot have a file and a folder of one name. A "=" and the small letter stand for a capital, because many disks do not
// tell "Main" from "main". No branch has a "+" or a "=" in it.
export const fileOfLine = (line: string): string => line.replace(/[A-Z]/g, (letter) => `=${letter.toLowerCase()}`).replaceAll('/', '+');
export const lineOfFile = (file: string): string => file.replaceAll('+', '/').replace(/=([a-z])/g, (_, letter: string) => letter.toUpperCase());

const folderOf = (store: Store, remote: string): string => join(store.dir, 'refs/remotes', remote);
const refOf = ({ remote, whose, line }: End): string => `refs/remotes/${remote}/${whose}/${fileOfLine(line)}`;

export async function endOf(store: Store, end: End): Promise<string | null> {
  const { code, out } = await tryGit(store.dir, ['rev-parse', '--verify', '--quiet', refOf(end)]);
  return code === 0 ? out.toString('utf8').trim() : null;
}

/** All ends that the store remembers of one place, by their line. */
export async function endsNow(store: Store, remote: string, whose: Whose): Promise<Map<string, string>> {
  const { out } = await tryGit(store.dir, ['for-each-ref', '--format=%(objectname) %(refname:lstrip=4)', `refs/remotes/${remote}/${whose}/`]);
  return new Map(out.toString('utf8').split('\n').filter(Boolean).map((line) => [lineOfFile(line.slice(line.indexOf(' ') + 1)), line.slice(0, line.indexOf(' '))]));
}

/** These say something about the whole disk and nothing about one name. Windows has no better word for a name like `aux` than the last two. */
const OF_THE_DISK = ['ENOSPC', 'EDQUOT', 'EROFS', 'EIO', ...(process.platform === 'win32' ? [] : ['EACCES', 'EPERM'])];
export const NO_SUCH_NAME = 'The disk of this computer does not take a file with its name, or something else stands in its place.';

/**
 * Writes down where a line ends at the server. Only `remember` calls it, which knows whether it may. It takes no lock of
 * git's: a killed git would leave one behind that stops every later `fetch`. False when only this one name cannot be written.
 */
export function writeEnd(store: Store, end: End, id: string): boolean {
  const ref = refOf(end);
  const fresh = join(store.dir, `${NEW}${randomUUID()}`);
  let written = false;
  try {
    makeFolder(store, ref.split('/').slice(0, -1));
    const handle = openSync(fresh, 'wx');
    try {
      writeSync(handle, `${id}\n`);
      fsyncSync(handle);
    } finally {
      closeSync(handle);
    }
    written = true;
    renameSync(fresh, join(store.dir, ref));
    return true;
  } catch (error) {
    takeAway(fresh);
    if (written && !OF_THE_DISK.includes((error as NodeJS.ErrnoException).code ?? '')) return false;
    throw new CheckpointError('STORE', 'What the server has could not be written into the store.');
  }
}

const HOUR = 60 * 60 * 1000;

/** A program that was killed between the two steps leaves its file behind. */
export function clearOld(store: Store): void {
  for (const name of readdirSync(store.dir).filter((one) => one.startsWith(NEW))) {
    const about = statSync(join(store.dir, name), { throwIfNoEntry: false });
    if (about && Date.now() - about.mtimeMs > HOUR) takeAway(join(store.dir, name));
  }
}

/** One step after the other, because a store from another computer could have a link on the way. */
function makeFolder(store: Store, steps: string[]): void {
  for (let count = 1; count <= steps.length; count++) {
    const place = join(store.dir, ...steps.slice(0, count));
    mkdirSync(place, { recursive: true });
    if (lstatSync(place).isSymbolicLink()) throw new Error('A link stands in the way.');
  }
}

/** Forgets all of them. What `git pack-refs` put into its one file has none of its own, so git takes it out there. */
export async function forgetEnds(store: Store, remote: string): Promise<void> {
  const left = (): CheckpointError => new CheckpointError('STORE', 'What the store remembers of the server could not be taken out, so the server is still there.');
  const clear = (): void => {
    try {
      rmSync(folderOf(store, remote), { recursive: true, force: true, maxRetries: 3 });
    } catch {
      throw left();
    }
  };
  clear();
  const packed = await gitText(store.dir, ['for-each-ref', '--format=%(refname)', `refs/remotes/${remote}/`]);
  if (packed === '') return;
  const { code, err } = await tryGit(store.dir, ['update-ref', '--no-deref', '--stdin'], packed.split('\n').map((ref) => `delete ${ref}\n`).join(''));
  const lock = /Unable to create '.*?([^/\\]+\.lock)': File exists/.exec(err)?.[1];
  if (lock !== undefined) throw new CheckpointError('BUSY', `The server was not taken away: the lock file "${lock}" stands in the store. If no program is using the store, delete it and try again.`);
  if (code !== 0) throw left();
  clear();
}
