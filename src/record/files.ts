import { randomUUID } from 'node:crypto';
import { accessSync, chmodSync, constants, copyFileSync, existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { CheckpointError } from '../errors.ts';
import type { Sealed } from '../form/types.ts';
import type { Store } from '../git/store.ts';
import { forceFile, forceFolder, readPlain } from './disk.ts';
import { writeRows, type Row } from './rows.ts';
import { makeSeal, type NewSeal } from './seal.ts';

// Records are files beside the git data. No commit names them, so no push and no clone takes them along.
const folderOf = (store: Store): string => join(store.dir, 'records');
const fileOf = (store: Store, id: string): string => join(folderOf(store), `${id}.jsonl`);

export interface Staged {
  /** For the envelope. Not there when no seal was wanted. */
  sealed?: Sealed;
  /** Puts the record of a checkpoint into its place, before the branch stands on it. */
  before(id: string): void;
  /** The branch did not move, and nothing leads to this checkpoint. */
  missed(id: string): void;
  /** The branch stands on it. */
  moved(id: string): void;
  drop(): void;
}

/** Writes the rows before there is a checkpoint, so that a full disk is noticed while nothing is saved yet. */
export function stageRecord(store: Store, rows: Row[], seal = true): Staged {
  const part = join(folderOf(store), `${randomUUID()}.part`);
  const drop = (): void => {
    try {
      rmSync(part, { force: true });
    } catch {
      // `verify` names what stays behind.
    }
  };
  let made: NewSeal | undefined;
  try {
    const text = writeRows(rows);
    mkdirSync(folderOf(store), { recursive: true, mode: 0o700 });
    chmodSync(folderOf(store), 0o700);
    writeFileSync(part, text, { mode: 0o600, flag: 'wx' });
    if (seal) made = makeSeal(store, rows.length, text);
  } catch {
    drop();
    throw new CheckpointError('STORE', 'The record could not be written into the store, so nothing was saved.');
  }
  const placed = new Set<string>();
  const before = (id: string): void => {
    try {
      made?.keep(id);
      copyFileSync(part, fileOf(store, id), constants.COPYFILE_EXCL);
      placed.add(id);
      // git forces the commit to the disk too, and a branch must not stand on one whose record the power took.
      forceFile(fileOf(store, id));
      for (const folder of [folderOf(store), store.dir]) forceFolder(folder);
    } catch (error) {
      // Somebody saves the same draft in the same second, so the id is the same. Whoever moves the branch puts its own rows there.
      if ((error as NodeJS.ErrnoException).code === 'EEXIST') return;
      placed.delete(id);
      made?.forget(id);
      rmSync(fileOf(store, id), { force: true });
      throw new CheckpointError('STORE', 'The record could not be written into the store, so nothing was saved.');
    }
  };
  const missed = (id: string): void => {
    if (!placed.delete(id)) return;
    made?.forget(id);
    rmSync(fileOf(store, id), { force: true });
  };
  const moved = (id: string): void => {
    if (placed.has(id)) return;
    try {
      renameSync(part, fileOf(store, id));
    } catch {
      throw new CheckpointError('STORE', `The checkpoint ${id} is saved, but its record could not be kept.`);
    }
  };
  return { ...(made && { sealed: made.sealed }), before, missed, moved, drop };
}

/** The bytes of a record, or null when the checkpoint has none. */
export function recordBytes(store: Store, id: string): Buffer | null {
  return readPlain(fileOf(store, id), `records/${id}.jsonl`);
}

const MOST_ROWS = 10_000_000;

/** The text of a record, or null when the checkpoint has none. */
export function recordText(store: Store, id: string): string | null {
  const bytes = recordBytes(store, id);
  if (bytes === null) return null;
  // Node does not come back from a list of much more, and a file with so many line feeds takes no room in an archive.
  let rows = 0;
  for (let at = bytes.indexOf(10); at !== -1; at = bytes.indexOf(10, at + 1)) if (++rows > MOST_ROWS) throw new CheckpointError('STORE', `"records/${id}.jsonl" has more than ${MOST_ROWS / 1_000_000} million lines, and no more are read.`);
  return bytes.toString('utf8');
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
  let names: string[];
  try {
    // Without this right the names can be read and nothing else.
    accessSync(folderOf(store), constants.X_OK);
    names = readdirSync(folderOf(store));
  } catch {
    throw new CheckpointError('STORE', '"records" in the store cannot be read. Look at its rights, and whether it is a folder.');
  }
  return names.filter((name) => !name.endsWith('.part') || recordAge(store, name) > HOUR);
}
