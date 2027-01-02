import assert from 'node:assert/strict';
import { chmodSync, existsSync, readdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fetchFrom, pull, push, readEvents, startBranch, verify, type Item, type Store } from '../src/index.ts';
import { gitText, tryGit } from '../src/git/run.ts';
import { LIMITS, openDoor } from '../src/remote/ask.ts';
import { writeEnd } from '../src/remote/ends.ts';
import { storeSent } from '../src/remote/pack.ts';
import { remember } from '../src/remote/remember.ts';
import { readCommit } from '../src/remote/sent.ts';
import { findRemote } from '../src/remote/servers.ts';
import { writeSize } from '../src/remote/size.ts';
import { cli, folder, newStore, refusal, run, verified } from './help.ts';
import { smallServer } from './small-server.ts';
import { key, longStore, makeChain, putOnLine, quick, saveMany, storeAt, tip } from './two-computers.ts';

// Rules that show only at the edge: limits that nobody reaches in a test, faults of a disk, moments between two steps.

const refs = async (store: Store): Promise<string> => (await tryGit(store.dir, ['for-each-ref'])).out.toString();

test('a server cannot ask for any pause it likes', async () => {
  const server = await smallServer(key);
  const { store } = await longStore(server, 1);
  server.trouble = (_, count) => (count === 0 ? { do: 'answer', status: 503, body: { code: 'busy' }, headers: { 'retry-after': '20' } } : null);
  const begin = performance.now();
  assert.equal((await push(store, { limits: { longestPauseMs: 50 } })).result, 'sent');
  assert.ok(performance.now() - begin < 10_000);
  assert.equal(LIMITS.longestPauseMs, 15_000);
});

test('a fetch ends when more came than one call may bring, and the next one goes on', async () => {
  const server = await smallServer(key);
  const { store: writer, ids } = await longStore(server, 30);
  await push(writer, quick);
  const store = await storeAt(server);
  const problem = 'More than 20 KB came in this call, and this line was not whole by then. What came is kept: fetch again if you expect so much.';
  assert.deepEqual((await fetchFrom(store, { limits: { ...quick.limits, fetchBytes: 20_000 } })).lines, [{ line: 'main', end: ids.at(-1), state: 'refused', problem, late: true }]);
  assert.equal(await refs(store), '');
  const { checkpoints, lines } = await fetchFrom(store, quick);
  assert.ok(checkpoints > 0 && checkpoints < 30);
  assert.equal(lines[0]!.end, ids.at(-1));
  assert.equal(LIMITS.fetchBytes, 2 * 1024 ** 3);
  assert.deepEqual([writeSize(4 * 1024 ** 2), writeSize(4 * 1024 ** 2 + 1), writeSize(2 * 1024 ** 3)], ['4 MB', '4.1 MB', '2 GB']);
});

test('no name leads to a checkpoint that is not complete here, whatever the disk did to it', async () => {
  const server = await smallServer(key);
  const { store: writer, ids } = await longStore(server, 3);
  await push(writer, quick);
  const store = await storeAt(server);
  // The commit at the end is here, and nothing that it needs. So nothing seems to be missing.
  const commit = (await tryGit(writer.dir, ['cat-file', 'commit', ids[2]!])).out;
  assert.equal((await tryGit(store.dir, ['hash-object', '-t', 'commit', '-w', '--stdin'], commit)).code, 0);
  const { code, message } = await refusal(pull(store, quick));
  assert.deepEqual([code, /not complete in this store, so no line was moved/.test(message)], ['STORE', true]);
  assert.deepEqual([await refs(store), readEvents(store).length], ['', 0]);
});

