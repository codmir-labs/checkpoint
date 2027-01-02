import { randomUUID } from 'node:crypto';
import { accessSync, constants, existsSync, linkSync, mkdirSync, readdirSync, readFileSync, readlinkSync, renameSync, rmSync, statSync, writeFileSync, type Dirent } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { CheckpointError } from '../errors.ts';
import { closeToOthers, FOLDERS as LEFT, hasOpenPiece, isForeign, isOpenToOthers } from './rights.ts';
import { checkGit, git } from './run.ts';
import { STORE_FORMAT, type Store } from './store.ts';

/**
 * There is no lock. Each `init` makes the whole store in a folder of its own inside the target and puts one piece after
 * the other into its place, `store.json` last. A piece that is there already stays, so whatever a killed `init` left is
 * simply found. Before `store.json` each one takes away the own folders of all others. That keeps a slow one from
 * putting anything into a store that is made: it has nothing left to put there, and looks again.
 */
const OWN = /^init\.new\.[0-9a-f-]{36}$/;

/** What stands in the files that are the same in every new store. The rules come first: they tell our pieces from the empty repository of somebody else. */
const RULES = '{\n  "rules": []\n}\n';
const OURS: Record<string, string> = { 'rules.json': RULES, '.gitignore': '*\n', 'events.jsonl': '' };
const FOLDERS = ['objects/info', 'objects/pack', 'refs/heads', 'refs/tags'];
const HEAD = 'ref: refs/heads/main\n';
/** git decides by the file system what stands in it, and only simple settings. */
const CONFIG = /^(?:\[core\]\n[\t\n\w =]*)?$/;

/** Versions up to 0.1.3 had a lock, and let git work in the folder itself. */
const OLD_LOCK = /^init\.lock(?:(?:\.(?:[0-9a-f-]{36}|cut))*|\.new\.[0-9a-f.-]+)$/;
/** With these files git tries out what the disk can do: links, and on a Mac how it keeps the letter ä, as one sign or as two. They are there for a moment. */
const OLD_TRY = /^(?:t[A-Za-z0-9]{6}|\u00e4|a\u0308)$/;
/** What else lies in the own folder of an `init`. */
const PIECE = /^(?:store\.json|objects|refs|(?:HEAD|config)(?:\.lock)?)$/;

const isThere = (): CheckpointError => new CheckpointError('EXISTS', 'There is a store already.');
const isFull = (): CheckpointError => new CheckpointError('EXISTS', 'The folder for the store is not empty.');
const codeOf = (error: unknown): string => (error as NodeJS.ErrnoException).code ?? '';

/** Only of a file: whoever opens a named pipe waits until somebody writes into it. */
const textOf = (file: string): string | undefined => (statSync(file).isFile() ? readFileSync(file, 'utf8') : undefined);

/** Null when the file is not there, undefined when it is and cannot be read. */
function read(file: string, how: (one: string) => string | undefined = textOf): string | null | undefined {
  try {
    return how(file);
  } catch (error) {
    return codeOf(error) === 'ENOENT' ? null : undefined;
  }
}

/** An empty `store.json` comes from an older version that was killed while it wrote the file. */
const isMade = (dir: string): boolean => existsSync(join(dir, 'store.json')) && read(join(dir, 'store.json')) !== '';

/** Nobody takes `store.json` alone. The folder itself says nothing: git makes it again when it is taken away under its hands. */
const isStillOurs = (own: string): boolean => existsSync(join(own, 'store.json'));

/** Makes an empty store in a folder that is empty or not there yet. Of several at the same moment one makes it. */
export async function initStore(path: string): Promise<Store> {
  const dir = resolve(path);
  await checkGit();
  let last: unknown;
  for (let tries = 0; tries < 100; tries++) {
    const own = join(dir, `init.new.${randomUUID()}`);
    let began = false;
    try {
      if (isMade(dir)) throw isThere();
      makeFolder(dir);
      accessSync(dir, constants.W_OK);
      if (isOpenToOthers({ dir }) || hasOpenPiece(dir)) {
        // What is refused here keeps its rights. But others can still put something in, so only the look behind this one counts.
        lookAt(dir);
        closeToOthers(dir);
      }
      lookAt(dir);
      mkdirSync(own);
      began = true;
      return await makeStore(dir, own);
    } catch (error) {
      // Another one took our folder away. It has made the store by now, or it was killed.
      last = error;
      if (began && !isStillOurs(own)) continue;
      throw isMade(dir) ? isThere() : inWords(error);
    } finally {
      if (began) await clear(own);
    }
  }
  // The disk may take a folder and no file: then nobody took anything away, and it says why.
  if (inWords(last) !== last) throw inWords(last);
  throw new CheckpointError('BUSY', 'Many `checkpoint init` are at work in this folder at the same moment. Try it again.');
}

