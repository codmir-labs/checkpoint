import { AsyncLocalStorage } from 'node:async_hooks';
import { spawn } from 'node:child_process';
import fs, { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after } from 'node:test';
import { fileURLToPath } from 'node:url';
import { initStore, verify, type Draft, type DraftItem, type Store, type Verified } from '../src/index.ts';
import { tryGit } from '../src/git/run.ts';
import { inTurn } from '../src/turn.ts';

const made: string[] = [];
after(() => made.forEach((dir) => rmSync(dir, { recursive: true, force: true, maxRetries: 3 })));

/** The machines that a public test run borrows are slower and never alone. Three times the limit still notices when the work grows faster than what it is done on. */
export const SLOWER = process.env['CI'] ? 3 : 1;

export function folder(): string {
  const dir = mkdtempSync(join(tmpdir(), 'checkpoint-test-'));
  made.push(dir);
  return dir;
}
export const newStore = (): Promise<Store> => initStore(join(folder(), 'store'));

/** A moment on a made-up day, minutes after nine. */
export const at = (minutes: number): string => new Date(Date.UTC(2026, 0, 5, 9, minutes)).toISOString().replace('.000Z', 'Z');

export function draft(title: string, items: DraftItem[] = [], more: Partial<Draft['envelope']> = {}, state = `${title}. The shop is being built.`): Draft {
  return { envelope: { title, agent: { name: 'builder', model: 'model-a' }, ...more }, state, items };
}
export const task = (name: string, text = `Do ${name}.`, more: Partial<DraftItem> = {}): DraftItem => ({ id: `task:${name}`, text, who: 'builder', ...more });

export interface Ran {
  code: number | null;
  out: string;
  err: string;
}
export const cliFile = fileURLToPath(new URL('../src/cli.js', import.meta.url));

export function run(program: string, args: string[], options: { input?: string; cwd?: string; env?: Record<string, string> } = {}): Promise<Ran> {
  return new Promise((resolve) => {
    const child = spawn(program, args, { cwd: options.cwd ?? tmpdir(), env: { ...process.env, ...options.env } });
    let [out, err] = ['', ''];
    child.stdout.on('data', (chunk) => (out += chunk));
    child.stderr.on('data', (chunk) => (err += chunk));
    child.on('close', (code) => resolve({ code, out, err }));
    // A program may end without reading what it was given.
    child.stdin.on('error', () => {});
    child.stdin.end(options.input ?? '');
  });
}
export const cli = (args: string[], options: Parameters<typeof run>[2] = {}): Promise<Ran> =>
  run(process.execPath, [cliFile, ...args], options);

/** A file `checkpoint` in a folder of its own, for a shell that looks for the command. */
export function program(): string {
  const file = join(folder(), 'checkpoint');
  writeFileSync(file, `#!/bin/sh\nexec "${process.execPath}" "${cliFile}" "$@"\n`, { mode: 0o755 });
  return file;
}

/** Every object of a store as one text, also those that no branch reaches. */
export async function allObjects(store: Store): Promise<string> {
  const { out } = await tryGit(store.dir, ['cat-file', '--batch', '--batch-all-objects']);
  return out.toString('utf8');
}

export async function refusal(work: Promise<unknown> | (() => unknown)): Promise<{ code: string; message: string }> {
  try {
    await (typeof work === 'function' ? work() : work);
  } catch (error) {
    return { code: (error as { code: string }).code, message: (error as Error).message };
  }
  throw new Error('It should have been refused.');
}

/** What `verify` says, without the list of the records. */
export async function verified(store: Store): Promise<Omit<Verified, 'records'>> {
  const { records: _, ...rest } = await verify(store);
  return rest;
}

/** What a process does first, so that it finds a file system that can do less. */
export const before = (steps: string): string[] => ['--import', `data:text/javascript,${encodeURIComponent(`import fs from 'node:fs'; import { syncBuiltinESMExports } from 'node:module'; const no = (code) => { throw Object.assign(new Error('Not here.'), { code }); }; ${steps}; syncBuiltinESMExports();`)}`];
/** The system says that these files belong to another account: a test has only one. */
export const notOurs = (which: string): string =>
  `const { statSync: stat, lstatSync: lstat } = fs; const as = (how) => (path, more) => { const about = how(path, more); if (about && (${which})(String(path))) about.uid += 1; return about; }; fs.statSync = as(stat); fs.lstatSync = as(lstat)`;

/**
 * Holds the turn of a store until each of these has asked for it and did not get it. Only then comes `meanwhile`, and
 * after it they go on. Waiting for a time instead would prove nothing on a slow day: one could come when the turn is free.
 */
export async function behindTheTurn<T>(store: Store, works: (() => Promise<T>)[], meanwhile: () => void = () => {}): Promise<T[]> {
  const who = new AsyncLocalStorage<number>();
  const waiting = new Set<number>();
  const write = fs.writeFileSync;
  let all: Promise<T[]> | undefined;
  try {
    await inTurn(store, async (still) => {
      fs.writeFileSync = ((...args: Parameters<typeof write>) => {
        const one = who.getStore();
        if (one !== undefined && args[0] === join(store.dir, 'events.writing')) waiting.add(one);
        return write(...args);
      }) as typeof write;
      syncBuiltinESMExports();
      let over = false;
      all = Promise.all(works.map((work, index) => who.run(index, work)));
      // Whoever fails is heard of below.
      all.then(() => (over = true), () => (over = true));
      while (waiting.size < works.length) {
        if (over) break;
        await new Promise((resolve) => setTimeout(resolve, 5));
        still();
      }
      if (waiting.size === works.length) meanwhile();
    });
  } finally {
    fs.writeFileSync = write;
    syncBuiltinESMExports();
  }
  const done = await all!;
  if (waiting.size < works.length) throw new Error('Not all of them asked for the turn while it was taken.');
  return done;
}
