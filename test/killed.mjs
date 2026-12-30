// Real processes that make a store, killed at random moments. Not part of `npm test`, because it takes minutes:
// `node test/killed.mjs one 500` kills one `init` in each of 500 rounds, half of the time with its git and half of the
// time without, and lets the next one come at once. `eight` starts eight at once and kills some of them, `save` lets a
// save begin as soon as there is a store, while others are still at work or were stopped in the middle and go on later. Build first (`npm run pretest`).
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { closeSync, existsSync, mkdtempSync, openSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { openStore, save, verify } from '../build/src/index.js';

const [how, rounds = '100', atOnce = '6'] = process.argv.slice(2);
const cli = fileURLToPath(new URL('../build/src/cli.js', import.meta.url));
const place = mkdtempSync(join(tmpdir(), 'checkpoint-killed-'));
const NAMES = ['.gitignore', 'HEAD', 'config', 'events.jsonl', 'objects', 'refs', 'rules.json', 'store.json'];
const THERE = 'There is a store already.\n';
let words = 0;
const count = {};
const tell = (what) => (count[what] = (count[what] ?? 0) + 1);

// Whatever ends this script takes its processes along, also those that it had stopped: nobody else would ever wake them.
const alive = new Set();
process.on('exit', () => alive.forEach((stop) => stop(true)));
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => process.exit(1));

/** The leader of a group of its own, so that it can be killed with its git or without. */
function init(dir) {
  // Its words go into a file: a pipe can be read too late, and a git that lives on would hold it open.
  const file = join(place, `words-${words++}`);
  const out = openSync(file, 'w');
  const child = spawn(process.execPath, [cli, 'init', dir], { detached: true, stdio: ['ignore', 'ignore', out] });
  closeSync(out);
  const kill = (group, signal = 'SIGKILL') => {
    try {
      process.kill(group ? -child.pid : child.pid, signal);
    } catch {
      // It had ended.
    }
  };
  alive.add(kill);
  const ended = new Promise((resolve) => child.on('exit', (code, signal) => (alive.delete(kill), resolve({ code, signal, err: readFileSync(file, 'utf8') }))));
  return { ended, kill };
}
const storeFile = (dir) => join(dir, 'store.json');
const isMade = (dir) => existsSync(storeFile(dir));
/** What is there when a store is made. A folder of one that was killed after that may lie beside it. */
function look(dir, clean) {
  assert.match(readFileSync(storeFile(dir), 'utf8'), /^\{"format":"checkpoint-store\/0\.1","id":"[0-9a-f-]{36}"\}\n$/);
  const more = readdirSync(dir).filter((name) => !NAMES.includes(name));
  for (const name of more) assert.match(name, /^init\.new\.[0-9a-f-]{36}$/);
  if (clean) assert.deepEqual(more, []);
  if (more.length > 0) tell('a folder of a killed one lies beside a made store');
  assert.deepEqual(NAMES.filter((name) => !existsSync(join(dir, name))), []);
  assert.match(readFileSync(join(dir, 'config'), 'utf8'), /^\[core\]\n\trepositoryformatversion = 0\n[^]*\tbare = true\n/);
}
const draft = (title) => ({ envelope: { title, agent: { name: 'builder', model: 'model-a' } }, state: `${title}. The shop is being built.`, items: [{ id: 'task:tea', text: 'Make tea.', who: 'builder' }] });

const ownFolders = (dir) => {
  try {
    return readdirSync(dir).filter((name) => name.startsWith('init.new.')).length;
  } catch {
    return 0;
  }
};
/** Waits until the work in the folder begins, and then for a moment out of the time that the work takes. */
async function untilWithin(dir, child, before, most) {
  let ended = false;
  child.ended.then(() => (ended = true));
  if (Math.random() < 0.9) while (!ended && ownFolders(dir) <= before) await wait(0);
  const until = performance.now() + Math.random() * most;
  while (!ended && performance.now() < until) await wait(0);
}

async function one(dir) {
  // One to three are killed one after the other, then one is left alone.
  for (let kills = 1 + Math.floor(Math.random() * 3); kills > 0; kills--) {
    const child = init(dir);
    await untilWithin(dir, child, ownFolders(dir), 7);
    const group = Math.random() < 0.5;
    child.kill(group);
    const { signal } = await child.ended;
    if (signal) tell(!existsSync(dir) ? 'killed before the first step' : isMade(dir) ? 'killed with the store made' : readdirSync(dir).length > 0 ? `killed in the middle, ${group ? 'with' : 'without'} its git` : 'killed in an empty folder');
    else tell('too late to kill');
  }
  const was = isMade(dir);
  const { code, err } = await init(dir).ended;
  assert.deepEqual([code, err], was ? [1, THERE] : [0, '']);
  // A git that lived on has had its time.
  const text = readFileSync(storeFile(dir), 'utf8');
  if (Math.random() < 0.2) await wait(30);
  look(dir, false);
  assert.equal(readFileSync(storeFile(dir), 'utf8'), text);
}

