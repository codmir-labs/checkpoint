// Real processes that push and fetch, killed with `kill -9` at random moments. Not part of `npm test`:
// `node test/killed-server.mjs push 75` kills one to three pushes in each of 75 rounds, half of the time with their git
// and half of the time without, and lets the next one come at once. Afterwards both sides hold the same and `verify` is
// clean. `fetch` does the same the other way round. 75 rounds end within a minute. Build first (`npm run pretest`).
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { addRemote, initStore, log, merge, openStore, push, removeRemote, resolveRef, save, startBranch, verify } from '../build/src/index.js';
import { gitText } from '../build/src/git/run.js';
import { keyFile, madeUpKey, SmallServer } from '../build/test/small-server.js';
import { putChain } from '../build/test/two-computers.js';

const [how, rounds = '75', atOnce = '4'] = process.argv.slice(2);
if (!['push', 'fetch'].includes(how)) throw new Error('Say push or fetch, and how many rounds.');
const cli = fileURLToPath(new URL('../build/src/cli.js', import.meta.url));
const place = mkdtempSync(join(tmpdir(), 'checkpoint-killed-'));
const key = madeUpKey();
const file = keyFile(place, key);
const count = {};
const tell = (what) => (count[what] = (count[what] ?? 0) + 1);

/** The leader of a group of its own, so that it can be killed with its git or without. */
function start(...args) {
  const child = spawn(process.execPath, [cli, ...args], { detached: true, stdio: ['ignore', 'ignore', 'pipe'] });
  let err = '';
  child.stderr.on('data', (part) => (err += part));
  const ended = new Promise((resolve) => child.on('exit', (code, signal) => resolve({ code, signal, err })));
  const kill = (group) => {
    try {
      process.kill(group ? -child.pid : child.pid, 'SIGKILL');
    } catch {
      // It had ended.
    }
  };
  return { ended, kill };
}

/** 110 checkpoints on main, a side with 15 that does not fit into one request here, and their merge. */
async function template() {
  const store = await initStore(join(place, 'template'));
  await putChain(store, 110);
  await startBranch(store, 'mail', { from: 'main~30' });
  for (let n = 0; n < 15; n++) await save(store, { envelope: { title: `Mail ${n}`, agent: { name: 'builder' } }, state: 'Mails.', items: [{ id: `task:mail-${n}`, text: `Write mail ${n}.`, who: 'builder' }] }, { changes: true, branch: 'mail' });
  assert.equal((await merge(store, 'mail')).result, 'merged');
  return store;
}
const newServer = async () => {
  const server = await new SmallServer([key]).start();
  server.most.count = 12;
  return server;
};
const whole = await template();
const all = (await log(whole)).map(({ id }) => id).toSorted();
const tip = await resolveRef(whole, 'main');
assert.equal(all.length, 126);
const full = await newServer();
addRemote(whole, 'full', full.address, file);
await push(whole);
await removeRemote(whole, 'full');

/** Kills one to three, and gives each one a time out of the length that the whole takes. */
async function killSome(args, look) {
  for (let kills = 1 + Math.floor(Math.random() * 3); kills > 0; kills--) {
    const from = performance.now();
    const child = start(...args);
    await wait(40 + Math.random() * (length - 40));
    const group = Math.random() < 0.5;
    child.kill(group);
    const { signal, code } = await child.ended;
    if (!signal) {
      assert.equal(code, 0);
      length = length * 0.9 + (performance.now() - from) * 0.1;
    }
    tell(signal ? `killed ${group ? 'with' : 'without'} its git, ${await look()}` : 'too late to kill');
  }
}
let length = 0;

async function pushRound(dir) {
  cpSync(whole.dir, dir, { recursive: true });
  const store = openStore(dir);
  const server = await newServer();
  try {
    addRemote(store, 'home', server.address, file);
    const there = server.place('own', key);
    await killSome(['push', '--store', dir], () => (there.all.size === 0 ? 'nothing was there yet' : there.lines.get('main')?.end === tip ? 'all was there' : 'a part was there'));
    const { code, err } = await start('push', '--store', dir).ended;
    assert.deepEqual([code, err], [0, '']);
    assert.deepEqual([...there.all.keys()].toSorted(), all);
    assert.equal(there.lines.get('main').end, tip);
    assert.equal(await resolveRef(store, 'home:main'), tip);
    assert.deepEqual((await verify(store)).problems, []);
  } finally {
    server.stop();
  }
}

async function fetchRound(dir) {
  const store = await initStore(dir);
  addRemote(store, 'home', full.address, file);
  const here = async () => (await gitText(dir, ['cat-file', '--batch-all-objects', '--batch-check=%(objecttype)'])).split('\n').filter((type) => type === 'commit').length;
  await killSome(['fetch', '--store', dir], async () => {
    const commits = await here();
    return commits === 0 ? 'nothing was here yet' : commits === all.length ? 'all was here' : 'a part was here';
  });
  assert.deepEqual((await verify(store)).problems, []);
  const { code, err } = await start('fetch', '--store', dir).ended;
  assert.deepEqual([code, err], [0, '']);
  assert.deepEqual((await start('pull', '--store', dir).ended).code, 0);
  assert.deepEqual((await log(store)).map(({ id }) => id).toSorted(), all);
  assert.equal(await resolveRef(store, 'main'), tip);
  const { records: _, ...found } = await verify(store);
  assert.deepEqual(found, { ok: true, checkpoints: all.length, problems: [], without_event: 0 });
  assert.equal(readFileSync(join(dir, 'events.jsonl'), 'utf8').trim().split('\n').length, all.length);
}

const does = how === 'push' ? pushRound : fetchRound;
const from = performance.now();
let next = 0;
try {
  // How long the whole takes here, with as many others beside it as later.
  const measured = await Promise.all(Array.from({ length: Number(atOnce) }, async (_, n) => {
    const dir = join(place, `first-${n}`);
    const server = how === 'push' ? await newServer() : full;
    if (how === 'push') cpSync(whole.dir, dir, { recursive: true });
    else await initStore(dir);
    addRemote(openStore(dir), 'home', server.address, file);
    const begin = performance.now();
    assert.equal((await start(how, '--store', dir).ended).code, 0);
    if (server !== full) server.stop();
    return performance.now() - begin;
  }));
  length = Math.max(...measured);
  await Promise.all(Array.from({ length: Number(atOnce) }, async () => {
    while (next < Number(rounds)) {
      const dir = join(place, `${next++}`);
      try {
        await does(dir);
      } catch (error) {
        console.log(`In ${dir}: ${readdirSync(dir).join(' ')}`);
        throw error;
      }
      rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
    }
  }));
  console.log(`${how}: ${rounds} rounds in ${Math.round((performance.now() - from) / 1000)} s, one ${how} alone takes ${Math.round(length)} ms. Both sides held the same each time.`);
  for (const [what, times] of Object.entries(count).toSorted()) console.log(`  ${String(times).padStart(6)}  ${what}`);
} finally {
  full.stop();
  rmSync(place, { recursive: true, force: true, maxRetries: 5 });
}
// The helpers of the tests bring the test runner along, and it would print an empty report.
process.exit(0);
