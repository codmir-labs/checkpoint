import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { after, describe, test } from 'node:test';
import { initStore, openStore, save, verify } from '../src/index.ts';
import { cli, cliFile, draft, folder, refusal, run, task } from './help.ts';

interface Lock {
  id: string;
  host: string;
  pid: number;
  start?: string;
  empty: boolean;
}
const knowsStart = ['linux', 'darwin'].includes(process.platform);
const claimFile = new URL('../src/git/claim.js', import.meta.url).href;
const code = (steps: string): string[] => ['--input-type=module', '-e', `import { claimFolder, giveBack, sayEmpty } from '${claimFile}'; const dir = process.argv[1]; ${steps}`];

/** The lock of a real process that was killed while it held it. */
async function deadLock(more: Partial<Lock> = {}): Promise<Lock> {
  const dir = folder();
  await run(process.execPath, [...code("claimFolder(dir); sayEmpty(dir); process.kill(process.pid, 'SIGKILL');"), dir]);
  return { ...(JSON.parse(readFileSync(join(dir, 'init.lock'), 'utf8')) as Lock), ...more };
}

const running: ChildProcess[] = [];
after(() => running.forEach((child) => child.kill('SIGKILL')));
/** A real process that goes on until the end of the tests, after it has done its steps. */
function living(steps = '', dir = ''): Promise<number> {
  const child = spawn(process.execPath, [...code(`${steps}; setInterval(() => {}, 60_000); console.log('ready');`), dir], { stdio: ['ignore', 'pipe', 'inherit'] });
  running.push(child);
  return new Promise((resolve, reject) => {
    child.stdout!.once('data', () => resolve(child.pid!));
    child.once('close', () => reject(new Error('It ended too early.')));
  });
}

type Files = Record<string, string | Lock>;
const HALF: Files = { HEAD: 'ref: refs/heads/main\n', 'config.lock': '', '.gitignore': '*\n', 'rules.json': '', 'objects/pack/': '', 'refs/heads/': '' };
/** Builds the state that a kill leaves. The files are a minute old. */
function left(files: Files): string {
  const dir = folder();
  const past = new Date(Date.now() - 60_000);
  for (const [name, words] of Object.entries(files)) {
    mkdirSync(name.endsWith('/') ? join(dir, name) : dirname(join(dir, name)), { recursive: true });
    if (name.endsWith('/')) continue;
    writeFileSync(join(dir, name), typeof words === 'string' ? words : JSON.stringify(words));
    utimesSync(join(dir, name), past, past);
  }
  return dir;
}
const locks = (dir: string): string[] => readdirSync(dir).filter((name) => name.startsWith('init.lock'));
const own = ({ host, pid, start }: Lock): string => `init.lock.new.${host}.${pid}.${start ?? ''}.${randomUUID()}`;

/** What a process does first, so that it stops at a step or finds a file system that can do less. */
const before = (steps: string): string[] => ['--import', `data:text/javascript,${encodeURIComponent(`import fs from 'node:fs'; import { syncBuiltinESMExports } from 'node:module';
const until = (done) => { while (!done()) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5); }; ${steps}; syncBuiltinESMExports();`)}`];
const NO_LINKS = "fs.linkSync = () => { throw Object.assign(new Error('Not here.'), { code: 'EPERM' }); }";

async function makes(dir: string, what: string): Promise<void> {
  const { code: ended, err } = await cli(['init', dir]);
  assert.deepEqual([ended, err, locks(dir)], [0, '', []], what);
  assert.equal((await verify(openStore(dir))).ok, true, what);
}
async function refuses(dir: string, what: string): Promise<string> {
  const before = locks(dir).map((name) => [name, readFileSync(join(dir, name), 'utf8')]);
  const { code: why, message } = await refusal(initStore(dir));
  assert.equal(why, 'BUSY', what);
  assert.deepEqual(locks(dir).map((name) => [name, readFileSync(join(dir, name), 'utf8')]), before, what);
  return message;
}

