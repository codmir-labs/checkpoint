import { closeSync, fstatSync, fsyncSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, rmSync, writeSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { CheckpointError } from '../errors.ts';
import { checkGit } from '../git/run.ts';
import type { Store } from '../git/store.ts';
import { parseJson } from '../json.ts';
import { takeAway } from '../record/disk.ts';
import { inTurn } from '../turn.ts';
import { readAddress } from './address.ts';
import { forgetEnds } from './ends.ts';
import { readKey } from './key.ts';

/** A server that a store can talk to. */
export interface Remote {
  name: string;
  /** The place of one project there. */
  address: string;
  /** Where the person keeps the key. The key itself is not in the store. */
  key_file: string;
}

const FORMAT = 'checkpoint-remote/0.1';
const NAME = /^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/;
const folderOf = (store: Store): string => join(store.dir, 'servers');
const fileOf = (store: Store, name: string): string => join(folderOf(store), `${name}.json`);
const codeOf = (error: unknown): string => (error as NodeJS.ErrnoException).code ?? '';
const refuse = (what: string): never => {
  throw new CheckpointError('REMOTE', what);
};

function checkName(name: string): void {
  // The key could stand in the wrong place here too, so the name is not repeated.
  if (!NAME.test(name)) refuse('The name of a server has 1 to 40 small letters, digits and "-", and begins and ends with a letter or digit.');
}

/** Keeps a server beside the git data. The key file is looked at now, so that a fault shows at once. */
export function addRemote(store: Store, name: string, address: string, keyFile: string): Remote {
  checkName(name);
  const remote = { name, address: readAddress(address), key_file: resolve(keyFile) };
  readKey(remote.key_file, false);
  const notWritten = (): CheckpointError => new CheckpointError('STORE', 'The server could not be written into the store.');
  try {
    mkdirSync(folderOf(store), { recursive: true, mode: 0o700 });
  } catch {
    throw notWritten();
  }
  let handle: number;
  try {
    handle = openSync(fileOf(store, name), 'wx', 0o600);
  } catch (error) {
    if (codeOf(error) === 'EEXIST') return refuse(`There is a server "${name}" already. \`checkpoint remote remove ${name}\` takes it away.`);
    throw notWritten();
  }
  try {
    writeSync(handle, `${JSON.stringify({ format: FORMAT, address: remote.address, key_file: remote.key_file, file: placeOf(handle) }, null, 2)}\n`);
    fsyncSync(handle);
  } catch {
    takeAway(fileOf(store, name));
    throw notWritten();
  } finally {
    closeSync(handle);
  }
  return remote;
}

/**
 * The number that the file system gave to the file. A store can come from another computer, and its author could name
 * their server and the path of your key. They cannot know this number, and no copy keeps it.
 */
const placeOf = (handle: number): string => String(fstatSync(handle, { bigint: true }).ino);

export function remotes(store: Store): Remote[] {
  let names: string[];
  try {
    names = readdirSync(folderOf(store)).filter((file) => file.endsWith('.json')).map((file) => file.slice(0, -'.json'.length));
  } catch (error) {
    if (codeOf(error) === 'ENOENT') return [];
    throw new CheckpointError('STORE', 'The folder "servers" in the store cannot be read.');
  }
  return names.filter((name) => NAME.test(name)).sort().map((name) => readRemote(store, name));
}

/** Whether somebody added a server. It looks into none of them, so nothing can be wrong with one. */
export function knowsServer(store: Store): boolean {
  try {
    return readdirSync(folderOf(store)).some((file) => file.endsWith('.json'));
  } catch {
    return false;
  }
}

function readRemote(store: Store, name: string): Remote {
  const again = `\`checkpoint remote remove ${name}\` takes it away, then add it again.`;
  let value = null as Partial<Record<'format' | 'address' | 'key_file' | 'file', unknown>> | null;
  let place = '';
  try {
    const handle = openSync(fileOf(store, name), 'r');
    try {
      place = placeOf(handle);
      value = parseJson(readFileSync(handle, 'utf8')) as typeof value;
    } finally {
      closeSync(handle);
    }
  } catch (error) {
    if (codeOf(error) === 'ENOENT') return refuse(`There is no server "${name}". \`checkpoint remote list\` shows them.`);
  }
  if (value?.format !== FORMAT || typeof value.address !== 'string' || typeof value.key_file !== 'string') return refuse(`What the store holds about the server "${name}" cannot be read. ${again}`);
  if (value.file !== place) return refuse(`The server "${name}" was added in another store that this one is a copy of, so it does not get your key. ${again}`);
  return { name, address: readAddress(value.address), key_file: value.key_file };
}

/** The server with this name, or the only one there is. */
export function findRemote(store: Store, name?: string): Remote {
  if (name !== undefined) {
    checkName(name);
    return readRemote(store, name);
  }
  const all = remotes(store);
  if (all.length === 0) return refuse('This store knows no server yet. `checkpoint remote add <name> <address> --key-file <file>` adds one.');
  if (all.length > 1) return refuse(`This store knows several servers. Say which one: ${all.map((one) => one.name).join(', ')}.`);
  return all[0]!;
}

/** Whether it is still the server that somebody began to talk to. */
export function isKnown(store: Store, { name, address, key_file }: Remote): boolean {
  try {
    const now = readRemote(store, name);
    return now.address === address && now.key_file === key_file;
  } catch {
    return false;
  }
}

/**
 * Takes a server away, and what the store remembers of its lines. The key file and what came from there stay. It has a
 * turn like whoever remembers, so a `fetch` that is still running brings nothing back. The server goes last: when this
 * is cut off, it can be done again.
 */
export async function removeRemote(store: Store, name: string): Promise<void> {
  checkName(name);
  await checkGit();
  await inTurn(store, async (still) => {
    if (!lstatSync(fileOf(store, name), { throwIfNoEntry: false })) return refuse(`There is no server "${name}". \`checkpoint remote list\` shows them.`);
    await forgetEnds(store, name);
    still();
    try {
      rmSync(fileOf(store, name));
    } catch {
      throw new CheckpointError('STORE', 'The server could not be taken out of the store.');
    }
  });
}
