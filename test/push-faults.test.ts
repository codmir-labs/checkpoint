import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { push, remotes, verify } from '../src/index.ts';
import { cli, folder, refusal } from './help.ts';
import { keyFile, madeUpKey, smallServer, type Trouble } from './small-server.ts';
import { endAt, key, longStore, own, quick, saveMany, storeAt, tip } from './two-computers.ts';

test('a line that breaks anywhere loses nothing: the second try or the next push goes on', async () => {
  const cuts: Trouble['do'][] = ['cut before', 'cut after', 'cut inside'];
  await Promise.all(cuts.map(async (cut) => {
    // A push of 5 with room for 2: one list, then three requests. Each of them breaks once, or twice.
    for (let at = 0; at < 4; at++) {
      for (const times of [1, 2]) {
        const server = await smallServer(key);
        const store = await storeAt(server);
        await saveMany(store, 1);
        const ids = [(await tip(store))!, ...(await saveMany(store, 4, 'more'))];
        const cutIt = (count: number): Trouble | null => (count >= at && count < at + times ? ({ do: cut } as Trouble) : null);
        server.most.count = 2;
        server.trouble = (_, count) => (count === 0 && at > 0 ? null : cutIt(count));
        const what = `${cut} at ${at}, ${times} times`;
        const tries = await push(store, quick).then(({ result }) => result, (error: Error) => error.message);
        if (times === 1) assert.equal(tries, 'sent', what);
        else assert.match(tries, /^The line to the server "home" broke, twice\. Try again later: it goes on where it was\.$/, what);
        server.trouble = () => null;
        assert.match((await push(store, quick)).result, /^(sent|nothing to send)$/, what);
        assert.deepEqual([...own(server).all.keys()], ids, what);
        assert.equal(endAt(server), ids.at(-1), what);
        assert.equal((await verify(store)).ok, true);
      }
    }
  }));
});

test('the server is remembered after each request', async () => {
  const server = await smallServer(key);
  const { store, ids } = await longStore(server, 120);
  server.trouble = ({ method }) => (method === 'POST' && server.pushes().length >= 3 ? { do: 'cut before' } : null);
  await refusal(push(store, quick));
  assert.equal(readFileSync(join(store.dir, 'refs/remotes/home/own/main'), 'utf8'), `${ids[99]}\n`);
  assert.equal(own(server).all.size, 100);
  server.trouble = () => null;
  assert.equal((await push(store, quick)).checkpoints, 20);
});

test('a 503 gets one more try, and no other refusal does', async () => {
  const codes: [number, string][] = [[503, 'away'], [503, 'busy'], [503, 'not-known'], [503, 'unreadable']];
  for (const [status, code] of codes) {
    const server = await smallServer(key);
    const store = await storeAt(server);
    await saveMany(store, 1);
    server.trouble = (_, count) => (count === 1 ? { do: 'answer', status, body: { code, message: 'x' } } : null);
    assert.equal((await push(store, quick)).result, 'sent', code);
    assert.equal(server.pushes().length, 2);
    // The second one is the same to the byte.
    assert.equal(server.seen[1]!.body, server.seen[2]!.body);
    await saveMany(store, 1, 'more');
    server.trouble = ({ method }) => (method === 'POST' ? { do: 'answer', status, body: { code, message: 'x' } } : null);
    const { code: kind, message } = await refusal(push(store, quick));
    assert.equal(kind, 'SERVER');
    assert.match(message, /^The server "home" .+\.$/);
    assert.equal(server.pushes().length, 4, code);
  }
});

test('each other refusal has a sentence of its own, and what the server says is not repeated', async () => {
  const codes: [number, string | null, RegExp][] = [
    [413, 'too-large', /limit/], [413, 'too-many', /limit/], [413, 'place-full', /no room/], [422, 'parent-missing', /comes before/],
    [422, 'removed', /was taken out/], [422, 'bad-push', /does not keep the form/], [422, 'not-whole', /do not belong together/], [422, 'secret', /something like a key/],
    [403, 'shut', /changed how you sign in/], [404, null, /read your checkpoints and not write/], [403, null, /read your checkpoints and not write/], [401, null, /read your checkpoints and not write/], [418, 'teapot', /answers with 418/], [500, null, /answers with 500/],
  ];
  const said = new Set<string>();
  for (const [status, code, sentence] of codes) {
    const server = await smallServer(key);
    const store = await storeAt(server);
    await saveMany(store, 1);
    server.trouble = ({ method }) => (method === 'POST' ? { do: 'answer', status, body: { ...(code && { code }), message: 'words of the server \u001b[31m', ids: [] } } : null);
    const { message } = await refusal(push(store, quick));
    assert.match(message, sentence);
    assert.doesNotMatch(message, /words of the server|\u001b/);
    assert.equal(server.pushes().length, 1, `${status} ${code}`);
    said.add(message.replace(remotes(store)[0]!.key_file, ''));
    server.trouble = () => null;
    assert.equal((await push(store, quick)).result, 'sent');
  }
  // The three that mean "not with this key" have one sentence.
  assert.equal(said.size, codes.length - 2);
});

