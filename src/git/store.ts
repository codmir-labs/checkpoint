import { randomUUID } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync, type Dirent } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { CheckpointError } from '../errors.ts';
import { CLAIM, claimFolder, clearDead, giveBack, isOurs, sayEmpty, saysEmpty, takeOver } from './claim.ts';
import { git } from './run.ts';

export interface Store {
  dir: string;
  /** Names the store in events. It says nothing about the computer. */
  id: string;
}

export const STORE_FORMAT = 'checkpoint-store/0.1';
export const STORE_NAME = '.checkpoint';

/** What the making of a store puts into the folder before `store.json` is there: two folders without a file in them, and these files, whole or empty. */
const FOLDERS = ['objects', 'refs'];
const FILES: Record<string, RegExp> = {
  HEAD: /^ref: /,
  'HEAD.lock': /^ref: /,
  config: /^\[core\]/,
  'config.lock': /^\[core\]/,
  '.gitignore': /^\*\n$/,
  'rules.json': /^\{\n {2}"rules": \[\]\n\}\n$/,
  'events.jsonl': /^$/,
};
const isThere = (): CheckpointError => new CheckpointError('EXISTS', 'There is a store already.');
const isFull = (): CheckpointError => new CheckpointError('EXISTS', 'The folder for the store is not empty.');
/** Another one who wants to take over puts files with a longer name beside the claim for a moment. They do not count. */
const holdsMore = (dir: string): boolean => readdirSync(dir).some((name) => !name.startsWith(CLAIM));
const codeOf = (error: unknown): string => (error as NodeJS.ErrnoException).code ?? '';

/** Makes an empty store in a folder that is empty or not there yet. Of several at the same moment one makes it. */
export async function initStore(path: string): Promise<Store> {
  const dir = resolve(path);
  let first: boolean;
  try {
    if (existsSync(join(dir, 'store.json'))) throw isThere();
    mkdirSync(dir, { recursive: true });
    // Only one can make this file, and only the one who made it writes the others.
    first = claimFolder(dir);
  } catch (error) {
    if (['EACCES', 'EPERM', 'EROFS'].includes(codeOf(error))) throw new CheckpointError('STORE', 'The store cannot be made here: there is no right to write in this folder.');
    if (['EEXIST', 'ENOTDIR'].includes(codeOf(error))) throw new CheckpointError('STORE', 'The store cannot be made here: a file is in the way of the folder.');
    throw error;
  }
  if (!first) {
    const { empty } = await waitForOther(dir);
    if (empty && onlyLeftOvers(dir)) for (const name of [...Object.keys(FILES), ...FOLDERS]) rmSync(join(dir, name), { recursive: true, force: true });
  }
  try {
    // Somebody may have finished between our look and our claim.
    if (existsSync(join(dir, 'store.json'))) throw isThere();
    // Before anything is cleared, so that a refusal leaves the folder as it was.
    if (holdsMore(dir)) throw isFull();
    clearDead(dir);
    sayEmpty(dir);
    return await fillStore(dir);
  } finally {
    giveBack(dir);
  }
}

/** Whether everything in the folder is what a killed `init` leaves behind. Somebody may have used the folder since, also with the same names. */
const onlyLeftOvers = (dir: string): boolean => readdirSync(dir, { withFileTypes: true }).every((entry) => entry.name.startsWith(CLAIM) || isLeftOver(dir, entry));

function isLeftOver(dir: string, entry: Dirent): boolean {
  const { name } = entry;
  if (entry.isDirectory()) return FOLDERS.includes(name) && readdirSync(join(dir, name), { recursive: true, withFileTypes: true }).every((inside) => inside.isDirectory());
  if (!entry.isFile() || !Object.hasOwn(FILES, name)) return false;
  const text = readFileSync(join(dir, name), 'utf8');
  return text === '' || FILES[name]!.test(text);
}