function inWords(error: unknown): unknown {
  const code = codeOf(error);
  if (['EACCES', 'EPERM', 'EROFS'].includes(code)) return new CheckpointError('STORE', 'The store cannot be made here: there is no right to write in this folder.');
  if (['EEXIST', 'ENOTDIR'].includes(code)) return new CheckpointError('STORE', 'The store cannot be made here: a file is in the way of the folder.');
  if (['ENOSPC', 'EDQUOT'].includes(code) || /: (?:No space left on device|Disk quota exceeded)$|: failed to write new configuration file /.test((error as Error).message)) return new CheckpointError('STORE', 'The store cannot be made here: the disk is full.');
  if (code === 'EIO' || /: Input\/output error$/.test((error as Error).message)) return new CheckpointError('STORE', 'The store cannot be made here: the disk has a fault.');
  return error;
}

/** A new folder is closed from its first moment on. Those above it get the rights that the system gives. */
function makeFolder(dir: string): void {
  for (const above of [false, true]) {
    try {
      mkdirSync(dir, { mode: 0o700 });
      return;
    } catch (error) {
      if (statSync(dir, { throwIfNoEntry: false })?.isDirectory()) return;
      if (above || codeOf(error) !== 'ENOENT') throw error;
      mkdirSync(dirname(dir), { recursive: true });
    }
  }
}

async function clear(own: string): Promise<void> {
  for (let tries = 0; tries < 100; tries++) {
    try {
      return rmSync(own, { recursive: true, force: true });
    } catch (error) {
      // What stays changes nothing about the store, and no command looks into it.
      if (!['ENOTEMPTY', 'EBUSY', 'EPERM'].includes(codeOf(error))) return;
      // In here can lie the folder of another `init`, and its git writes into it until it is through.
      await wait(20);
    }
  }
}

/** Refuses a folder in which something lies that no `init` left there. Nothing is touched. */
function lookAt(dir: string): void {
  const entries = readdirSync(dir, { withFileTypes: true });
  // In this order: whoever takes an old lock away has put the rules into their place before.
  const fromInit = entries.some(({ name }) => OLD_LOCK.test(name) && read(join(dir, name))?.endsWith('"empty":true}')) || read(join(dir, 'rules.json')) === RULES;
  if (!entries.every((entry) => isLeft(dir, entry, fromInit))) throw existsSync(join(dir, 'store.json')) ? isThere() : isFull();
}