async function eight(dir) {
  const all = Array.from({ length: 8 }, () => init(dir));
  const victims = all.filter(() => Math.random() < 0.4);
  await Promise.all(victims.map(async (child) => (await untilWithin(dir, child, Math.floor(Math.random() * 4), 10), child.kill(Math.random() < 0.5))));
  const ends = await Promise.all(all.map(({ ended }) => ended));
  const killed = ends.filter(({ signal }) => signal).length;
  tell(killed === 0 ? 'none killed' : 'some killed');
  const made = ends.filter(({ code }) => code === 0).length;
  const others = ends.filter(({ code, signal }) => code !== 0 && !signal);
  assert.deepEqual([...new Set(others.map(({ code, err }) => `${code} ${err}`))], others.length > 0 ? [`1 ${THERE}`] : []);
  assert.ok(made <= 1 && (made === 1 || killed > 0));
  tell(made === 1 ? 'one made it' : isMade(dir) ? 'the one that made it was killed' : 'nobody made it');
  const was = isMade(dir);
  const { code, err } = await init(dir).ended;
  assert.deepEqual([code, err], was ? [1, THERE] : [0, '']);
  look(dir, killed === 0);
}

async function withSave(dir) {
  // One is stopped somewhere in the middle, and goes on only when the store is in use.
  const slow = Math.random() < 0.6 ? init(dir) : null;
  if (slow) {
    await untilWithin(dir, slow, 0, 6);
    slow.kill(Math.random() < 0.5, 'SIGSTOP');
  }
  const stoppedIn = slow && !isMade(dir) && ownFolders(dir) > 0;
  const all = Array.from({ length: 4 }, () => init(dir));
  let going = all.length;
  for (const { ended } of all) ended.then(() => going--);
  const victim = Math.random() < 0.3 ? all[0] : null;
  const killing = victim && untilWithin(dir, victim, 0, 10).then(() => victim.kill(Math.random() < 0.5));
  while (!isMade(dir)) await wait(0);
  tell(`the save began while ${going > 0 ? 'others were' : 'no other was'} still there`);
  const text = readFileSync(storeFile(dir), 'utf8');
  const store = openStore(dir);
  await save(store, draft('First'));
  const rules = '{"rules": [{"name": "client", "words": ["Blue Heron"]}]}\n';
  writeFileSync(join(dir, 'rules.json'), rules);
  if (slow) {
    slow.kill(true, 'SIGCONT');
    tell(stoppedIn ? 'one was stopped in the middle and went on in a store in use' : 'one was stopped before or behind its work');
  }
  await save(store, { ...draft('Second'), items: [{ id: 'task:tea', text: 'Make green tea.', who: 'builder' }] }, { changes: true });
  await killing;
  for (const { code, err, signal } of await Promise.all([...all, ...(slow ? [slow] : [])].map(({ ended }) => ended))) assert.ok(signal || code === 0 || (code === 1 && err === THERE), `It ended with ${code} and said ${JSON.stringify(err)}.`);
  const { ok, checkpoints } = await verify(store);
  assert.deepEqual([ok, checkpoints, readFileSync(storeFile(dir), 'utf8'), readFileSync(join(dir, 'rules.json'), 'utf8')], [true, 2, text, rules]);
  assert.equal(readFileSync(join(dir, 'events.jsonl'), 'utf8').trim().split('\n').length, 2);
  look(dir, victim === null);
}

const does = { one, eight, save: withSave }[how];
if (!does) throw new Error('Say one, eight or save, and how many rounds.');
let next = 0;
const from = performance.now();
try {
  await Promise.all(Array.from({ length: Number(atOnce) }, async () => {
    while (next < Number(rounds)) {
      const dir = join(place, `${next++}`);
      try {
        await does(dir);
      } catch (error) {
        console.log(`In ${dir}: ${existsSync(dir) ? readdirSync(dir).join(' ') : 'no folder'}`);
        throw error;
      }
      rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
    }
  }));
  console.log(`${how}: ${rounds} rounds in ${Math.round((performance.now() - from) / 1000)} s. Every rule held.`);
  for (const [what, times] of Object.entries(count).toSorted()) console.log(`  ${String(times).padStart(6)}  ${what}`);
} finally {
  if (!process.exitCode) rmSync(place, { recursive: true, force: true, maxRetries: 5 });
}