/** Whoever was second is told that there is a store when there really is one. When the first one is gone, its work is taken over. */
async function waitForOther(dir: string): Promise<{ empty: boolean }> {
  for (let tries = 0; tries < 100; tries++) {
    if (existsSync(join(dir, 'store.json'))) throw isThere();
    // A maker says that the folder was empty before it writes its first file. Without that word the files are somebody else's, and so may be the lock.
    // In this order: a maker that says it and goes on between the three looks is not taken for that somebody.
    if (holdsMore(dir) && !saysEmpty(dir)) throw existsSync(join(dir, 'store.json')) ? isThere() : isFull();
    const taken = takeOver(dir);
    if (taken) return taken;
    await wait(50);
  }
  const names = [CLAIM, ...leftBeside(dir)].map((name) => `"${name}"`).join(', ').replace(/, (?="[^"]*"$)/, ' and ');
  throw new CheckpointError('BUSY', `Another \`checkpoint init\` began in this folder and did not finish. If none is running, delete what it left there: ${names}.`);
}

/** Only what is there, and nothing that somebody else put there under such a name. */
function leftBeside(dir: string): string[] {
  const found = readdirSync(dir, { withFileTypes: true }).filter((entry) => {
    try {
      return entry.name !== CLAIM && (isOurs(entry.name) || isLeftOver(dir, entry));
    } catch {
      // It went just now, or it is not for us to read.
      return false;
    }
  });
  return found.map(({ name }) => name).toSorted();
}

async function fillStore(dir: string): Promise<Store> {
  await git(dir, ['init', '--quiet', '--bare', '--template=', '--initial-branch=main', '--object-format=sha1', '--ref-format=files']);
  // The store often lies inside a code repository. This keeps it out of that repository's status.
  writeFileSync(join(dir, '.gitignore'), '*\n');
  writeFileSync(join(dir, 'rules.json'), '{\n  "rules": []\n}\n', { mode: 0o600 });
  writeFileSync(join(dir, 'events.jsonl'), '');
  const store = { dir, id: randomUUID() };
  writeFileSync(join(dir, 'store.json'), `${JSON.stringify({ format: STORE_FORMAT, id: store.id })}\n`);
  return store;
}

export function openStore(path: string): Store {
  const dir = resolve(path);
  let text: string;
  try {
    text = readFileSync(join(dir, 'store.json'), 'utf8');
  } catch (error) {
    if (['ENOENT', 'ENOTDIR'].includes(codeOf(error))) throw new CheckpointError('STORE', 'There is no store here. `checkpoint init` makes one.');
    throw new CheckpointError('STORE', 'The store cannot be opened: its file store.json cannot be read. Look at the rights of the file and of its folder.');
  }
  let about: { format?: unknown; id?: unknown } | null;
  try {
    about = JSON.parse(text) as typeof about;
  } catch {
    throw new CheckpointError('STORE', 'The store cannot be opened: its file store.json is not valid JSON.');
  }
  if (about?.format !== STORE_FORMAT || typeof about.id !== 'string') {
    throw new CheckpointError('STORE', `The store does not have the form ${STORE_FORMAT}. A newer Checkpoint may be needed.`);
  }
  checkFiles(dir);
  return { dir, id: about.id };
}

/** A store can come from another computer. It must not lead our writing to another place, nor git to another program. */
function checkFiles(dir: string): void {
  for (const name of ['events.jsonl', 'records', 'rules.json', 'reader.json', 'config', 'config.worktree']) {
    const about = lstatSync(join(dir, name), { throwIfNoEntry: false });
    if (about?.isSymbolicLink()) throw new CheckpointError('STORE', `"${name}" in the store is a link, and that is not allowed.`);
    // Newer versions of git take hooks from the config too. They have names, so no setting of ours can switch them all off.
    if (about && name.startsWith('config') && /\[(?:hook|include|includeif)[\s."\]]/iu.test(readFileSync(join(dir, name), 'utf8'))) {
      throw new CheckpointError('STORE', `"${name}" in the store has a section "hook" or "include", and that is not allowed.`);
    }
  }
}

/** Looks for `.checkpoint` in a folder and in all folders above it. */
export function findStore(from: string): string | null {
  for (let dir = resolve(from); ; dir = dirname(dir)) {
    if (existsSync(join(dir, STORE_NAME, 'store.json'))) return join(dir, STORE_NAME);
    if (dirname(dir) === dir) return null;
  }
}
