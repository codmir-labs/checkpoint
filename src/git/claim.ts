import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { linkSync, readdirSync, readFileSync, readlinkSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { hostname } from 'node:os';
import { dirname, join } from 'node:path';

/** Who makes a store in a folder. The file is there as long as the making goes on. */
export const CLAIM = 'init.lock';

interface Maker {
  /** The computer as a hash, because the number of a process says something only there. */
  host: string;
  pid: number;
  /** When that process started, because a later one can get the same number. Not there when it cannot be known. */
  start?: string | undefined;
}
interface Claim extends Maker {
  id: string;
  /** The folder was empty, so everything beside this file comes from the maker. */
  empty: boolean;
  /** Only for a file that its maker did not finish: when it was written. */
  cut?: number;
}

/** Whoever takes over the claim with this id, or one that was cut, holds a file with this name for a moment. */
const TURN = /^init\.lock(?:\.(?:[0-9a-f-]{36}|cut))+$/;
/** A claim is written here first. The name says who does it, because the file itself can be cut. */
const OWN = /^init\.lock\.new\.([0-9a-f]{16})\.(\d+)\.(\d+-[0-9a-f]{16})?\.[0-9a-f-]{36}$/;
const BEGIN = '{"id":"';
const CUT_IS_OLD = 3000;

export const isOurs = (name: string): boolean => name === CLAIM || TURN.test(name) || OWN.test(name);

const short = (text: string): string => createHash('sha256').update(text).digest('hex').slice(0, 16);
const host = (): string => short(hostname());
const codeOf = (error: unknown): string | undefined => (error as NodeJS.ErrnoException).code;

/** The space in which the numbers of processes count (a container has its own), and the moment of the start as a hash. */
function startOf(pid: number): string | undefined {
  try {
    if (process.platform === 'linux') {
      const stat = readFileSync(`/proc/${pid}/stat`, 'utf8');
      // The second field is the name of the program in brackets, and it can hold brackets and spaces itself. Behind it the third field begins.
      const ticks = stat.slice(stat.lastIndexOf(')') + 2).split(' ')[22 - 3];
      const space = /\d+/.exec(readlinkSync('/proc/self/ns/pid'))![0];
      return ticks && `${space}-${short(`${readFileSync('/proc/sys/kernel/random/boot_id', 'utf8').trim()} ${ticks}`)}`;
    }
    if (process.platform === 'darwin') {
      const time = execFileSync('/bin/ps', ['-o', 'lstart=', '-p', `${pid}`], { encoding: 'utf8', env: { LC_ALL: 'C', TZ: 'UTC' }, stdio: ['ignore', 'pipe', 'ignore'] }).trim();
      return time && `0-${short(time)}`;
    }
  } catch {
    // Not there any more, or not for us to read.
  }
  return undefined;
}

const mine = (empty: boolean): Claim => ({ id: randomUUID(), host: host(), pid: process.pid, start: startOf(process.pid), empty });

/** Writes a claim into a file of its own, so that nobody ever sees half of it under a name that counts. */
function writeOwn(dir: string, claim: Claim): string {
  const own = join(dir, `${CLAIM}.new.${claim.host}.${claim.pid}.${claim.start ?? ''}.${claim.id}`);
  writeFileSync(own, JSON.stringify(claim), { flag: 'wx' });
  return own;
}

/** Puts a claim where none is. Of several only one can do it. */
function put(file: string, empty: boolean): boolean {
  const claim = mine(empty);
  const own = writeOwn(dirname(file), claim);
  try {
    linkSync(own, file);
  } catch (error) {
    try {
      // A file system without hard links.
      if (codeOf(error) !== 'EEXIST') writeFileSync(file, JSON.stringify(claim), { flag: 'wx' });
    } catch (second) {
      if (codeOf(second) !== 'EEXIST') throw second;
    }
  } finally {
    rmSync(own, { force: true });
  }
  return read(file)?.id === claim.id;
}

export const claimFolder = (dir: string): boolean => put(join(dir, CLAIM), false);

export const sayEmpty = (dir: string): void => renameSync(writeOwn(dir, mine(true)), join(dir, CLAIM));

export const saysEmpty = (dir: string): boolean => read(join(dir, CLAIM))?.empty === true;

export const giveBack = (dir: string): void => rmSync(join(dir, CLAIM), { force: true });

function read(file: string): Claim | null {
  try {
    const text = readFileSync(file, 'utf8').replace(/\0+$/, '');
    try {
      const { id, host: where, pid, start, empty } = JSON.parse(text) as Partial<Claim>;
      return typeof id === 'string' && /^[0-9a-f-]{36}$/.test(id) && typeof where === 'string' && Number.isInteger(pid) && pid! > 0
        ? { id, host: where, pid: pid!, start: typeof start === 'string' ? start : undefined, empty: empty === true }
        : null;
    } catch {
      // Its maker had not written anything else yet, so nothing beside it is known to be theirs. Other words are no claim of ours.
      return BEGIN.startsWith(text.slice(0, BEGIN.length)) ? { id: 'cut', host: '', pid: 0, empty: false, cut: statSync(file).mtimeMs } : null;
    }
  } catch {
    // Not there any more.
    return null;
  }
}

/** Sure only for a process of this computer. In doubt the maker is still there. */
function isGone({ host: where, pid, start, cut }: Maker & { cut?: number }): boolean {
  if (cut !== undefined) return Date.now() - cut > CUT_IS_OLD;
  if (where !== host()) return false;
  try {
    process.kill(pid, 0);
  } catch (error) {
    if (codeOf(error) === 'ESRCH') return true;
  }
  const now = startOf(pid);
  // Another space has other processes under the same numbers, so there a different start says nothing.
  return start !== undefined && now !== undefined && start.split('-')[0] === now.split('-')[0] && start !== now;
}

/** Takes the claim of a maker that is gone. Null when it is not ours now, otherwise whether what lies there came from that maker. */
export const takeOver = (dir: string): { empty: boolean } | null => takeFile(join(dir, CLAIM));

function takeFile(file: string, empty?: boolean): { empty: boolean } | null {
  const old = read(file);
  if (!old || !isGone(old)) return null;
  const from = { empty: empty ?? old.empty };
  // Of several that see the same dead claim one holds this file, and looks again whether the claim is still the dead one.
  // It is a claim like the first one: when its maker is gone too, it is taken over in the same way.
  const turn = `${file}.${old.id}`;
  if (!put(turn, from.empty) && !takeFile(turn, from.empty)) return null;
  const still = read(file);
  if (still?.id !== old.id || !isGone(still)) {
    rmSync(turn, { force: true });
    return null;
  }
  renameSync(turn, file);
  return from;
}

/** Clears what makers that are gone left beside the claim. Only for the one who holds it: then no turn can lead to anything any more. */
export function clearDead(dir: string): void {
  for (const name of readdirSync(dir)) {
    const [, where, pid, start] = OWN.exec(name) ?? [];
    const maker = where ? { host: where, pid: Number(pid), start } : TURN.test(name) ? read(join(dir, name)) : null;
    if (maker && isGone(maker)) rmSync(join(dir, name), { force: true });
  }
}
