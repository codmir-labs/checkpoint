import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { chmodSync, existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fetchFrom, pull, verify, type Store } from '../src/index.ts';
import { gitText, tryGit } from '../src/git/run.ts';
import type { Sent } from '../src/remote/wire.ts';
import { cli, cliFile, folder, refusal, run, type Ran, verified } from './help.ts';
import { smallServer, type SmallServer, type Trouble } from './small-server.ts';
import { key, makeChain, putOnLine, quick, remake, storeAt, tip } from './two-computers.ts';

// Whatever ends a fetch, what came whole is stored before it, and the next one goes on behind it.

const here = async (store: Store): Promise<number> => (await gitText(store.dir, ['cat-file', '--batch-all-objects', '--batch-check=%(objecttype)'])).split('\n').filter((type) => type === 'commit').length;

/** A server with so many checkpoints on main, and an empty store. */
async function scene(count: number): Promise<{ server: SmallServer; store: Store; chain: Sent[] }> {
  const server = await smallServer(key);
  const chain = makeChain(count);
  putOnLine(server, 'main', chain);
  return { server, store: await storeAt(server), chain };
}

test('with 40 requests an hour, 120 checkpoints come in four calls', async () => {
  const { server, store, chain } = await scene(120);
  const kept: number[] = [];
  for (let code = 1; code !== 0 && kept.length < 9; kept.push(await here(store))) {
    let left = 40;
    server.trouble = () => (left-- > 0 ? null : { do: 'answer', status: 429, body: {}, headers: { 'retry-after': '3600' } });
    code = (await cli(['fetch', '--store', store.dir])).code!;
    // No name leads to a part of a line.
    if (code !== 0) assert.equal((await tryGit(store.dir, ['for-each-ref'])).out.toString(), '');
  }
  // The list takes one of the 40. Requests that run side by side can come in another order, and then some are asked for again.
  assert.equal(kept.length, 4, kept.join());
  assert.ok(kept[0]! >= 36, kept.join());
  assert.equal((await pull(store, quick)).checkpoint, chain.at(-1)!.id);
  assert.deepEqual(await verified(store), { ok: true, checkpoints: 120, problems: [], without_event: 0 });
});

test('for every reason a call can end, what came whole before it is stored', async () => {
  const reasons: Record<string, [trouble: Trouble, says: RegExp]> = {
    'the line breaks': [{ do: 'cut before' }, /broke, twice/],
    'half of an answer': [{ do: 'cut inside' }, /broke, twice/],
    'a long pause': [{ do: 'answer', status: 429, body: {}, headers: { 'retry-after': '3600' } }, /wants a pause of 60 minutes/],
    'a fault of the server': [{ do: 'answer', status: 500, body: {} }, /answers with 500/],
  };
  await Promise.all(Object.entries(reasons).map(async ([what, [trouble, says]]) => {
    const { server, store, chain } = await scene(12);
    server.trouble = ({ path }) => (path.includes(chain[8]!.id) ? trouble : null);
    assert.match((await refusal(fetchFrom(store, quick))).message, says, what);
    assert.equal(await here(store), 8, what);
    assert.deepEqual((await verify(store)).problems, [], what);
    const asked = server.seen.length;
    server.trouble = () => null;
    assert.equal((await fetchFrom(store, quick)).checkpoints, 4, what);
    // The list and the four that were missing.
    assert.equal(server.seen.length - asked, 5, what);
  }));
});

test('when too many bytes came, all that came is stored, also what went over the limit', async () => {
  const { store } = await scene(20);
  const { checkpoints, lines } = await fetchFrom(store, { limits: { ...quick.limits, fetchBytes: 1 } });
  assert.deepEqual([checkpoints, lines[0]!.state, /What came is kept/.test(lines[0]!.problem!)], [6, 'refused', true]);
  assert.equal(await here(store), 6);
});

test('when one request fails, those on their way still come, and nobody waits long for them', async () => {
  const server = await smallServer(key);
  const [root, next] = makeChain(2) as [Sent, Sent];
  const lines = ['a', 'b', 'c', 'd'].map((name) => ({ name, sent: remake(next, { 'state.md': `Line ${name}.\n` }) }));
  putOnLine(server, 'main', [root]);
  const store = await storeAt(server);
  await fetchFrom(store, quick);
  for (const { name, sent } of lines) putOnLine(server, name, [sent]);
  const [failed, late, silent] = lines.map(({ sent }) => sent.id);
  server.trouble = ({ path }) =>
    path.includes(failed!) ? { do: 'answer', status: 500, body: {} } : path.includes(late!) ? { do: 'late', until: new Promise((resolve) => setTimeout(resolve, 300)) } : path.includes(silent!) ? { do: 'silent' } : null;
  const begin = performance.now();
  assert.match((await refusal(fetchFrom(store, quick))).message, /answers with 500/);
  assert.ok(performance.now() - begin < 20_000);
  assert.equal(await here(store), 3);
  assert.equal((await tryGit(store.dir, ['cat-file', '-e', late!])).code, 0);
});

