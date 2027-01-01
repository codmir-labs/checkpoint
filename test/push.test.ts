import assert from 'node:assert/strict';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { TEXT_BYTES } from '../src/git/objects.ts';
import { addRemote, fetchFrom, log, merge, openStore, pull, push, save, startBranch, takeBack, verify, type Item, type PushOptions, type Store } from '../src/index.ts';
import { cli, draft, folder, refusal, run, task, verified } from './help.ts';
import { keyFile, smallServer, type SmallServer } from './small-server.ts';
import { endAt, key, longStore, makeChain, own, putSent, quick, remake, saveMany, storeAt, tip } from './two-computers.ts';

const root = fileURLToPath(new URL('../..', import.meta.url));

/** Each request keeps the rules by itself: the server would refuse it otherwise. This looks at the ends once more. */
async function assertOneAfterTheOther(store: Store, server: SmallServer): Promise<void> {
  const ends = new Map<string, string | null>();
  for (const { line, from, to, checkpoints } of server.pushes()) {
    assert.equal(from, ends.get(line) ?? null);
    if (from !== null) assert.equal((await run('git', ['-C', store.dir, 'merge-base', '--is-ancestor', from, to])).code, 0);
    assert.ok(checkpoints.length <= 50);
    ends.set(line, to);
  }
}

test('push sends what the server lacks, says so before, and the next one sends only what is new', async () => {
  const server = await smallServer(key);
  const store = await storeAt(server);
  const [first, second] = await saveMany(store, 2);
  const said: unknown[] = [];
  const tell: PushOptions['tell'] = (about) => said.push([about, server.pushes().length]);
  const sent = await push(store, { ...quick, tell });
  assert.deepEqual(sent, { result: 'sent', remote: 'home', branch: 'main', whose: 'own', checkpoints: 2, side_lines: [], no_text: [] });
  assert.deepEqual(said, [[{ remote: 'home', address: server.address, branch: 'main', whose: 'own', checkpoints: 2 }, 0]]);
  assert.deepEqual([...own(server).all.keys()], [first, second]);
  const [third] = await saveMany(store, 1, 'later');
  assert.equal((await push(store, { ...quick, dryRun: true })).checkpoints, 1);
  assert.equal(server.pushes().length, 1);
  assert.equal((await push(store, quick)).checkpoints, 1);
  assert.deepEqual([server.pushes()[1]!.from, server.pushes()[1]!.to, server.pushes()[1]!.checkpoints.length], [second, third, 1]);
  assert.equal((await push(store, quick)).result, 'nothing to send');
  assert.equal(server.pushes().length, 2);
  // Only the owner's place has it.
  assert.equal(own(server, 'shared').all.size, 0);
  const other = await push(store, { ...quick, shared: true });
  assert.deepEqual([other.whose, other.checkpoints, own(server, 'shared').all.size], ['shared', 3, 3]);
  assert.equal((await verify(store)).ok, true);
});

test('the sentence before a push names the count, the place and who can read it there', async () => {
  const server = await smallServer(key);
  const store = await storeAt(server);
  const at = ['--store', store.dir];
  assert.deepEqual(await cli(['push', ...at]), { code: 0, out: 'home has all of main already.\n', err: '' });
  await saveMany(store, 3);
  const before = `3 checkpoints of main go to home (${server.address}). Only you can read them there.\n`;
  assert.deepEqual(await cli(['push', '--dry-run', ...at]), { code: 0, out: `${before}Nothing was sent, because of --dry-run.\n`, err: '' });
  assert.deepEqual(await cli(['push', 'home', ...at]), { code: 0, out: `${before}Sent 3 checkpoints.\n`, err: '' });
  const shared = await cli(['push', '--shared', '--json', ...at]);
  assert.equal(shared.err, before.replace('Only you', 'Everybody in the project'));
  assert.deepEqual(JSON.parse(shared.out), { result: 'sent', remote: 'home', branch: 'main', whose: 'shared', checkpoints: 3, side_lines: [], no_text: [] });
  assert.equal((await cli(['push', '--branch', 'mail', ...at])).code, 1);
});