test('git takes no checkpoint into the store whose parent is neither here nor in the same pack', async () => {
  const chain = makeChain(3);
  const looked = chain.map((sent) => ({ sent, looked: { commit: readCommit(sent)!, blobs: ['', '', ''] as [string, string, string] } }));
  for (const one of looked) one.looked.blobs = await blobs(one.sent.files);
  const store = await newStore();
  assert.equal((await refusal(storeSent(store, looked.slice(1)))).code, 'GIT');
  assert.equal((await tryGit(store.dir, ['cat-file', '--batch-all-objects', '--batch-check'])).out.toString(), '');
  await storeSent(store, looked);
});
async function blobs(files: Record<string, string>): Promise<[string, string, string]> {
  const { objectId } = await import('../src/whole.ts');
  return ['checkpoint.json', 'items.jsonl', 'state.md'].map((name) => objectId('blob', Buffer.from(files[name]!))) as [string, string, string];
}

test('a pull looks again when the branch moved between its look and its step', { skip: process.platform === 'win32' }, async () => {
  const server = await smallServer(key);
  const { store: writer, ids } = await longStore(server, 3);
  await push(writer, quick);
  const store = await storeAt(server);
  await fetchFrom(store, quick);
  await tryGit(store.dir, ['update-ref', 'refs/heads/main', ids[0]!]);
  // A git that moves the branch itself just before the first step, as another pull would.
  const place = folder();
  const real = (await run('sh', ['-c', 'command -v git'])).out.trim();
  writeFileSync(join(place, 'git'), `#!/bin/sh
case "$*" in *"update-ref refs/heads/main"*) if [ ! -e '${place}/moved' ]; then : > '${place}/moved'; '${real}' update-ref refs/heads/main ${ids[1]} ${ids[0]}; fi;; esac
exec '${real}' "$@"
`);
  chmodSync(join(place, 'git'), 0o755);
  const path = process.env['PATH'];
  process.env['PATH'] = `${place}:${path}`;
  try {
    // It does so at once, and not only when the other lines are there.
    let then = '';
    const pulled = await pull(store, { ...quick, during: ({ kind }) => void (kind === 'came' && (then = readFileSync(join(store.dir, 'refs/heads/main'), 'utf8').trim())) });
    assert.deepEqual([pulled.result, pulled.new_here, pulled.checkpoint, then], ['moved', 1, ids[2], ids[2]]);
  } finally {
    process.env['PATH'] = path;
  }
  assert.ok(existsSync(join(place, 'moved')));
  assert.equal(await tip(store), ids[2]);
});

test('a cursor of a server has at most a thousand letters', async () => {
  const server = await smallServer(key);
  const { store: writer } = await longStore(server, 3);
  await push(writer, quick);
  server.rowsMost = 2;
  for (const [cursor, works] of [['ä'.repeat(1000), true], ['𐐷'.repeat(1000), true], ['ä'.repeat(1001), false], ['a\ud800', false]] as const) {
    const store = await storeAt(server);
    server.trouble = ({ path }) => {
      if (path.includes('older=')) {
        assert.equal(new URL(path, 'http://here/').searchParams.get('older'), cursor);
        return { do: 'change', body: () => list('1') };
      }
      return path.startsWith('?') ? { do: 'change', body: (body) => ({ ...body, older: cursor }) } : null;
    };
    const list = (older: string): unknown => {
      const all = [...server.place('own', key).all.values()].slice(0, Number(older));
      return { whose: 'own', lines: [], rows: all.map(({ id, parents }) => ({ id, parents, removed: null })), older: null };
    };
    if (works) assert.equal((await fetchFrom(store, quick)).checkpoints, 3);
    else assert.match((await refusal(fetchFrom(store, quick))).message, /does not keep the form/);
  }
});

test('each request asks for an answer without compression', async () => {
  const server = await smallServer(key);
  const { store } = await longStore(server, 1);
  await push(store, quick);
  await pull(await storeAt(server), quick);
  assert.deepEqual([...new Set(server.seen.map(({ headers }) => headers['accept-encoding']))], ['identity']);
});

