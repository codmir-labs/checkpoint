import { chmodSync, closeSync, lstatSync, openSync, readdirSync, realpathSync, rmSync, statSync, type Dirent } from 'node:fs';
import { join } from 'node:path';
import { quoted } from '../remote/key.ts';
import type { Store } from './store.ts';

/** Not there on Windows: the rights are others there, and nobody looks. */
const myself = (): number | undefined => process.geteuid?.();

/** Whether the folder of a store belongs to another account of this computer. That one can read it whatever its rights say. */
export const isOfAnother = ({ dir }: Pick<Store, 'dir'>): boolean => myself() !== undefined && statSync(dir).uid !== myself();

/** Whether other accounts of this computer have a right to the folder of a store, or it is theirs. On Windows nobody looks. */
export const isOpenToOthers = (store: Pick<Store, 'dir'>): boolean => process.platform !== 'win32' && ((statSync(store.dir).mode & 0o077) !== 0 || isOfAnother(store));

/**
 * Whether another account put this file or folder into the store: it can go on reading there when the store around it is
 * closed. On a disk that knows no rights all belongs to one account, also what we make, so that of the store is no other one.
 */
export function isForeign(dir: string, file: string): boolean {
  const about = lstatSync(file, { throwIfNoEntry: false });
  return about !== undefined && myself() !== undefined && about.uid !== myself() && about.uid !== statSync(dir).uid;
}

/** What an `init` leaves when it is killed. `init` takes over no other folder. */
export const FOLDERS = ['', 'objects', 'objects/info', 'objects/pack', 'refs', 'refs/heads', 'refs/tags'];
/** A second name for one of these can lie outside the store, so the closed folder alone does not keep others from them. */
const FILES = ['rules.json', '.gitignore', 'events.jsonl', 'HEAD', 'config'];

/** Whether one of them is open to others: somebody can stand in such a folder or know another name of such a file, also when the folder around it is closed. */
export function hasOpenPiece(dir: string): boolean {
  if (process.platform === 'win32') return false;
  try {
    return [...FOLDERS, ...FILES].some((name) => {
      const about = lstatSync(join(dir, name), { throwIfNoEntry: false });
      return about !== undefined && !about.isSymbolicLink() && (about.mode & 0o077) !== 0;
    });
  } catch {
    // Its owner may have no right to look into it either, and closing it gives that back. When it is not ours, `init` says why.
    return true;
  }
}

/**
 * A checkpoint holds what people said. Git's files take the rights of the umask, so the folder around them lets nobody
 * else in. The folders that a killed `init` left in it are closed too, because somebody can stand in one of them. From the
 * outside to the inside: in a closed folder nobody puts a link in the place of the next one.
 */
export function closeToOthers(dir: string): void {
  try {
    for (const name of FOLDERS) if (name === '' || lstatSync(join(dir, name), { throwIfNoEntry: false })?.isDirectory()) chmodSync(join(dir, name), 0o700);
    for (const name of FILES) if (lstatSync(join(dir, name), { throwIfNoEntry: false })?.isFile()) chmodSync(join(dir, name), 0o600);
  } catch {
    // The folder is somebody else's, or the disk knows no rights. The store works there too, and `isOpenToOthers` says so.
  }
}

/** The first thing in the store that another account put there, at any depth, or null. What the administrator left, as by a `save`, is none: that one can read all of it anyway. */
export function foreignPiece({ dir }: Pick<Store, 'dir'>, place = ''): string | null {
  let entries: Dirent[] = [];
  try {
    entries = readdirSync(join(dir, place), { withFileTypes: true });
  } catch {
    // It went just now, or it cannot be read, and then `verify` says so in another place.
  }
  for (const entry of entries) {
    const name = place === '' ? entry.name : `${place}/${entry.name}`;
    const file = join(dir, name);
    try {
      if (isForeign(dir, file) && lstatSync(file, { throwIfNoEntry: false })?.uid !== 0) return name;
    } catch {
      // Nobody may look at what lies in this folder, so nothing is said of it here.
      return null;
    }
    const inside = entry.isDirectory() ? foreignPiece({ dir }, name) : null;
    if (inside !== null) return inside;
  }
  return null;
}

/** An empty file with this name in the store: its owner knows that it is open. `save` says nothing more of it, and `verify` one line. */
const ON_PURPOSE = 'open-on-purpose';
export function isOnPurpose({ dir }: Store): boolean {
  const file = join(dir, ON_PURPOSE);
  const about = lstatSync(file, { throwIfNoEntry: false });
  // Where others can write, one of them could put it there, or give its name to another file of the owner.
  return about?.isFile() === true && about.size === 0 && !isForeign(dir, file);
}

/** What is open, and the one command that changes it. A folder above the store can still keep others out, so this speaks of its rights only. */
export function writeOpen(store: Store): string {
  const dir = realpathSync(store.dir);
  const does = isOfAnother(store) ? 'belongs to another account of this computer, which can read all of it. Only a store in a folder of your own is closed to it.' : `is open to other accounts of this computer. This closes it: chmod -R go= ${quoted(dir)}`;
  return `The folder of this store ${does}\nIf that is on purpose, this keeps "save" from saying it: touch ${quoted(join(dir, ON_PURPOSE))}\n`;
}

/** One line, because the file that says so can be there without the owner knowing it. */
export const OPEN_ON_PURPOSE = `Other accounts of this computer can open this store. The file "${ON_PURPOSE}" in it says that this is on purpose.\n`;

export const whoseIs = (piece: string): string => `"${piece}" in the store belongs to another account of this computer, which can read along there.\n`;

/** What is of another account, and the command for a store without it. The real path: of a link `cp -R` makes a second link. */
export function writeForeign(store: Store, piece: string): string {
  const dir = realpathSync(store.dir);
  return `${whoseIs(piece).trimEnd()} A copy is all yours. This makes one beside the store: (umask 077; cp -R ${quoted(dir)} ${quoted(`${dir}-new`)}; chmod -R go= ${quoted(`${dir}-new`)})\n`;
}

const SAID = 'open.said.';

/** Whether it is time to say so again: once for each store and day. Of several programs at the same moment one makes the file of the day. */
export function isTimeToSay({ dir }: Store, day = new Date().toISOString().slice(0, 10)): boolean {
  const mark = join(dir, `${SAID}${day}`);
  // One that another account made keeps nobody quiet.
  const isTheirs = isForeign(dir, mark);
  try {
    if (isTheirs) rmSync(mark, { force: true });
    closeSync(openSync(mark, 'wx', 0o600));
    for (const name of readdirSync(dir)) if (name.startsWith(SAID) && name !== `${SAID}${day}`) rmSync(join(dir, name), { force: true });
    return true;
  } catch {
    // It was said today, or nothing can be written here. The checkpoint is saved by now, so this is no fault.
    return isTheirs;
  }
}
