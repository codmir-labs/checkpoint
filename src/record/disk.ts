import { constants } from 'node:buffer';
import { closeSync, fsyncSync, lstatSync, openSync, readFileSync } from 'node:fs';
import { CheckpointError } from '../errors.ts';

/** The bytes of a file, or null when there is none. A store can come from another computer: a pipe in its place would never end, and a link leads elsewhere. */
export function readPlain(file: string, name: string): Buffer | null {
  const about = lstatSync(file, { throwIfNoEntry: false });
  if (about === undefined) return null;
  if (!about.isFile()) throw new CheckpointError('STORE', `"${name}" is no ordinary file.`);
  if (about.size > constants.MAX_STRING_LENGTH) throw new CheckpointError('STORE', `"${name}" is ${Math.ceil(about.size / 1024 ** 2)} MB long, and no more than 512 MB are read.`);
  return readFileSync(file);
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