test('what a killed program left while it remembered an end goes after an hour and not before', async () => {
  const server = await smallServer(key);
  const { store: writer } = await longStore(server, 1);
  await push(writer, quick);
  const store = await storeAt(server);
  for (const [name, minutes] of [['old', 61], ['young', 59]] as const) {
    const file = join(store.dir, `servers.new.${name}`);
    writeFileSync(file, '');
    const then = new Date(Date.now() - minutes * 60_000);
    utimesSync(file, then, then);
  }
  await fetchFrom(store, quick);
  assert.deepEqual(readdirSync(store.dir).filter((name) => name.startsWith('servers.')), ['servers.new.young']);
  assert.equal((await verify(store)).ok, true);
});

test('only the owner can look into the folder of the servers', { skip: process.platform === 'win32' }, async () => {
  const store = await storeAt(await smallServer(key));
  assert.equal(statSync(join(store.dir, 'servers')).mode & 0o777, 0o700);
  assert.equal(statSync(join(store.dir, 'servers/home.json')).mode & 0o777, 0o600);
  assert.ok(!readFileSync(join(store.dir, 'servers/home.json'), 'utf8').includes(key));
});

test('an answer that is no valid UTF-8 is not used, also when the fault stands where nobody looks', async () => {
  const server = await smallServer(key);
  const { store: writer } = await longStore(server, 2);
  await push(writer, quick);
  const store = await storeAt(server);
  // The title in a row of the list is for a page. In place of its "o" stands one byte of another alphabet.
  server.trouble = ({ path }) => (path.startsWith('?') ? { do: 'bytes', of: (text) => Buffer.from(text.replace('"Long 0"', '"L\u00f6ng 0"'), 'latin1') } : null);
  assert.equal((await refusal(fetchFrom(store, quick))).message, 'The server "home" gives an answer that does not keep the form, so nothing of it was used.');
  assert.equal(await refs(store), '');
});

test('a push looks again when the server is further than what it sent', async () => {
  const server = await smallServer(key);
  const { store, ids } = await longStore(server, 2);
  // Somebody else goes on from our end before the answer is here.
  server.trouble = ({ method }) => (method !== 'POST' ? null : { do: 'change', body: (answer) => {
    const items = server.place('own', key).all.get(ids[1]!)!.files['items.jsonl']!.trimEnd().split('\n').map((line) => JSON.parse(line) as Item);
    const [next] = makeChain(1, ids[1]!, items);
    putOnLine(server, 'main', [next!]);
    return { ...answer, already: true, end: next!.id };
  } });
  assert.equal((await push(store, quick)).result, 'behind');
  assert.equal((await pull(store, quick)).new_here, 1);
});

test('a list in a circle keeps its line away, and nothing of that is asked for', async () => {
  const server = await smallServer(key);
  const { store: writer } = await longStore(server, 3);
  await push(writer, quick);
  const store = await storeAt(server);
  server.trouble = ({ path }) => (path.startsWith('?') ? { do: 'change', body: (list) => ({ ...list, rows: list.rows.map((row: object, n: number) => ({ ...row, parents: [list.rows[(n + 1) % 3].id] })) }) } : null);
  const [line] = (await fetchFrom(store, quick)).lines;
  assert.deepEqual([line!.state, line!.problem], ['refused', 'By the list it comes before itself.']);
  assert.equal(server.seen.some(({ path }) => path.includes('/files')), false);
});

test('a long fetch leaves one pack and not one for each step', async () => {
  const server = await smallServer(key);
  const { store: writer } = await longStore(server, 160);
  await push(writer, quick);
  const store = await storeAt(server);
  assert.equal((await fetchFrom(store, quick)).checkpoints, 160);
  assert.equal(readdirSync(join(store.dir, 'objects/pack')).filter((name) => name.endsWith('.pack')).length, 1);
  assert.equal(existsSync(join(store.dir, 'packing')), false);
});

