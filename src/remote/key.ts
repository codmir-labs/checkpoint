import { closeSync, constants, fstatSync, openSync, readSync } from 'node:fs';
import { CheckpointError } from '../errors.ts';

const MOST = 4096;
const refuse = (what: string): never => {
  throw new CheckpointError('REMOTE', what);
};
/** For a shell: a path can have spaces and quotes in it. */
export const quoted = (path: string): string => (/^[\w@%+=:,./-]+$/.test(path) ? path : `'${path.replaceAll("'", "'\\''")}'`);

/** Whether others on the computer can read the file. Windows has no such bits: Node makes them up there, so they say nothing. */
export const isOpenToOthers = (mode: number, platform: NodeJS.Platform = process.platform): boolean => platform !== 'win32' && (mode & 0o077) !== 0;

/**
 * Reads the key from the person's own file, each time anew. `file` is only named when it is known to be a path: a person
 * can put the key itself where the path belongs. No message holds a piece of the file.
 */
export function readKey(file: string, known = true): string {
  const named = known ? `The key file ${quoted(file)}` : 'The key file';
  let handle: number;
  try {
    // Without waiting, because opening a pipe would never end.
    handle = openSync(file, constants.O_RDONLY | (constants.O_NONBLOCK ?? 0));
  } catch (error) {
    return refuse((error as NodeJS.ErrnoException).code === 'ENOENT' ? `${named} is not there. --key-file needs the path of a file that holds your key.` : `${named} cannot be read.`);
  }
  try {
    const about = fstatSync(handle);
    if (!about.isFile()) return refuse(`${named} is not a file.`);
    if (isOpenToOthers(about.mode)) return refuse(`Others on this computer can read your key file. This repairs it: chmod 600 ${quoted(file)}`);
    const bytes = Buffer.alloc(MOST + 1);
    const text = bytes.toString('latin1', 0, readSync(handle, bytes, 0, bytes.length, 0)).trim();
    // Also because Node repeats a key in its message when it cannot stand in a header.
    if (!/^[\x21-\x7e]{1,4096}$/.test(text)) return refuse(`${named} does not hold a key. It needs one line with the key and nothing else.`);
    return text;
  } finally {
    closeSync(handle);
  }
}