/** Whether an `init` left this. What git makes looks the same in the repository of somebody else, so there something of ours has to lie beside it. */
function isLeft(dir: string, entry: Dirent, fromInit: boolean): boolean {
  const { name } = entry;
  const file = join(dir, name);
  const isOurs = (place: string): true => {
    if (isForeign(dir, place)) throw new CheckpointError('EXISTS', 'The store cannot be made here: something in this folder belongs to another account, which could read along. Take a new folder.');
    return true;
  };
  isOurs(file);
  if (entry.isDirectory()) {
    return (OWN.test(name) && isOwn(file)) || (fromInit && ['objects', 'refs'].includes(name) && readdirSync(file, { recursive: true, withFileTypes: true })
      // With a folder that no `init` makes, somebody could stand where later a checkpoint comes to lie.
      .every((inside) => LEFT.includes(relative(dir, join(inside.parentPath, inside.name)).replaceAll(sep, '/')) && isOurs(join(inside.parentPath, inside.name))));
  }
  if (!entry.isFile() && !entry.isSymbolicLink()) return false;
  const text = read(file, entry.isFile() ? undefined : (one) => readlinkSync(one));
  // It went just now.
  if (text === null) return true;
  if (!entry.isFile()) return fromInit && OLD_TRY.test(name) && text === 'testing';
  if (text === undefined) return false;
  if (OLD_LOCK.test(name)) {
    const cut = text.replace(/\0+$/, '');
    return '{"id":"'.startsWith(cut.slice(0, 7)) && /^[0-9a-f-]{0,36}(?:$|",)/.test(cut.slice(7));
  }
  return fromInit && isBegun(name, text);
}

/** Whether a folder with the name of ours holds only what an `init` puts there. */
function isOwn(folder: string): boolean {
  try {
    return readdirSync(folder, { withFileTypes: true }).every(({ name }) => [OWN, OLD_LOCK, OLD_TRY, PIECE].some((ours) => ours.test(name)) || Object.hasOwn(OURS, name));
  } catch (error) {
    // It went just now, or it is not for us to read.
    return codeOf(error) === 'ENOENT';
  }
}

/** Whether this is the text of a piece or, from an older version, the beginning of it. */
function isBegun(name: string, text: string): boolean {
  if (Object.hasOwn(OURS, name)) return OURS[name]!.startsWith(text);
  if (/^HEAD(?:\.lock)?$/.test(name)) return HEAD.startsWith(text);
  if (/^config(?:\.lock)?$/.test(name)) return CONFIG.test(text);
  return (name === 'store.json' || OLD_TRY.test(name)) && text === '';
}

async function makeStore(dir: string, own: string): Promise<Store> {
  const id = randomUUID();
  // The store often lies inside a code repository. Our `.gitignore` keeps it out of that repository's status.
  for (const [name, text] of Object.entries(OURS)) writeFileSync(join(own, name), text, { mode: name === 'rules.json' ? 0o600 : 0o666 });
  writeFileSync(join(own, 'store.json'), `${JSON.stringify({ format: STORE_FORMAT, id })}\n`);
  await git(own, ['init', '--quiet', '--bare', '--template=', '--initial-branch=main', '--object-format=sha1', '--ref-format=files']);
  for (const name of Object.keys(OURS)) putInPlace(dir, own, name);
  for (const name of FOLDERS) mkdirSync(join(dir, name), { recursive: true, mode: 0o700 });
  for (const name of ['HEAD', 'config']) putInPlace(dir, own, name);
  await takeAway(dir, own);
  if (!putInPlace(dir, own, 'store.json')) throw isThere();
  return { dir, id };
}

/** Puts a whole file into its place. False when one is there already. */
function putInPlace(dir: string, own: string, name: string): boolean {
  const [from, to] = [join(own, name), join(dir, name)];
  const now = read(to);
  if (now !== null && now === read(from)) return false;
  // After the look: whoever has a finished store can take a piece out of it, or be writing one anew just now.
  if (isMade(dir)) throw isThere();
  if (now === null) {
    try {
      linkSync(from, to);
      return true;
    } catch (error) {
      if (codeOf(error) === 'EEXIST') return false;
      // A file system without hard links. Moving would replace a file, but once a store is made we have none left to move.
      // The link is for a network drive, where a look can show what was there a second ago.
    }
  } else if (now === undefined || !isBegun(name, now)) throw isFull();
  renameSync(from, to);
  return true;
}

/** Moves what other ones have here into our own folder, until a look finds nothing more. */
async function takeAway(dir: string, own: string): Promise<void> {
  let fault: unknown;
  for (let tries = 0; tries < 100; tries++) {
    const others = readdirSync(dir, { withFileTypes: true }).filter((entry) => join(dir, entry.name) !== own && (OWN.test(entry.name) || OLD_LOCK.test(entry.name) || OLD_TRY.test(entry.name) || /^(?:HEAD|config)\.lock$/.test(entry.name)) && isLeft(dir, entry, true));
    // After the look: git uses such locks in a finished store too, and then this says so.
    if (isMade(dir)) throw isThere();
    if (others.length === 0) return;
    for (const { name } of others) {
      try {
        renameSync(join(dir, name), join(own, name));
      } catch (error) {
        if (!isStillOurs(own)) throw error;
        fault = error;
        // Windows moves no folder in which a program is at work.
        if (codeOf(error) !== 'ENOENT') await wait(50);
      }
    }
  }
  throw fault;
}