test('a remembered end that is no longer in the store binds nobody', async () => {
  const server = await smallServer(key);
  const { store: writer, ids } = await longStore(server, 3);
  await push(writer, quick);
  const store = await storeAt(server);
  // Another line that the server does not name any more stays as it is, and stops nothing either.
  for (const line of ['main', 'old']) writeEnd(store, { remote: 'home', whose: 'own', line }, 'd'.repeat(40));
  const asked = server.seen.length;
  assert.deepEqual((await fetchFrom(store, quick)).lines, [{ line: 'main', end: ids[2], state: 'moved' }]);
  // One list and three checkpoints: there is no reason to ask a second time where the line ends.
  assert.equal(server.seen.length - asked, 4);
  assert.equal((await pull(store, quick)).checkpoint, ids[2]);
  assert.equal(readEvents(store).length, 3);
  // The same for the look with which a push begins.
  writeEnd(store, { remote: 'home', whose: 'own', line: 'main' }, 'd'.repeat(40));
  assert.equal((await push(store, quick)).result, 'nothing to send');
  assert.equal((await tryGit(store.dir, ['rev-parse', 'refs/remotes/home/own/main'])).out.toString().trim(), ids[2]);
});

const drop = (store: Store, id: string): void => rmSync(join(store.dir, 'objects', id.slice(0, 2), id.slice(2)));

test('what is missing of an own branch is said by fetch and pull, whatever it is', async () => {
  const damages: Record<string, (store: Store, ids: string[]) => unknown> = {
    'its end': (store, ids) => drop(store, ids[2]!),
    'its end, with packed names': async (store, ids) => (await tryGit(store.dir, ['pack-refs', '--all']), drop(store, ids[2]!)),
    'a checkpoint before it': (store, ids) => drop(store, ids[0]!),
    'the list of files of one': async (store, ids) => drop(store, await gitText(store.dir, ['rev-parse', `${ids[1]}^{tree}`])),
    'a file of one': async (store, ids) => drop(store, await gitText(store.dir, ['rev-parse', `${ids[1]}:state.md`])),
    'where it ends': (store) => writeFileSync(join(store.dir, 'refs/heads/work'), ''),
  };
  const says = 'Something of a branch is missing in this store, so no line was moved. `checkpoint verify` looks what it is. When it cannot come back here, `checkpoint init` in another folder and a fetch there bring all that a server has.\n';
  await Promise.all(Object.entries(damages).map(async ([what, damage]) => {
    const server = await smallServer(key);
    const chain = makeChain(4);
    putOnLine(server, 'main', chain.slice(0, 3));
    const store = await storeAt(server);
    await pull(store, quick);
    await startBranch(store, 'work');
    await damage(store, await saveMany(store, 3, 'work', 'work'));
    const at = ['--store', store.dir];
    // Both when the server has nothing new and when it has.
    for (const grown of [false, true]) {
      if (grown) putOnLine(server, 'main', [chain[3]!]);
      for (const command of ['fetch', 'pull']) assert.deepEqual(await cli([command, ...at]), { code: 1, out: '', err: says }, `${what}, ${command}`);
    }
    assert.equal(await gitText(store.dir, ['rev-parse', 'refs/remotes/home/own/main']), chain[2]!.id, what);
    assert.equal(await tip(store), chain[2]!.id, what);
    assert.equal((await verify(store)).ok, false, what);
    // Also when the server has nothing at all.
    server.place('own', key).lines.clear();
    assert.equal((await cli(['fetch', ...at])).err, says, what);
  }));
});

test('an end of an own branch that the server still has comes back with a fetch', async () => {
  const server = await smallServer(key);
  const store = await storeAt(server);
  const ids = await saveMany(store, 3);
  await push(store, quick);
  drop(store, ids[2]!);
  assert.equal((await verify(store)).ok, false);
  assert.equal((await fetchFrom(store, quick)).checkpoints, 1);
  assert.deepEqual(await verified(store), { ok: true, checkpoints: 3, problems: [], without_event: 0 });
});

test('no end is remembered that is not here, because its events would be missing without a word', async () => {
  const store = await storeAt(await smallServer(key));
  const remote = findRemote(store);
  const { code, message } = await refusal(remember(store, openDoor(remote, 'own', quick.limits), remote, 'own', [{ line: 'main', end: 'd'.repeat(40) }]));
  assert.deepEqual([code, /`checkpoint verify`/.test(message)], ['STORE', true]);
  assert.equal(await refs(store), '');
});
