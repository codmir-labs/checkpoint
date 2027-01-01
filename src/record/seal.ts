import { createHmac, randomBytes } from 'node:crypto';
import { chmodSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Sealed } from '../form/types.ts';
import type { Store } from '../git/store.ts';
import { forceFile, forceFolder, readPlain } from './disk.ts';
import { recordBytes } from './files.ts';

// The seal goes into the commit and travels. Without the salt a short record could be guessed from it: somebody would try
// "yes" and "no" and compare. So the salt stays here, in a folder of its own, because a folder `records/` with anything
// else in it is a fault for older programs.
const folderOf = (store: Store): string => join(store.dir, 'salts');
const fileOf = (store: Store, id: string): string => join(folderOf(store), id);

const SALT_BYTES = 32;

export interface NewSeal {
  sealed: Sealed;
  /** Puts the salt beside the record of a checkpoint. */
  keep(id: string): void;
  forget(id: string): void;
}

const sealOf = (salt: Buffer, rows: Buffer): string => createHmac('sha256', salt).update(rows).digest('hex');

/** Seals the text of a record as it is stored. Each one has a salt of its own, so two seals never tell that two records are the same. */
export function makeSeal(store: Store, rows: number, text: string): NewSeal {
  const salt = randomBytes(SALT_BYTES);
  mkdirSync(folderOf(store), { recursive: true, mode: 0o700 });
  chmodSync(folderOf(store), 0o700);
  return {
    sealed: { rows, seal: sealOf(salt, Buffer.from(text)) },
    keep: (id) => {
      writeFileSync(fileOf(store, id), `${salt.toString('hex')}\n`, { mode: 0o600, flag: 'wx' });
      forceFile(fileOf(store, id));
      forceFolder(folderOf(store));
    },
    forget: (id) => rmSync(fileOf(store, id), { force: true }),
  };
}

/** `cannot be told`: the record is here, and its salt is not, or one of them cannot be read. */
export type RecordState = 'whole' | 'changed' | 'not on this computer' | 'cannot be told' | 'without a seal';

/** Compares the rows that a checkpoint was made from with what lies here now. Rows that came behind them later are no change. */
export function lookAtSeal(store: Store, id: string, sealed: Sealed | undefined): RecordState {
  if (sealed === undefined) return 'without a seal';
  try {
    const record = recordBytes(store, id);
    if (record === null) return 'not on this computer';
    const salt = /^([0-9a-f]{64})\n?$/.exec(readPlain(fileOf(store, id), `salts/${id}`)?.toString('latin1') ?? '')?.[1];
    if (salt === undefined) return 'cannot be told';
    const rows = firstRows(record, sealed.rows);
    return rows !== null && sealOf(Buffer.from(salt, 'hex'), rows) === sealed.seal ? 'whole' : 'changed';
  } catch {
    return 'cannot be told';
  }
}

/** The bytes of the first lines, or null when there are fewer. Bytes and not letters: a broken one would otherwise look like another broken one. */
function firstRows(record: Buffer, count: number): Buffer | null {
  let end = 0;
  for (let row = 0; row < count; row++) {
    end = record.indexOf(10, end) + 1;
    if (end === 0) return null;
  }
  return record.subarray(0, end);
}