test('a record stays on the computer, and only its seal and the number of its rows go', async () => {
  const server = await smallServer(key);
  const store = await storeAt(server);
  const record = [{ n: 0, time: '2026-01-05T09:00:00Z', kind: 'asked', text: 'Which mug is the blue one?' }];
  const { id } = await save(store, draft('First', [task('a')]), { record });
  await save(store, draft('Second', [task('b')]), { changes: true });
  assert.deepEqual(readdirSync(join(store.dir, 'records')), [`${id}.jsonl`]);
  const { out } = await cli(['push', '--store', store.dir]);
  const salt = readFileSync(join(store.dir, 'salts', id), 'utf8').trim();
  const sent = JSON.parse(own(server).all.get(id)!.files['checkpoint.json']);
  assert.deepEqual([Object.keys(sent.record), sent.record.rows], [['rows', 'seal'], 1]);
  const wire = server.seen.map((seen) => JSON.stringify(seen)).join('\n').replaceAll('recorded', '').replaceAll('Recorded', '').replace(/\\+"record\\+": \{\\+n +\\+"rows\\+": 1,\\+n +\\+"seal\\+": \\+"[0-9a-f]{64}\\+"/, '');
  assert.ok(!wire.includes(salt));
  for (const text of [wire, out]) assert.doesNotMatch(text, /mug|record|asked/i);
  assert.equal(own(server).all.size, 2);
});

test('nothing in a request names the computer, the store or the person', async () => {
  const server = await smallServer(key);
  const store = await storeAt(server);
  await saveMany(store, 1);
  await push(store, quick);
  for (const { headers, body } of server.seen) {
    const names = Object.keys(headers).toSorted();
    assert.deepEqual(names.filter((name) => !['accept', 'accept-encoding', 'accept-language', 'authorization', 'connection', 'content-length', 'content-type', 'host', 'sec-fetch-mode', 'user-agent'].includes(name)), []);
    assert.equal(headers['user-agent'], 'checkpoint');
    for (const text of [store.id, store.dir]) assert.ok(!body.includes(text) && !JSON.stringify(headers).includes(text));
  }
});

test('300 checkpoints go in six requests, one after the other', async () => {
  const server = await smallServer(key);
  const { store, ids } = await longStore(server, 300);
  const sent = await push(store, quick);
  assert.deepEqual([sent.result, sent.checkpoints], ['sent', 300]);
  assert.deepEqual(server.pushes().map(({ checkpoints }) => checkpoints.length), [50, 50, 50, 50, 50, 50]);
  await assertOneAfterTheOther(store, server);
  assert.equal(endAt(server), await tip(store));
  // Another computer gets all of it, over two pages of the list.
  const other = await storeAt(server);
  const pulled = await pull(other, quick);
  assert.deepEqual([pulled.result, pulled.new_here, pulled.fetched.checkpoints], ['moved', 300, 300]);
  assert.deepEqual((await log(other)).map(({ id }) => id), ids.toReversed());
  assert.deepEqual(await verified(other), { ok: true, checkpoints: 300, problems: [], without_event: 0 });
});

test('a request has at most 4 MB, so large checkpoints go in more of them', async () => {
  const server = await smallServer(key);
  const store = await storeAt(server);
  // A memory of 1,300 items is about 700 KB, so five of these checkpoints fill a request.
  const items = Array.from({ length: 1300 }, (_, n) => task(`t-${n}`, `${n} ${'tea '.repeat(110)}`.trim()));
  await save(store, draft('Many', items));
  await saveMany(store, 7);
  assert.equal((await push(store, quick)).checkpoints, 8);
  const sizes = server.seen.filter(({ method }) => method === 'POST').map(({ body }) => Buffer.byteLength(body));
  assert.deepEqual([sizes.length, sizes.every((size) => size <= 4 * 1024 * 1024)], [2, true]);
  await assertOneAfterTheOther(store, server);
});

test('the example day goes over with its two merges, also in small requests', async () => {
  for (const [count, requests, sides] of [[50, 1, 0], [3, 5, 0], [2, 7, 2]] as const) {
    const server = await smallServer(key);
    server.most.count = count;
    const dir = join(folder(), 'store');
    assert.equal((await run(process.execPath, [join(root, 'examples/load.mjs'), dir])).code, 0);
    const store = openStore(dir);
    addRemote(store, 'home', server.address, keyFile(folder(), key));
    const sent = await push(store, quick);
    assert.deepEqual([sent.result, sent.checkpoints], ['sent', 12]);
    const taken = server.pushes().filter(({ checkpoints }) => checkpoints.length <= count);
    assert.deepEqual([taken.length, sent.side_lines.length], [requests, sides], `${count} in one request`);
    assert.equal(endAt(server), await tip(store));
    const other = await storeAt(server);
    assert.equal((await pull(other, quick)).new_here, 12);
    assert.deepEqual((await verify(other)).problems, []);
  }
});

test('two lines that were merged twice go over, and a side that is too long goes first on a line of its own', async () => {
  const server = await smallServer(key);
  const store = await storeAt(server);
  await saveMany(store, 1, 'root');
  await startBranch(store, 'mail');
  for (const round of ['one', 'two']) {
    await saveMany(store, 4, `${round}-mail`, 'mail');
    await saveMany(store, 2, `${round}-main`);
    assert.equal((await merge(store, 'mail')).result, 'merged');
    assert.equal((await merge(store, 'main', { into: 'mail' })).result, 'merged');
  }
  // 1 + 2 * (4 + 2 + 2), without the last merge into mail.
  assert.equal((await push(store, quick)).checkpoints, 16);
  assert.equal(server.pushes().length, 1);
  assert.deepEqual([(await push(store, { ...quick, branch: 'mail' })).checkpoints, endAt(server, 'mail')], [1, await tip(store, 'mail')]);

  const small = await smallServer(key);
  small.most.count = 3;
  addRemote(store, 'small', small.address, keyFile(folder(), key));
  const sent = await push(store, { ...quick, remote: 'small' });
  assert.deepEqual([sent.checkpoints, sent.side_lines.length], [16, 2]);
  assert.equal(endAt(small), await tip(store));
  // A list that is wrong about such a line says at least that its name is taken.
  const wrong = await smallServer(key);
  wrong.most.count = 3;
  const [side] = sent.side_lines as [string, string];
  wrong.trouble = ({ path }) => (path.startsWith('?') ? { do: 'change', body: (list) => ({ ...list, lines: [...list.lines, { name: side, end: null }] }) } : null);
  addRemote(store, 'wrong', wrong.address, keyFile(folder(), key));
  assert.equal((await push(store, { ...quick, remote: 'wrong' })).side_lines[0], `${side}-2`);
  // What the server refused as too much moved nothing.
  small.seen.splice(0, small.seen.length, ...small.seen.filter(({ method, body }) => method !== 'POST' || (JSON.parse(body) as { checkpoints: unknown[] }).checkpoints.length <= 3));
  await assertOneAfterTheOther(store, small);
  assert.equal((await push(store, { ...quick, remote: 'small', branch: 'mail' })).checkpoints, 1);
  const other = await storeAt(small);
  assert.equal((await pull(other, { ...quick, branch: 'mail' })).result, 'moved');
  assert.deepEqual((await verify(other)).problems, []);
});

test('a branch without a checkpoint of its own gets its line at the server', async () => {
  const server = await smallServer(key);
  const store = await storeAt(server);
  await saveMany(store, 2);
  await push(store, quick);
  await startBranch(store, 'mail');
  const { out } = await cli(['push', '--branch', 'mail', '--store', store.dir]);
  assert.match(out, /^The server has all checkpoints of mail already, and only its line moves at home /);
  assert.equal(endAt(server, 'mail'), await tip(store));
  assert.equal(server.pushes()[1]!.checkpoints.length, 0);
});

test('what the filter of today finds does not leave the computer', async () => {
  const server = await smallServer(key);
  const store = await storeAt(server);
  await saveMany(store, 2);
  await save(store, draft('Third', [task('c', 'Call Blue Heron.')]), { changes: true });
  writeFileSync(join(store.dir, 'rules.json'), '{"rules": [{"name": "client", "words": ["Blue Heron"]}]}');
  const { message } = await refusal(push(store, quick));
  assert.match(message, /^The checkpoint [0-9a-f]{10} does not leave this computer, and nothing was sent\. The filter finds 1 piece in it/);
  assert.doesNotMatch(message, /Heron/);
  assert.equal(server.pushes().length, 0);
  await takeBack(store, 'task:c', { reason: 'It was wrong.' });
  assert.equal((await fetchFrom(store, quick)).lines.length, 0);
});

test('a push of many long texts does not have them in memory all at once', async () => {
  const server = await smallServer(key);
  const store = await storeAt(server);
  // Sound checkpoints, so that each one is looked at. Empty lines are what the filter is done with soonest.
  const state = `${'\n'.repeat(TEXT_BYTES - 1024)}end\n`;
  let parent: string | null = null;
  let items: Item[] = [];
  for (let n = 0; n < 16; n++) {
    const now = remake(makeChain(1, parent, items)[0]!, { 'state.md': `${n}${state}` });
    await putSent(store, [now]);
    parent = now.id;
    items = now.files['items.jsonl'].trim().split('\n').map((line) => JSON.parse(line) as Item);
  }
  const script = `import { openStore, push } from ${JSON.stringify(new URL('../src/index.js', import.meta.url).href)}; const said = await push(openStore(${JSON.stringify(store.dir)})).catch((error) => error.message); console.log(JSON.stringify([said, process.resourceUsage().maxRSS]));`;
  const { code, out, err } = await run(process.execPath, ['--input-type=module', '-e', script]);
  assert.equal(code, 0, err);
  const [said, most] = JSON.parse(out) as [string, number];
  // All of them were looked at, and the first one is too large for the server.
  assert.match(said, /^The checkpoint \S+ "Long 0" takes 128\.1 MB, /);
  // In KB. With all of them in memory it is more than 1,700,000, and it grows with each one.
  assert.ok(most < 1_350_000, `${most}`);
});
