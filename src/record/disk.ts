import { constants } from 'node:buffer';
import { closeSync, fsyncSync, lstatSync, openSync, readFileSync, rmSync, type Stats } from 'node:fs';
import { CheckpointError } from '../errors.ts';

/** The bytes of a file in the store, or null when there is none. It can come from another computer: a pipe in its place would never end, and a link leads elsewhere. */
export function readPlain(file: string, name: string): Buffer | null {
  let about: Stats | undefined;
  try {
    about = lstatSync(file, { throwIfNoEntry: false });
  } catch {
    throw cannotRead(name);
  }
  if (about === undefined) return null;
  if (!about.isFile()) throw new CheckpointError('STORE', `"${name}" is no ordinary file.`);
  if (about.size > constants.MAX_STRING_LENGTH) throw new CheckpointError('STORE', `"${name}" is ${Math.ceil(about.size / 1024 ** 2)} MB long, and no more than 512 MB are read.`);
  try {
    return readFileSync(file);
  } catch {
    throw cannotRead(name);
  }
}

const cannotRead = (name: string): CheckpointError => new CheckpointError('STORE', `"${name}" in the store cannot be read. Look at its rights and at those of its folder.`);

/** Takes away what a write left that did not end well. On a disk that takes nothing any more this fails too, and the first reason is the one to hear. */
export function takeAway(file: string): void {
  try {
    rmSync(file, { force: true });
  } catch {
    // It stays.
  }
}

/** What is in the file is on the disk after this, also when the power goes. */
export function forceFile(file: string): void {
  const handle = openSync(file, 'r+');
  try {
    fsyncSync(handle);
  } finally {
    closeSync(handle);
  }
}

/** The same for the names in a folder. Windows cannot do it, nor can some disks in a network, and there the names follow by themselves. */
export function forceFolder(folder: string): void {
  if (process.platform === 'win32') return;
  const handle = openSync(folder, 'r');
  try {
    fsyncSync(handle);
  } catch (error) {
    if (!['EINVAL', 'EBADF', 'ENOTSUP'].includes((error as NodeJS.ErrnoException).code ?? '')) throw error;
  } finally {
    closeSync(handle);
  }
}
