import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after } from 'node:test';
import { fileURLToPath } from 'node:url';
import { initStore, type Draft, type DraftItem, type Store } from '../src/index.ts';
import { tryGit } from '../src/git/run.ts';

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
