import { createHash, randomUUID } from 'node:crypto';
import { readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { hostname } from 'node:os';
import { join } from 'node:path';

/** Who makes a store in a folder. The file is there as long as the making goes on. */
export const CLAIM = 'init.lock';

interface Claim {
  id: string;
  /** The computer as a hash, because the number of a process says something only there. */
  host: string;
  pid: number;
  /** The folder was empty, so everything beside this file comes from the maker. */
  empty: boolean;
}

const host = (): string => createHash('sha256').update(hostname()).digest('hex').slice(0, 16);
const mine = (empty: boolean): Claim => ({ id: randomUUID(), host: host(), pid: process.pid, empty });
const write = (file: string, claim: Claim, flag = 'w'): void => writeFileSync(file, JSON.stringify(claim), { flag });

/** Only one can do this in a folder: for all others it throws `EEXIST`. */
export const claimFolder = (dir: string): void => write(join(dir, CLAIM), mine(false), 'wx');

export const sayEmpty = (dir: string): void => write(join(dir, CLAIM), mine(true));

export const giveBack = (dir: string): void => rmSync(join(dir, CLAIM), { force: true });

function read(dir: string): Claim | null {
  try {
    const { id, host: where, pid, empty } = JSON.parse(readFileSync(join(dir, CLAIM), 'utf8')) as Partial<Claim>;
    return typeof id === 'string' && /^[0-9a-f-]{36}$/.test(id) && typeof where === 'string' && Number.isInteger(pid) && pid! > 0 ? { id, host: where, pid: pid!, empty: empty === true } : null;
  } catch {
    // Not there any more, or its maker is just writing it.
    return null;
  }
}

/** Sure only for a process of this computer. In doubt the maker is still there. */
function isGone({ host: where, pid }: Claim): boolean {
  if (where !== host()) return false;
  try {
    process.kill(pid, 0);
    return false;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ESRCH';
  }
}

/** Takes the claim of a maker that is gone. Null when it is not ours now, otherwise whether what lies there came from that maker. */
export function takeOver(dir: string): { empty: boolean } | null {
  const old = read(dir);
  if (!old || !isGone(old)) return null;
  // Of several that see the same dead claim one makes this file, and looks again whether the claim is still the dead one.
  const turn = join(dir, `${CLAIM}.${old.id}`);
  try {
    writeFileSync(turn, '', { flag: 'wx' });
  } catch {
    return null;
  }
  if (read(dir)?.id !== old.id) {
    rmSync(turn, { force: true });
    return null;
  }
  write(turn, mine(old.empty));
  renameSync(turn, join(dir, CLAIM));
  return { empty: old.empty };
}