/** Ctrl-C at a terminal reaches the program and every git that it has running. */
function stopped(args: string[], env: Record<string, string> = {}): { stop: () => void; ended: Promise<Ran> } {
  const child = spawn(process.execPath, [cliFile, ...args], { detached: true, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, ...env } });
  let [out, err] = ['', ''];
  child.stdout.on('data', (part) => (out += part));
  child.stderr.on('data', (part) => (err += part));
  return { stop: () => void process.kill(-child.pid!, 'SIGINT'), ended: new Promise((resolve) => child.on('close', (code) => resolve({ code, out, err }))) };
}
const said = { code: 130, out: '', err: 'The call was stopped. Call it again: it goes on where it was.\n' };

test('Ctrl-C stores what came before it ends a fetch or a pull', { skip: process.platform === 'win32' }, async () => {
  await Promise.all(['fetch', 'pull'].map(async (command) => {
    const { server, store, chain } = await scene(20);
    const call = stopped([command, '--store', store.dir]);
    // The last ones never come.
    let asked = 0;
    server.trouble = ({ path }) => {
      if (!chain.slice(8).some(({ id }) => path.includes(id))) return null;
      if (++asked === 4) setTimeout(call.stop, 300);
      return { do: 'silent' };
    };
    assert.deepEqual(await call.ended, said, command);
    assert.equal(await here(store), 8, command);
    server.trouble = () => null;
    assert.equal((await pull(store, quick)).new_here, 20);
    assert.deepEqual(await verified(store), { ok: true, checkpoints: 20, problems: [], without_event: 0 });
  }));
});

test('Ctrl-C behind the line that a pull is for leaves it on its branch, and ends with the same code', { skip: process.platform === 'win32' }, async () => {
  const { server, store, chain } = await scene(20);
  putOnLine(server, 'side', [remake(chain[0]!, { 'state.md': 'Aside.\n' })]);
  const call = stopped(['pull', '--store', store.dir]);
  server.trouble = ({ path }) => (!path.includes('/files') || chain.some(({ id }) => path.includes(id)) ? null : (setTimeout(call.stop, 300), { do: 'silent' }));
  assert.deepEqual(await call.ended, {
    code: 130,
    out: `20 new checkpoints on main. It stands at ${chain[19]!.id.slice(0, 10)} now.\n`,
    err: 'The call was stopped. Call it again: it goes on where it was. main has moved already, and the other lines of home did not all come.\n',
  });
  assert.equal(await tip(store), chain[19]!.id);
  assert.deepEqual(await verified(store), { ok: true, checkpoints: 20, problems: [], without_event: 0 });
});

test('a Ctrl-C that also stops git while it stores loses nothing', { skip: process.platform === 'win32' }, async () => {
  const { store } = await scene(70);
  const place = folder();
  const real = (await run('sh', ['-c', 'command -v git'])).out.trim();
  // The first git that stores something is stopped with all others, before it has read anything.
  writeFileSync(join(place, 'git'), `#!/bin/sh
case "$*" in *index-pack*) if [ ! -e '${place}/stopped' ]; then : > '${place}/stopped'; kill -INT 0; sleep 5; exit 1; fi;; esac
exec '${real}' "$@"
`);
  chmodSync(join(place, 'git'), 0o755);
  const call = stopped(['fetch', '--store', store.dir], { PATH: `${place}:${process.env['PATH']}` });
  assert.deepEqual(await call.ended, said);
  assert.ok(existsSync(join(place, 'stopped')));
  assert.ok((await here(store)) >= 50, String(await here(store)));
  assert.equal((await fetchFrom(store, quick)).lines[0]!.state, 'new');
});

test('a program that calls the library can stop a call too, also before it begins', async () => {
  const { server, store } = await scene(20);
  const stop = new AbortController();
  const { code } = await refusal(fetchFrom(store, { ...quick, signal: stop.signal, during: ({ kind }) => void (kind === 'far' && stop.abort()) }));
  assert.equal(code, 'STOPPED');
  assert.ok((await here(store)) >= 6);
  const asked = server.seen.length;
  assert.equal((await refusal(pull(store, { ...quick, signal: stop.signal }))).code, 'STOPPED');
  assert.equal(server.seen.length, asked);
  assert.equal((await pull(store, { ...quick, signal: new AbortController().signal })).result, 'moved');
});
