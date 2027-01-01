// A long memory against a server that lets a key ask only so often. Not part of `npm test`:
// `node test/limited-server.mjs 1100` pushes so many checkpoints in one call and brings them to an empty store in one more,
// with 120 reads and 30 pushes a minute, where a minute lasts one second. `1100 4000` makes it four, so that the pushes
// meet the limit as well. Build first (`npm run pretest`).
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { addRemote, initStore, resolveRef, verify } from '../build/src/index.js';
import { keyFile, madeUpKey, SmallServer } from '../build/test/small-server.js';
import { putChain } from '../build/test/two-computers.js';

const [count, minuteMs] = [Number(process.argv[2] ?? 1100), Number(process.argv[3] ?? 1000)];
const cli = fileURLToPath(new URL('../build/src/cli.js', import.meta.url));
const place = mkdtempSync(join(tmpdir(), 'checkpoint-limited-'));
const key = madeUpKey();
const file = keyFile(place, key);
const server = await new SmallServer([key]).start();

const run = (...args) => new Promise((resolve) => {
  const child = spawn(process.execPath, [cli, ...args], { stdio: ['ignore', 'pipe', 'pipe'] });
  let [out, err] = ['', ''];
  child.stdout.on('data', (part) => (out += part));
  child.stderr.on('data', (part) => (err += part));
  child.on('close', (code) => resolve({ code, out, err }));
});
async function once(what, store, says) {
  const [asked, refused, from] = [server.seen.length, server.refused, performance.now()];
  const { code, out, err } = await run(what, '--store', store.dir);
  assert.deepEqual([code, err], [0, '']);
  assert.match(out, says);
  console.log(`${what}: ${count} checkpoints in one call and ${((performance.now() - from) / 1000).toFixed(1)} s, with ${server.seen.length - asked} requests, of which ${server.refused - refused} met the limit.`);
}

try {
  const [here, there] = [await initStore(join(place, 'here')), await initStore(join(place, 'there'))];
  const ids = await putChain(here, count);
  for (const store of [here, there]) addRemote(store, 'home', server.address, file);
  server.limit = { reads: 120, pushes: 30, minuteMs };
  const number = count.toLocaleString('en');
  await once('push', here, new RegExp(`Sent ${number} checkpoints\\.`));
  await once('pull', there, new RegExp(`^${number} new checkpoints on main\\.`));
  assert.equal(await resolveRef(there, 'main'), ids.at(-1));
  const { records: _, ...found } = await verify(there);
  assert.deepEqual(found, { ok: true, checkpoints: count, problems: [], without_event: 0 });
  assert.equal(readFileSync(join(there.dir, 'events.jsonl'), 'utf8').trim().split('\n').length, count);
  assert.equal(server.place('own', key).all.size, count);
  console.log('Both sides hold the same, and verify is clean.');
} finally {
  server.stop();
  rmSync(place, { recursive: true, force: true, maxRetries: 5 });
}
// The helpers of the tests bring the test runner along, and it would print an empty report.
process.exit(0);
