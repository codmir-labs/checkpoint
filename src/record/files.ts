import { randomUUID } from 'node:crypto';
import { chmodSync, constants, copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { CheckpointError } from '../errors.ts';
import type { Store } from '../git/store.ts';
import { writeRows, type Row } from './rows.ts';

// Records are files beside the git data. No commit names them, so no push and no clone takes them along.
const folderOf = (store: Store): string => join(store.dir, 'records');
const fileOf = (store: Store, id: string): string => join(folderOf(store), `${id}.jsonl`);

export interface Staged {
  /** Puts the record of a checkpoint into its place, before the branch stands on it. */
  before(id: string): void;
  /** The branch did not move, and nothing leads to this checkpoint. */
  missed(id: string): void;
  /** The branch stands on it. */
  moved(id: string): void;
  drop(): void;
}

/** Writes the rows before there is a checkpoint, so that a full disk is noticed while nothing is saved yet. */
export function stageRecord(store: Store, rows: Row[]): Staged {
  const part = join(folderOf(store), `${randomUUID()}.part`);
  const drop = (): void => {
    try {
      rmSync(part, { force: true });
    } catch {
      // `verify` names what stays behind.
    }
  };
  try {
    mkdirSync(folderOf(store), { recursive: true, mode: 0o700 });
    chmodSync(folderOf(store), 0o700);
    writeFileSync(part, writeRows(rows), { mode: 0o600, flag: 'wx' });
  } catch {
    drop();
    throw new CheckpointError('STORE', 'The record could not be written into the store, so nothing was saved.');
  }
  const placed = new Set<string>();
  const before = (id: string): void => {
    try {
      copyFileSync(part, fileOf(store, id), constants.COPYFILE_EXCL);
      placed.add(id);
    } catch (error) {
      // Somebody saves the same draft in the same second, so the id is the same. Whoever moves the branch puts its own rows there.
      if ((error as NodeJS.ErrnoException).code === 'EEXIST') return;
      rmSync(fileOf(store, id), { force: true });
      throw new CheckpointError('STORE', 'The record could not be written into the store, so nothing was saved.');
    }
  };
  const missed = (id: string): void => {
    if (placed.delete(id)) rmSync(fileOf(store, id), { force: true });
  };
  const moved = (id: string): void => {
    if (placed.has(id)) return;
    try {
      renameSync(part, fileOf(store, id));
    } catch {
      throw new CheckpointError('STORE', `The checkpoint ${id} is saved, but its record could not be kept.`);
    }
  };
  return { before, missed, moved, drop };
}

/** The text of a record, or null when the checkpoint has none. */
export function recordText(store: Store, id: string): string | null {
  return existsSync(fileOf(store, id)) ? readFileSync(fileOf(store, id), 'utf8') : null;
}

export function countRows(store: Store, id: string): number | null {
  return recordText(store, id)?.split('\n').filter((line) => line !== '').length ?? null;
}

const HOUR = 60 * 60 * 1000;

/** How long ago a file of the folder was written. */
export function recordAge(store: Store, name: string): number {
  const about = statSync(join(folderOf(store), name), { throwIfNoEntry: false });
  return about ? Date.now() - about.mtimeMs : 0;
}

/** The names of the files in the folder. A part that is young may belong to a `save` that is still running. */
export function recordNames(store: Store): string[] {
  if (!existsSync(folderOf(store))) return [];
  return readdirSync(folderOf(store)).filter((name) => !name.endsWith('.part') || recordAge(store, name) > HOUR);
}