test('a server that takes less than the form allows gets smaller requests', async () => {
  const server = await smallServer(key);
  server.most = { count: 4, bytes: 5000 };
  const store = await storeAt(server);
  await saveMany(store, 9);
  assert.equal((await push(store, quick)).checkpoints, 9);
  assert.equal(own(server).all.size, 9);
});

test('the server keeps no text of some, and that is said', async () => {
  const server = await smallServer(key);
  const store = await storeAt(server);
  const [first] = await saveMany(store, 2);
  server.trouble = ({ method }) => (method === 'POST' ? { do: 'change', body: (body) => ({ ...body, noText: [first] }) } : null);
  assert.match((await cli(['push', '--store', store.dir])).out, /Sent 2 checkpoints\.\nThe server keeps no text of 1 checkpoint any more\. This store still has it\.\n$/);
});

test('a server that says without end that the line moved is asked a few times and no more', async () => {
  for (const code of ['line-moved', 'not-after-end']) {
    const server = await smallServer(key);
    const store = await storeAt(server);
    await saveMany(store, 1);
    server.trouble = ({ method }) => (method === 'POST' ? { do: 'answer', status: 409, body: { code, message: 'x', end: null } } : null);
    assert.equal((await refusal(push(store, quick))).message, 'The line at the server "home" was somewhere else each time. Push again.');
    assert.ok(server.pushes().length <= 4, code);
    // Once is no fault: the next look shows where the line is.
    let count = 0;
    server.trouble = ({ method }) => (method === 'POST' && count++ === 0 ? { do: 'answer', status: 409, body: { code, message: 'x', end: null } } : null);
    assert.equal((await push(store, quick)).result, 'sent');
  }
});

test('a server without a shared place is not taken for a wrong address', async () => {
  const server = await smallServer(key);
  const store = await storeAt(server);
  await saveMany(store, 1);
  server.trouble = () => ({ do: 'answer', status: 404, body: {} });
  assert.match((await refusal(push(store, { ...quick, shared: true }))).message, /has nothing shared at this address for your key\. .+ or leave out --shared/);
});

test('after a place was shut, the sentence leads to a new key, in the same file or in another one', async () => {
  const [old, fresh] = [key, madeUpKey()];
  const server = await smallServer(old, fresh);
  const store = await storeAt(server);
  await saveMany(store, 1);
  const file = remotes(store)[0]!.key_file;
  server.trouble = ({ headers }) => (headers.authorization === `Bearer ${old}` ? { do: 'answer', status: 403, body: { code: 'shut', message: 'x' } } : null);
  const { message } = await refusal(push(store, quick));
  assert.equal(message, `The server "home" has shut your checkpoints, because somebody else changed how you sign in there. Open them there again yourself, with a key that you have. Every other key can end with that. A computer for which there is nothing at this address then needs a new one: write it into ${file} there. To keep it in another file, take the server away with \`checkpoint remote remove home\` and add it again with the new path behind --key-file.`);
  const other = keyFile(folder(), fresh, 'new key');
  assert.equal((await cli(['remote', 'remove', 'home', '--store', store.dir])).code, 0);
  assert.equal((await cli(['remote', 'add', 'home', server.address, '--key-file', other, '--store', store.dir])).code, 0);
  assert.equal((await push(store, quick)).result, 'sent');
  // The other way: the path stays, and the file has the new key.
  const second = await storeAt(server);
  await saveMany(second, 1);
  assert.match((await refusal(push(second, { ...quick, branch: 'main' }))).message, /has shut your checkpoints/);
  writeFileSync(remotes(second)[0]!.key_file, `${fresh}\n`);
  assert.equal((await push(second, quick)).result, 'behind');
});