// Side by side, because every refusal waits for five seconds.
describe('the lock of init', { concurrency: true }, () => {
  test('case 1: the number of a dead maker belongs to a living foreign process by now', { skip: !knowsStart }, async () => {
    const pid = await living();
    await makes(left({ ...HALF, 'init.lock': await deadLock({ pid }) }), 'the lock');
    process.kill(pid, 0);
    const { start, ...old } = await deadLock({ pid });
    assert.match(start!, /^\d+-[0-9a-f]{16}$/);
    // Another space of processes has other ones under the same numbers.
    const elsewhere = { ...old, start: start!.replace(/^\d+/, '7') };
    await Promise.all([
      refuses(left({ 'init.lock': old }), 'a lock of 0.1.2 does not say when its maker started'),
      refuses(left({ 'init.lock': elsewhere }), 'another space'),
    ]);
  });

  test('a living maker is respected, also a slow one and one whose name has brackets and spaces', async () => {
    await Promise.all(['', "process.title = 'a) b (c 1 2';"].map(async (title) => {
      const dir = folder();
      await living(`claimFolder(dir); sayEmpty(dir); ${title}`, dir);
      const past = new Date(Date.now() - 60_000);
      utimesSync(join(dir, 'init.lock'), past, past);
      await refuses(dir, title);
    }));
  });

  test('case 2: an empty or cut lock is taken over when it is old, a young one and foreign words are not', async () => {
    const whole = JSON.stringify(await deadLock());
    for (const text of ['', '{"i', whole.slice(0, 30), whole.slice(0, -1), '\0\0\0']) await makes(left({ 'init.lock': text }), JSON.stringify(text));
    const young = left({ 'init.lock': '' });
    // Ahead of the clock, so that it stays young for as long as an init waits.
    utimesSync(join(young, 'init.lock'), new Date(Date.now() + 60_000), new Date(Date.now() + 60_000));
    await Promise.all([refuses(young, 'young'), refuses(left({ 'init.lock': 'Mine.\n' }), 'foreign words')]);
  });

  test('case 2: a process that is killed while it writes the lock leaves no half lock', { skip: process.platform === 'win32' }, async () => {
    // The system kills it at the first byte that it writes into a file.
    const limited = (args: string[]): ReturnType<typeof run> => run('sh', ['-c', 'ulimit -c 0; ulimit -f 0; exec "$@"', 'sh', process.execPath, ...args]);
    const dir = folder();
    assert.notEqual((await limited([cliFile, 'init', dir])).code, 0);
    assert.equal(locks(dir).length, 1);
    assert.match(locks(dir)[0]!, /^init\.lock\.new\./);
    await makes(dir, 'while the first one was written');
    const lock = await deadLock({ empty: false });
    const second = left({ 'init.lock': lock });
    assert.notEqual((await limited([...code('sayEmpty(dir);'), second])).code, 0);
    assert.deepEqual(JSON.parse(readFileSync(join(second, 'init.lock'), 'utf8')), lock);
    await makes(second, 'while the second one was written');
  });

  test('case 3: a dead lock whose taker is dead too is taken over, and a living taker is respected', async () => {
    const [lock, taker] = [await deadLock(), await deadLock()];
    const turn = `init.lock.${lock.id}`;
    await makes(left({ ...HALF, 'init.lock': lock, [turn]: taker }), 'a dead taker');
    const dir = left({ 'init.lock': lock });
    const pid = await living(`const { writeFileSync, renameSync } = await import('node:fs'); claimFolder(dir + '/other'); renameSync(dir + '/other/init.lock', dir + '/${turn}');`, (mkdirSync(join(dir, 'other')), dir));
    await refuses(dir, 'a living taker');
    process.kill(pid, 'SIGKILL');
    rmSync(join(dir, 'other'), { recursive: true });
    await makes(dir, 'after it was killed');
  });

  test('what a kill leaves at each step of making and of taking over, built on disk because the code has no door to stop at', async () => {
    const [lock, taker, third] = [await deadLock(), await deadLock(), await deadLock()];
    const early = { ...lock, empty: false };
    const turn = `init.lock.${lock.id}`;
    const states: Record<string, Files> = {
      'making: its own file is empty': { [own(lock)]: '' },
      'making: its own file is whole': { [own(lock)]: early },
      'making: the lock is there and its own file too': { [own(lock)]: early, 'init.lock': early },
      'making: the lock does not say yet that the folder was empty': { 'init.lock': early },
      'making: it is about to say so': { 'init.lock': early, [own(lock)]: lock },
      'making: git has begun': { 'init.lock': lock, 'HEAD.lock': '', 'refs/': '' },
      'making: our files are half there': { 'init.lock': lock, ...HALF },
      'taking over: its own file is empty': { 'init.lock': lock, ...HALF, [own(taker)]: '' },
      'taking over: the turn is there and its own file too': { 'init.lock': lock, ...HALF, [own(taker)]: taker, [turn]: taker },
      'taking over: the turn of 0.1.2, still empty': { 'init.lock': lock, ...HALF, [turn]: '' },
      'taking over: somebody was taking over the turn': { 'init.lock': lock, ...HALF, [turn]: taker, [`${turn}.${taker.id}`]: third },
      'taking over: the lock is new, and the old files are there': { 'init.lock': taker, ...HALF },
      'taking over a cut lock: the turn is there': { 'init.lock': '', 'init.lock.cut': taker },
      'too late for a turn: the turn stays alone': { [turn]: taker },
    };
    for (const [what, files] of Object.entries(states)) await makes(left(files), what);
  });

  test('init clears no file of a living maker and none that is not its own', async () => {
    const lock = await deadLock();
    const [dir, other] = [left({ 'init.lock': lock }), folder()];
    await living('claimFolder(dir);', other);
    const alive = JSON.parse(readFileSync(join(other, 'init.lock'), 'utf8')) as Lock;
    const stay: Files = { [own(alive)]: '', [`init.lock.${randomUUID()}`]: alive, [own({ ...lock, host: '0123456789abcdef' })]: '', 'init.lock.notes': 'Mine.', 'init.lock.new.txt': '' };
    for (const [name, words] of Object.entries(stay)) writeFileSync(join(dir, name), typeof words === 'string' ? words : JSON.stringify(words));
    assert.equal((await cli(['init', dir])).code, 0);
    assert.deepEqual(locks(dir).toSorted(), Object.keys(stay).toSorted());
  });

  test('beside other files a lock that says nothing is left alone, and so is everything else', async () => {
    const files: Files = { 'notes.txt': 'Mine.\n', 'init.lock.cut': '', [`init.lock.${randomUUID()}`]: '', [own(await deadLock())]: '' };
    const says: Files[] = [{}, { 'init.lock': '' }, { 'init.lock': '{"id":"' }, { 'init.lock': 'Mine.\n' }, { 'init.lock': await deadLock({ empty: false }) }];
    for (const lock of says) {
      const dir = left({ ...files, ...lock });
      const all = (): string[][] => readdirSync(dir).map((name) => [name, readFileSync(join(dir, name), 'utf8')]);
      const was = all();
      assert.equal((await refusal(initStore(dir))).message, 'The folder for the store is not empty.');
      assert.deepEqual(all(), was);
    }
  });

  test('eight at once in the repository of somebody else: each hears that the folder is not empty, and nothing is touched', async () => {
    const dir = folder();
    await run('git', ['init', '--quiet', '--bare', dir]);
    const was = readdirSync(dir, { recursive: true });
    for (let round = 0; round < 5; round++) {
      const all = await Promise.all(Array.from({ length: 8 }, () => cli(['init', dir])));
      assert.deepEqual(all.map(({ err }) => err), Array.from({ length: 8 }, () => 'The folder for the store is not empty.\n'));
      assert.deepEqual(readdirSync(dir, { recursive: true }), was);
    }
  });

  test('somebody who comes while a store is made is never told that the folder is not empty', async () => {
    // The maker goes on only when the other one has looked, and the other one looks again only when the maker went on.
    const looks: Record<string, [string, string]> = {
      'the lock, then the folder': ["fs.existsSync(dir + '.seen')", "const read = fs.readFileSync; fs.readFileSync = (file, how) => { const text = read(file, how); if (`${file}` === dir + '/init.lock' && !seen) { seen = true; fs.writeFileSync(dir + '.seen', ''); until(() => fs.existsSync(dir + '/HEAD')); } return text; }"],
      'the folder, then the lock': ['true', "const list = fs.readdirSync; fs.readdirSync = (path, how) => { const names = list(path, how); if (names.includes('HEAD') && !seen) { seen = true; fs.writeFileSync(dir + '.seen', ''); until(() => !fs.existsSync(dir + '/init.lock')); } return names; }"],
    };
    await Promise.all(Object.entries(looks).map(async ([what, [first, look]]) => {
      const dir = join(folder(), 'store');
      mkdirSync(dir);
      const steps = `const { existsSync, writeFileSync } = await import('node:fs'); const fs = { existsSync }; const until = (done) => new Promise((ok) => { const again = () => (done() ? ok() : setTimeout(again, 5)); again(); });
        claimFolder(dir); setTimeout(async () => { await until(() => ${first}); sayEmpty(dir); writeFileSync(dir + '/HEAD', 'ref: refs/heads/main\\n'); await until(() => existsSync(dir + '.seen')); await new Promise((ok) => setTimeout(ok, 100)); writeFileSync(dir + '/store.json', '{}'); giveBack(dir); })`;
      await living(steps, dir);
      const ran = await run(process.execPath, [...before(`const dir = ${JSON.stringify(dir)}; let seen = false; ${look}`), cliFile, 'init', dir]);
      assert.deepEqual([ran.code, ran.err], [1, 'There is a store already.\n'], what);
    }));
  });

  test('what somebody puts there while a lock that says nothing is taken over stays, also when it looks like ours', async () => {
    const dir = left({ 'init.lock': await deadLock({ empty: false }) });
    // The first time it looks at the lock because it did not get it, the second time to take it over.
    const steps = `let looks = 0; const read = fs.readFileSync; fs.readFileSync = (file, how) => { const text = read(file, how); if (\`\${file}\`.endsWith('init.lock') && ++looks === 2) { fs.writeFileSync(${JSON.stringify(join(dir, 'HEAD'))}, 'ref: refs/heads/main\\n'); } return text; }`;
    const ran = await run(process.execPath, [...before(steps), cliFile, 'init', dir]);
    assert.deepEqual([ran.code, ran.err, readdirSync(dir)], [1, 'The folder for the store is not empty.\n', ['HEAD']]);
  });

  test('whoever takes over says too that the folder was empty: killed right after it, the next init goes on', async () => {
    const dir = left({ ...HALF, 'init.lock': await deadLock() });
    const ran = await run(process.execPath, [...before("const remove = fs.rmSync; fs.rmSync = (path, how) => (`${path}`.endsWith('HEAD') ? process.kill(process.pid, 'SIGKILL') : remove(path, how))"), cliFile, 'init', dir]);
    assert.notEqual(ran.code, 0);
    assert.ok(existsSync(join(dir, 'HEAD')));
    await makes(dir, 'after the taker was killed');
  });

  test('the refusal names the files that are there: without them the next init makes a store', async () => {
    const lock = await deadLock({ host: '0123456789abcdef' });
    const all: Files = { ...HALF, 'HEAD.lock': '', config: '[core]\n', 'events.jsonl': '', 'init.lock': lock, [`init.lock.${lock.id}`]: lock, [own(lock)]: '', 'init.lock.cut': '' };
    const names = (message: string): string[] => [.../^Another `checkpoint init` began in this folder and did not finish\. If none is running, delete what it left there: (.+)\.$/.exec(message)![1]!.matchAll(/"([^"]+)"/g)].map(([, name]) => name!);
    await Promise.all([
      (async () => {
        const dir = left(all);
        const named = names(await refuses(dir, 'all files'));
        assert.deepEqual(named.toSorted(), readdirSync(dir).toSorted());
        for (const name of named) rmSync(join(dir, name), { recursive: true });
        await makes(dir, 'after the message was followed');
      })(),
      (async () => {
        // What somebody else has there under such a name is not named.
        const dir = left({ 'init.lock': lock, config: 'Mine.\n', 'objects/vase.txt': 'Mine.\n', 'init.lock.notes': 'Mine.\n' });
        assert.deepEqual(names(await refuses(dir, 'foreign files')), ['init.lock']);
        assert.ok(existsSync(join(dir, 'objects/vase.txt')));
      })(),
    ]);
  });

  test('eight at once in an empty folder, on a file system without hard links, and on each of the three left-behind states: one makes the store and none destroys it', async () => {
    const [lock, taker, pid] = [await deadLock(), await deadLock(), await living()];
    const states: Record<string, Files> = {
      'nothing is there': {},
      'no hard links': {},
      'the number belongs to another': { ...HALF, 'init.lock': knowsStart ? { ...lock, pid } : lock },
      'the lock is empty': { 'init.lock': '' },
      'the taker is dead': { ...HALF, 'init.lock': lock, [`init.lock.${lock.id}`]: taker, [own(taker)]: taker },
    };
    for (let round = 0; round < 20; round++) {
      for (const [what, files] of Object.entries(states)) {
        const dir = left(files);
        const all = await Promise.all(Array.from({ length: 8 }, async () => {
          const ran = await run(process.execPath, [...(what === 'no hard links' ? before(NO_LINKS) : []), cliFile, 'init', dir]);
          // Whoever made it uses it at once. A second one would empty it.
          if (ran.code === 0) await save(openStore(dir), draft('First', [task('tea')]));
          return `${ran.code} ${ran.err}`;
        }));
        assert.deepEqual(all.toSorted(), ['0 ', ...Array.from({ length: 7 }, () => '1 There is a store already.\n')], what);
        assert.deepEqual([locks(dir), (await verify(openStore(dir))).checkpoints], [[], 1], what);
      }
    }
  });
});
