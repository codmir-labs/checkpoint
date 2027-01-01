import { constants } from 'node:buffer';
import { spawn } from 'node:child_process';
import { devNull } from 'node:os';
import { CheckpointError } from '../errors.ts';

export interface Result {
  code: number;
  out: Buffer;
  err: string;
}

/** Only what git needs to start. Nothing of the user's own git settings, hooks or signing gets through. */
function cleanEnv(dir: string, extra: Record<string, string>): Record<string, string> {
  const env: Record<string, string> = {
    GIT_DIR: dir,
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: devNull,
    GIT_CONFIG_SYSTEM: devNull,
    GIT_NO_REPLACE_OBJECTS: '1',
    GIT_TERMINAL_PROMPT: '0',
    // A store can come from another computer. What it lacks is missing, and git does not get it from a place that the store names.
    GIT_NO_LAZY_FETCH: '1',
    GIT_ALLOW_PROTOCOL: '',
    LC_ALL: 'C',
    TZ: 'UTC',
    ...extra,
  };
  for (const name of ['PATH', 'SystemRoot', 'TMPDIR', 'TEMP']) {
    const value = process.env[name];
    if (value !== undefined) env[name] = value;
  }
  return env;
}

// These go before what the config of the store says.
const settings = [
  // Nothing that starts another program: hooks, a watcher of files, a check or a making of signatures, a clean-up, a pager.
  `core.hooksPath=${devNull}`,
  'core.fsmonitor=false',
  'log.showSignature=false',
  'commit.gpgSign=false',
  'maintenance.auto=false',
  'gc.auto=0',
  'core.pager=cat',
  // What was reported as saved is still there after the computer went down.
  'core.fsync=committed,loose-object,reference',
  'core.fsyncMethod=fsync',
  'core.filesRefLockTimeout=1000',
  'core.packedRefsTimeout=1000',
  // With it git asks of each full id whether a branch is named like it, and opens the file of that name in the store.
  'core.warnAmbiguousRefs=false',
  // The form knows no other letters.
  'i18n.commitEncoding=UTF-8',
  'core.quotePath=true',
  // While it packs, git looks into this file for what it must not make smaller.
  `core.attributesFile=${devNull}`,
].flatMap((setting) => ['-c', setting]);

/** The oldest git that knows all that is used here: `init --ref-format`, and to fetch nothing that a store lacks. */
const OLDEST = [2, 45] as const;
const looked = new Map<string | undefined, Promise<void>>();

/** Asks git for its version, once for each PATH. An old one would fail somewhere later, with words that help nobody. */
export function checkGit(): Promise<void> {
  const path = process.env['PATH'];
  let look = looked.get(path);
  if (!look) {
    look = start(undefined, ['--version'], '', {}).then(({ out }) => {
      const [, version, major, minor] = /^git version ((\d+)\.(\d+)[\w.]*)/.exec(out.toString('utf8')) ?? [];
      // One that does not say its version is asked for its work.
      if (version === undefined || Number(major) > OLDEST[0] || (Number(major) === OLDEST[0] && Number(minor) >= OLDEST[1])) return;
      throw new CheckpointError('GIT', `Checkpoint needs git ${OLDEST.join('.')} or newer, and git ${version} is here.`);
    });
    looked.set(path, look);
    // Somebody can install a newer one while a program runs.
    look.catch(() => looked.delete(path));
  }
  return look;
}

/** Runs git with a list of arguments, never through a shell. */
export async function tryGit(dir: string, args: string[], input?: string | Buffer, env: Record<string, string> = {}): Promise<Result> {
  await checkGit();
  return start(dir, [...settings, ...args], input, env);
}

function start(dir: string | undefined, args: string[], input: string | Buffer | undefined, env: Record<string, string>): Promise<Result> {
  return new Promise((resolve, reject) => {
    const child = spawn('git', args, { cwd: dir, env: cleanEnv(dir ?? devNull, env), stdio: ['pipe', 'pipe', 'pipe'] });
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    let bytes = 0;
    child.stdout.on('data', (chunk: Buffer) => {
      bytes += chunk.length;
      if (bytes <= constants.MAX_STRING_LENGTH) return void out.push(chunk);
      // Objects are asked for in portions, so these are the messages of a history.
      child.kill();
      reject(new CheckpointError('STORE', 'The messages of this history come to more than 512 MB, and no more are read at once. `checkpoint verify` names one that is too long by itself, and `checkpoint log --limit <n>` reads only the newest.'));
    });
    child.stderr.on('data', (chunk: Buffer) => err.push(chunk));
    child.on('error', () => reject(new CheckpointError('GIT', 'git could not be started. Is it installed?')));
    // git may stop reading early. Its exit code says what happened.
    child.stdin.on('error', () => {});
    child.on('close', (code) => resolve({ code: code ?? 1, out: Buffer.concat(out), err: Buffer.concat(err).toString('utf8').trim() }));
    child.stdin.end(input);
  });
}

export async function git(dir: string, args: string[], input?: string | Buffer, env?: Record<string, string>): Promise<Buffer> {
  const result = await tryGit(dir, args, input, env);
  if (result.code !== 0) throw new CheckpointError('GIT', `git ${args[args[0] === '-c' ? 2 : 0]} failed: ${result.err.split('\n')[0] || `code ${result.code}`}`);
  return result.out;
}

export async function gitText(dir: string, args: string[], input?: string | Buffer, env?: Record<string, string>): Promise<string> {
  return (await git(dir, args, input, env)).toString('utf8').trim();
}

/** The rows of `git log -z` with `%x00` between the fields. Every other letter can stand in a message, also one that seems to end it. */
export function readRows(out: Buffer, fields: number): string[][] {
  const all = out.toString('utf8').split('\0');
  return Array.from({ length: Math.floor(all.length / fields) }, (_, row) => all.slice(row * fields, (row + 1) * fields));
}
