// Two real processes at once in one store. Not part of `npm test`, which has a few of these rounds in `at-once.test.ts`:
// `node test/at-once.mjs fetch 30` lets two fetches run at the same moment, `save` a fetch beside some saves, and
// `rebuild` a fetch beside `events --rebuild`, again and again until the fetch is done. Afterwards each checkpoint has
// its event, and each event is there once. Build first (`npm run pretest`).
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { addRemote, initStore, push, verify } from '../build/src/index.js';
import { gitText } from '../build/src/git/run.js';
import { keyFile, madeUpKey, SmallServer } from '../build/test/small-server.js';
import { putChain } from '../build/test/two-computers.js';

const cli = fileURLToPath(new URL('../build/src/cli.js', import.meta.url));
const CHECKPOINTS = 60;

function start(args, input = '') {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [cli, ...args], { stdio: ['pipe', 'ignore', 'pipe'] });
    let err = '';
    child.stderr.on('data', (part) => (err += part));
    child.stdin.on('error', () => {});
    child.on('close', (code) => resolve({ code, err }));
    child.stdin.end(input);
  });
}
const good = async (work) => assert.deepEqual(await work, { code: 0, err: '' });

/** Gives how many rounds left an event twice, or a checkpoint without one. */
export async function atOnce(how, rounds, lanes = 3) {
  const place = mkdtempSync(join(tmpdir(), 'checkpoint-at-once-'));
  const key = madeUpKey();
  const file = keyFile(place, key);
  const server = await new SmallServer([key]).start();
  const found = { rounds, twice: 0, missing: 0 };
  try {
    const whole = await initStore(join(place, 'whole'));
    await putChain(whole, CHECKPOINTS);
    addRemote(whole, 'home', server.address, file);
    await push(whole);
    let next = 0;
    const lane = async () => {
      while (next < rounds) {
        const store = await initStore(join(place, `${next++}`));
        addRemote(store, 'home', server.address, file);
        const at = ['--store', store.dir];
        let running = true;
        const fetching = good(start(['fetch', ...at])).finally(() => (running = false));
        const beside = async () => {
          if (how === 'fetch') return good(start(['fetch', ...at]));
          for (let n = 0; running; n++) {
            if (how === 'rebuild') await good(start(['events', '--rebuild', ...at]));
            else await good(start(['save', '--changes', ...at], JSON.stringify({ envelope: { title: `Step ${n}`, agent: { name: 'builder' } }, state: 'The shop is being built.', items: [] })));
          }
        };
        await Promise.all([fetching, beside()]);
        const ids = readFileSync(join(store.dir, 'events.jsonl'), 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line).id);
        const commits = (await gitText(store.dir, ['rev-list', '--branches', '--remotes'])).split('\n');
        if (new Set(ids).size < ids.length) found.twice++;
        if (commits.length < CHECKPOINTS || commits.some((id) => !ids.includes(`${id}:saved`))) found.missing++;
        assert.deepEqual((await verify(store)).problems, []);
        rmSync(store.dir, { recursive: true, force: true, maxRetries: 5 });
      }
    };
    await Promise.all(Array.from({ length: lanes }, lane));
    return found;
  } finally {
    server.stop();
    rmSync(place, { recursive: true, force: true, maxRetries: 5 });
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [how, rounds = '30'] = process.argv.slice(2);
  if (!['fetch', 'save', 'rebuild'].includes(how)) throw new Error('Say fetch, save or rebuild, and how many rounds.');
  const from = performance.now();
  const { twice, missing } = await atOnce(how, Number(rounds));
  console.log(`a fetch beside ${how}: ${rounds} rounds in ${Math.round((performance.now() - from) / 1000)} s. In ${twice} an event was there twice, in ${missing} one was missing.`);
  // The helpers of the tests bring the test runner along, and it would print an empty report.
  process.exit(twice + missing === 0 ? 0 : 1);
}
