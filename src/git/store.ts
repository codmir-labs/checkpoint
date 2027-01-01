import { existsSync, lstatSync, readFileSync } from 'node:fs';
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

/** A store can come from another computer. It must not lead our writing to another place, nor git to another program. */
function checkFiles(dir: string): void {
  for (const name of ['events.jsonl', 'records', 'salts', 'rules.json', 'reader.json', 'servers', 'refs', 'refs/remotes', 'config', 'config.worktree']) {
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
