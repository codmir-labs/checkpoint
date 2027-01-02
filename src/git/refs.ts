import { basename, isAbsolute, relative, resolve } from 'node:path';
import { CheckpointError } from '../errors.ts';
import { branchFault } from '../form/check.ts';
import { endOf, nameOfEnd, readEndName } from '../remote/ends.ts';
import { gitText, tryGit } from './run.ts';
import type { Store } from './store.ts';

const NOTHING = '0'.repeat(40);

export function checkBranch(name: string): void {
  const found = branchFault(name);
  if (found) throw new CheckpointError('FORM', found);
}

export async function branchTip(store: Store, branch: string): Promise<string | null> {
  checkBranch(branch);
  const { code, out } = await tryGit(store.dir, ['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`]);
  return code === 0 ? out.toString('utf8').trim() : null;
}

export async function branches(store: Store): Promise<{ name: string; id: string }[]> {
  const text = await gitText(store.dir, ['for-each-ref', '--format=%(objectname) %(refname:lstrip=2)', 'refs/heads/']);
  return text.split('\n').filter(Boolean).map((line) => ({ id: line.slice(0, line.indexOf(' ')), name: line.slice(line.indexOf(' ') + 1) }));
}

/** Finds the commit for a branch, an id, the beginning of an id, `home:main` for a line of a server, or one of these with `~2` or `^2` behind it. */
export async function resolveRef(store: Store, ref: string): Promise<string> {
  const parts = /^([A-Za-z0-9][A-Za-z0-9._/:-]*?)((?:[~^]\d{0,6})*)$/.exec(ref);
  const missing = new CheckpointError('NOT_FOUND', parts ? `There is no checkpoint "${ref}".` : 'This is not the name of a branch or a checkpoint.');
  if (!parts) throw missing;
  const [, name, steps] = parts as unknown as [string, string, string];
  const end = readEndName(name);
  let start = end ? await endOf(store, end) : branchFault(name) === null ? await branchTip(store, name) : null;
  if (end && start === null) throw new CheckpointError('NOT_FOUND', `Nothing is known here of ${nameOfEnd(end)}. \`checkpoint fetch ${end.remote}${end.whose === 'shared' ? ' --shared' : ''}\` brings what the server has.`);
  if (start === null && /^[0-9a-f]{4,64}$/.test(name)) start = name;
  if (start === null) throw missing;
  const { code, out } = await tryGit(store.dir, ['rev-parse', '--verify', '--quiet', '--end-of-options', `${start}${steps}^{commit}`]);
  if (code !== 0) throw missing;
  return out.toString('utf8').trim();
}

/** Why a branch did not move: somebody else was faster, a lock file stands in the way, or what git says. */
export type NotMoved = { why: 'moved on' } | { why: 'lock'; file: string } | { why: 'fault'; says: string };

/** Moves a branch only when it still stands where the caller saw it. Gives null when it moved. */
export async function moveBranch(store: Store, branch: string, to: string, from: string | null): Promise<NotMoved | null> {
  checkBranch(branch);
  const { code, err } = await tryGit(store.dir, ['update-ref', `refs/heads/${branch}`, to, from ?? NOTHING]);
  if (code === 0) return null;
  if (/exists; cannot create|there is a non-empty directory/.test(err)) {
    throw new CheckpointError('EXISTS', 'The name of the branch is in the way of another one: "a" and "a/b" cannot both be branches.');
  }
  const lock = /Unable to create '(.+\.lock)': File exists/.exec(err)?.[1];
  if (lock !== undefined) return { why: 'lock', file: inStore(store, lock) };
  if (/ but expected |reference already exists|unable to resolve reference/.test(err)) return { why: 'moved on' };
  return { why: 'fault', says: err.split('\n')[0]!.split(': ').slice(-1)[0] || `code ${code}` };
}

/**
 * For each of these whether `end` is built on `old`, also when they are the same. All of them have to be in the store.
 *
 * git goes through the history once, whatever their number, because it takes some milliseconds to start and a server can
 * have thousands of lines. Each bit of a number is for one of them, and goes on from the parents to their children.
 */
export async function goOn(store: Store, pairs: { end: string; old: string }[], breathe: () => Promise<void> = async () => {}): Promise<boolean[]> {
  if (pairs.length < 2) return Promise.all(pairs.map(({ end, old }) => comesAfter(store, end, old)));
  const text = await gitText(store.dir, ['rev-list', '--topo-order', '--reverse', '--parents', '--stdin'], `${[...new Set(pairs.map(({ end }) => end))].join('\n')}\n`);
  const places = new Map<string, number>();
  const parents = text.split('\n').map((row, place) => {
    const [id, ...before] = row.split(' ');
    places.set(id!, place);
    return before.map((one) => places.get(one)!);
  });
  const found: boolean[] = [];
  for (let from = 0; from < pairs.length; from += 32) {
    await breathe();
    const some = pairs.slice(from, from + 32);
    const bits = new Int32Array(parents.length);
    // What no end leads to has no place here, and then nothing is built on it.
    some.forEach(({ old }, bit) => places.has(old) && (bits[places.get(old)!]! |= 1 << bit));
    for (const [place, before] of parents.entries()) for (const one of before) bits[place]! |= bits[one]!;
    some.forEach(({ end }, bit) => found.push((bits[places.get(end)!]! & (1 << bit)) !== 0));
  }
  return found;
}

/** Whether a branch leads to a commit. */
export async function isReached(store: Store, id: string): Promise<boolean> {
  return (await gitText(store.dir, ['for-each-ref', `--contains=${id}`, '--count=1', '--format=x', 'refs/heads/'])) !== '';
}

/** The place of a file as somebody finds it in the store. git may name it by another way, for example behind a link. */
function inStore(store: Store, file: string): string {
  const place = relative(store.dir, resolve(store.dir, file));
  return place.startsWith('..') || isAbsolute(place) ? basename(file) : place;
}

export function notMoved(found: NotMoved): CheckpointError {
  if (found.why === 'lock') {
    return new CheckpointError('BUSY', `The branch could not be moved: the lock file "${found.file}" stands in the store. If no save is running, delete it.`);
  }
  if (found.why === 'fault') return new CheckpointError('STORE', `The branch could not be moved. git says: ${found.says}.`);
  return new CheckpointError('BUSY', 'The branch could not be moved: other programs were faster each time. Try it again.');
}

/** The common ancestors of two commits. After crossing merges there can be several. */
export async function mergeBases(store: Store, a: string, b: string): Promise<string[]> {
  const { code, out, err } = await tryGit(store.dir, ['merge-base', '--all', a, b]);
  if (code !== 0 && err) throw new CheckpointError('GIT', 'git could not find the common ancestor.');
  return out.toString('utf8').split('\n').filter(Boolean);
}

/** Whether `b` is `a` or was built on it. */
export async function comesAfter(store: Store, b: string, a: string): Promise<boolean> {
  const { code, err } = await tryGit(store.dir, ['merge-base', '--is-ancestor', a, b]);
  if (code > 1) throw new CheckpointError('GIT', `git could not compare two checkpoints: ${err.split('\n')[0] || `code ${code}`}`);
  return code === 0;
}
