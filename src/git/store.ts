import { existsSync, lstatSync, readdirSync, readFileSync, type Dirent, type Stats } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { CheckpointError } from '../errors.ts';

export interface Store {
  dir: string;
  /** Names the store in events. It says nothing about the computer. */
  id: string;
}

export const STORE_FORMAT = 'checkpoint-store/0.1';
export const STORE_NAME = '.checkpoint';

const codeOf = (error: unknown): string => (error as NodeJS.ErrnoException).code ?? '';

export function openStore(path: string): Store {
  const dir = resolve(path);
  let text: string;
  try {
    checkPiece(dir, 'store.json');
    text = readFileSync(join(dir, 'store.json'), 'utf8');
  } catch (error) {
    if (error instanceof CheckpointError) throw error;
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

/** A store can come from another computer, and the name of a file is printed on a terminal. */
export const shownName = (file: string): string => file.replace(/[^\x20-\x7e]/g, '?');

/** What a store and the git in it are made of. Other files, like the draft of somebody, are not ours. */
export const PIECES = [
  ...['store.json', 'events.jsonl', 'records', 'salts', 'rules.json', 'reader.json', 'servers'],
  ...['HEAD', 'config', 'config.worktree', 'packed-refs', 'shallow', 'index', 'info', 'info/grafts', 'info/attributes', '.gitattributes', 'worktrees', 'logs', 'objects', 'objects/info', 'objects/pack', 'refs', 'refs/heads', 'refs/tags', 'refs/remotes'],
];

export function listObjects(dir: string): Dirent[] {
  try {
    return readdirSync(join(dir, 'objects'), { withFileTypes: true });
  } catch (error) {
    // git says itself that it is missing.
    if (codeOf(error) === 'ENOENT') return [];
    throw new CheckpointError('STORE', 'The store cannot be opened: its folder "objects" cannot be read.');
  }
}

/** Refuses a link, and what is neither a file nor a folder: whoever reads a pipe waits until somebody writes into it. */
function refuseOdd(name: string, about: Dirent | Stats): void {
  if (about.isSymbolicLink()) throw new CheckpointError('STORE', `"${name}" in the store is a link, and that is not allowed.`);
  // `verify` names a salt like that, as the fault of one checkpoint, and nobody opens it.
  if (!about.isFile() && !about.isDirectory() && !name.startsWith('salts/')) throw new CheckpointError('STORE', `"${name}" in the store is no ordinary file, and that is not allowed.`);
}

/** Looks at one piece, and says whether it is there. */
function checkPiece(dir: string, name: string): boolean {
  try {
    const about = lstatSync(join(dir, name), { throwIfNoEntry: false });
    if (about) refuseOdd(name, about);
    return about !== undefined;
  } catch (error) {
    // A file stands where the folder around it belongs.
    if (codeOf(error) === 'ENOTDIR') return false;
    throw error;
  }
}

/** The same for all that lies in a folder of the store, at any depth. Another program can take a folder away while this looks. */
function checkBelow(dir: string, place: string): void {
  let entries: Dirent[];
  try {
    entries = readdirSync(join(dir, place), { withFileTypes: true });
  } catch (error) {
    if (codeOf(error) === 'ENOENT' || (codeOf(error) === 'ENOTDIR' && place !== 'refs')) return;
    throw new CheckpointError('STORE', `The store cannot be opened: its folder "${shownName(place)}" cannot be read.`);
  }
  for (const entry of entries) {
    const name = `${place}/${entry.name}`;
    refuseOdd(shownName(name), entry);
    if (entry.isDirectory()) checkBelow(dir, name);
  }
}

/**
 * With `hook` git starts a program. With the others it reads a file that they name, and can print what stands in it.
 * No setting of ours can switch them off.
 */
const SECTION = /\[(hook|include|includeif|fsck|mailmap)[\s."\]]/iu;
/** Newer versions of git find the branches in the folder that stands here. The bare name of a form is none. */
const OTHER_REFS = /^[^#;\n]*\brefstorage\s*=(?!\s*"?\w+"?\s*(?:[#;]|$))/imu;
/** With this git goes into the folder that stands here before it packs, and reads a file there. Our own `core.bare` or `core.worktree` does not keep it from that. */
const WORK_TREE = /^[^#;\n]*\bworktree\s*=/imu;

function checkConfig(dir: string, name: string): void {
  let text: string;
  try {
    text = readFileSync(join(dir, name), 'utf8');
  } catch {
    throw new CheckpointError('STORE', `The store cannot be opened: its file "${name}" cannot be read.`);
  }
  const section = SECTION.exec(text)?.[1]?.toLowerCase();
  if (section !== undefined) throw new CheckpointError('STORE', `"${name}" in the store has a section "${section}", and that is not allowed.`);
  if (OTHER_REFS.test(text) || WORK_TREE.test(text)) throw new CheckpointError('STORE', `"${name}" in the store leads git to another folder, and that is not allowed.`);
}

/** A store can come from another computer. It must not lead our writing to another place, nor git to another program. */
function checkFiles(dir: string): void {
  for (const name of PIECES) if (checkPiece(dir, name) && name.startsWith('config')) checkConfig(dir, name);
  listObjects(dir);
  // git writes the texts, the ends of the branches and what it notes about them in here. The others tell it or us what to read.
  for (const name of ['objects', 'refs', 'logs', 'worktrees', 'salts', 'servers']) checkBelow(dir, name);
  // As good as a link: git takes the objects and the branches from the folder that the first one names, and writes them there, and looks for texts in those of the second one.
  const way = ['commondir', 'objects/info/alternates'].find((name) => existsSync(join(dir, name)));
  if (way !== undefined) throw new CheckpointError('STORE', `"${way}" in the store leads git to another folder, and that is not allowed.`);
}

/** Looks for `.checkpoint` in a folder and in all folders above it. */
export function findStore(from: string): string | null {
  for (let dir = resolve(from); ; dir = dirname(dir)) {
    if (existsSync(join(dir, STORE_NAME, 'store.json'))) return join(dir, STORE_NAME);
    if (dirname(dir) === dir) return null;
  }
}
