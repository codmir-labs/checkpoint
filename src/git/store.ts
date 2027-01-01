import { existsSync, lstatSync, readdirSync, readFileSync, type Dirent } from 'node:fs';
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

/** A store can come from another computer, and the name of a file is printed on a terminal. */
export const shownName = (file: string): string => file.replace(/[^\x20-\x7e]/g, '?');

/** What a store and the git in it are made of. Other files, like the draft of somebody, are not ours. */
export const PIECES = [
  ...['store.json', 'events.jsonl', 'records', 'salts', 'rules.json', 'reader.json', 'servers'],
  ...['HEAD', 'config', 'config.worktree', 'packed-refs', 'logs', 'objects', 'objects/info', 'objects/pack', 'refs', 'refs/heads', 'refs/tags', 'refs/remotes'],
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

/** The first link in a folder of the store, or null. Another program can take a folder away while this looks. */
function linkBelow(dir: string, place: string): string | null {
  let entries: Dirent[];
  try {
    entries = readdirSync(join(dir, place), { withFileTypes: true });
  } catch (error) {
    if (['ENOENT', 'ENOTDIR'].includes(codeOf(error))) return null;
    throw new CheckpointError('STORE', `The store cannot be opened: its folder "${shownName(place)}" cannot be read.`);
  }
  for (const entry of entries) {
    const name = `${place}/${entry.name}`;
    const found = entry.isSymbolicLink() ? name : entry.isDirectory() ? linkBelow(dir, name) : null;
    if (found !== null) return found;
  }
  return null;
}

/** A store can come from another computer. It must not lead our writing to another place, nor git to another program. */
function checkFiles(dir: string): void {
  const isLink = (name: string): never => {
    throw new CheckpointError('STORE', `"${name}" in the store is a link, and that is not allowed.`);
  };
  for (const name of PIECES) {
    const about = lstatSync(join(dir, name), { throwIfNoEntry: false });
    if (about?.isSymbolicLink()) isLink(name);
    // Whoever reads a pipe waits until somebody writes into it.
    if (about && !about.isFile() && !about.isDirectory()) throw new CheckpointError('STORE', `"${name}" in the store is no ordinary file, and that is not allowed.`);
    // Newer versions of git take hooks from the config too. They have names, so no setting of ours can switch them all off.
    if (about && name.startsWith('config') && /\[(?:hook|include|includeif)[\s."\]]/iu.test(readFileSync(join(dir, name), 'utf8'))) {
      throw new CheckpointError('STORE', `"${name}" in the store has a section "hook" or "include", and that is not allowed.`);
    }
  }
  // git writes the texts into folders in here, with two letters each.
  const link = listObjects(dir).find((entry) => entry.isSymbolicLink());
  if (link) isLink(`objects/${shownName(link.name)}`);
  // And the ends of the branches, with what it notes about them, into these, at any depth. The others tell it or us what to read.
  for (const name of ['refs', 'logs', 'objects/info', 'objects/pack', 'salts', 'servers']) {
    const inside = linkBelow(dir, name);
    if (inside !== null) isLink(shownName(inside));
  }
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
