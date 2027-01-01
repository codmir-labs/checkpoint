import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fetchFrom, merge, NotRemembered, pull, push, remotes, save, startBranch, verify, type DraftItem, type Store } from '../src/index.ts';
import { cli, draft, folder, refusal, task } from './help.ts';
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

test('a server that does not know the form 0.2: the first checkpoint that needs it is named, and the way around it goes', async () => {
  const server = await smallServer(key);
  // As version 0.1.6 of the example server does it.
  server.trouble = ({ method, body }) => (method === 'POST' && body.includes('checkpoint/0.2') ? { do: 'answer', status: 422, body: { code: 'bad-push', message: 'x' } } : null);
  const store = await storeAt(server);
  await saveMany(store, 2);
  const record = join(folder(), 'day.jsonl');
  writeFileSync(record, '{"n":1,"time":"2026-01-05T09:00:00Z","kind":"said","text":"The tea is here."}\n');
  const run = (args: string[], items: DraftItem[] = []): ReturnType<typeof cli> => cli([...args, '--store', store.dir], { input: JSON.stringify(draft('The tea is counted', items)) });
  await run(['save', '--changes', '--record', record], [task('tea')]);
  const id = (await tip(store))!.slice(0, 10);
  await save(store, draft('It has a date', [task('day', 'Do it.', { due: '2026-01-09' })]), { changes: true });
  await run(['save', '--changes', '--record', record, '--no-seal'], [task('later')]);
  const { code, err } = await run(['push']);
  assert.equal(code, 1);
  assert.match(err, new RegExp(`does not keep the form, and nothing of it was stored\\. The checkpoint ${id} "The tea is counted" is the first in it`));
  const commands = [...err.matchAll(/`checkpoint ([^`]+)`/g)].map(([, words]) => words!.split(' '));
  assert.deepEqual(commands, [['branch', 'plain', `${id}~1`], ['push', '--branch', 'plain']]);
  assert.equal((await run(commands[0]!)).code, 0);
  assert.equal((await run(['save', '--changes', '--branch', 'plain', '--record', record, '--no-seal'], [task('tea')])).code, 0);
  assert.equal((await run(commands[1]!)).code, 0);
  assert.equal(own(server).all.size, 3);
  // Before the first checkpoint of a history nothing can begin.
  const fresh = await storeAt(server);
  await save(fresh, draft('First', [task('a', 'A.', { due: '2026-01-09' })]));
  const { message } = await refusal(push(fresh, { ...quick, branch: 'main' }));
  assert.match(message, /"First" is the first in it.*`checkpoint init <folder>` makes a new store/);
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

const NO_NAME = 'The disk of this computer does not take a file with its name, or something else stands in its place.';
/** A folder where the file of the line belongs. */
const wayOf = (store: Store, line = 'main'): string => join(store.dir, 'refs/remotes/home/own', line);
const block = (store: Store, line?: string): unknown => mkdirSync(join(wayOf(store, line), 'x'), { recursive: true });
const NO_END = `But this store cannot remember where it ends there. ${NO_NAME}`;

test('a store that cannot remember the end sends everything, and then says so each time', async () => {
  const server = await smallServer(key);
  const { store, ids } = await longStore(server, 60);
  block(store);
  const at = ['push', '--store', store.dir];
  const err = `All of the line main is on the server. ${NO_END}\n`;
  const first = await cli(at);
  assert.deepEqual([first.code, first.err, own(server).all.size, endAt(server)], [1, err, 60, ids[59]]);
  assert.match(first.out, /^60 checkpoints of main go to home .*\nSent 60 checkpoints\.\n$/);
  assert.equal(server.pushes().length, 2);
  assert.deepEqual(await cli(at), { code: 1, out: 'home has all of main already.\n', err });
  assert.equal(server.pushes().length, 2);
  // For a program the error holds what would have come back.
  const error = await push(store, quick).catch((one: unknown) => one);
  assert.ok(error instanceof NotRemembered);
  assert.deepEqual([error.code, error.pushed.result, error.pushed.checkpoints], ['STORE', 'nothing to send', 0]);
  const other = await push(store, { ...quick, shared: true });
  assert.deepEqual([other.result, other.checkpoints], ['sent', 60]);
  await saveMany(store, 3);
  const dry = await cli([...at, '--dry-run', '--json']);
  assert.deepEqual([dry.code, JSON.parse(dry.out).checkpoints, dry.err.split('\n')[1]], [1, 3, `3 checkpoints would go to the line main. ${NO_END}`]);
  assert.equal(own(server).all.size, 60);
  rmSync(wayOf(store), { recursive: true });
  assert.equal((await cli(at)).code, 0);
  assert.deepEqual(await cli(at), { code: 0, out: 'home has all of main already.\n', err: '' });
  assert.equal(own(server).all.size, 63);
});

test('a side that the store cannot remember is named, also by the next call', async () => {
  const server = await smallServer(key);
  server.most.count = 3;
  const store = await storeAt(server);
  await saveMany(store, 1, 'root');
  await startBranch(store, 'mail');
  await saveMany(store, 4, 'mail', 'mail');
  await saveMany(store, 2, 'main');
  await merge(store, 'mail');
  // The same side has the same name in each place.
  const { side_lines } = await push(store, { ...quick, shared: true });
  const [side] = side_lines as [string];
  assert.equal(side_lines.length, 1);
  const only = `All of the line main is on the server. But this store cannot remember where the line ${side}, with a part of a merge, ends there. ${NO_NAME}`;
  const both = `All of the line main is on the server. ${NO_END} The same goes for ${side}, with a part of a merge.`;
  const at = ['push', '--store', store.dir];
  block(store, side);
  assert.deepEqual([(await cli(at)).err, own(server).all.size, endAt(server), endAt(server, side)], [`${only}\n`, 8, await tip(store), await tip(store, 'mail')]);
  const sent = server.pushes().length;
  assert.deepEqual(await cli(at), { code: 1, out: 'home has all of main already.\n', err: `${only}\n` });
  rmSync(wayOf(store));
  block(store);
  assert.deepEqual(await refusal(push(store, quick)), { code: 'STORE', message: both });
  rmSync(wayOf(store), { recursive: true });
  rmSync(wayOf(store, side), { recursive: true });
  assert.equal((await cli(at)).code, 0);
  assert.equal(server.pushes().length, sent);
  assert.equal((await verify(store)).ok, true);
});

test('what is worse is said first, and then it is true how far the push came', async () => {
  const server = await smallServer(key);
  const { store, ids } = await longStore(server, 60);
  block(store);
  let posts = 0;
  server.trouble = ({ method }) => (method === 'POST' && ++posts === 2 ? { do: 'answer', status: 413, body: { code: 'place-full' } } : null);
  assert.match((await refusal(push(store, quick))).message, /no room left for this project, so nothing of this request was stored/);
  assert.equal(endAt(server), ids[49]);
  // The list goes wrong behind a request that was taken.
  const lists = server.seen.filter(({ method }) => method === 'GET').length;
  server.trouble = ({ method }) => {
    const wrong = method === 'GET' && server.seen.filter((one) => one.method === 'GET').length > lists + 1;
    if (method === 'POST') return { do: 'change', body: (body) => ({ ...body, end: ids[0] }) };
    return wrong ? { do: 'change', body: (body) => ({ ...body, lines: [{ name: 'main', end: null }] }) } : null;
  };
  assert.match((await refusal(push(store, quick))).message, /wrong about the line main, so nothing more was sent\. /);
  assert.equal(endAt(server), ids[59]);
  server.trouble = () => null;
  server.most.bytes = 200_000;
  const [before] = await saveMany(store, 1);
  await save(store, draft('Large', Array.from({ length: 600 }, (_, n) => task(`large-${n}`, `${n} ${'tea '.repeat(110)}`.trim()))), { changes: true });
  const { code, message } = await refusal(push(store, quick));
  assert.deepEqual([code, /"Large" takes .* Everything before it is on the server\./.test(message), endAt(server)], ['SERVER', true, before]);
});

test('behind stays behind, whatever the store can remember', async () => {
  const server = await smallServer(key);
  const { store, ids } = await longStore(server, 3);
  await assert.doesNotReject(push(store, quick));
  const other = await storeAt(server);
  await pull(other, quick);
  await saveMany(other, 1, 'other');
  await saveMany(store, 1, 'mine');
  await push(other, quick);
  rmSync(wayOf(store));
  block(store);
  assert.equal((await push(store, quick)).result, 'behind');
  // The server went on from what is here, and here it went on in another way.
  await fetchFrom(store, quick);
  assert.deepEqual([(await push(store, quick)).result, own(server).all.size, ids.length], ['behind', 4, 3]);
  assert.match((await cli(['push', '--store', store.dir])).err, /^The server has something newer on main: `checkpoint pull home` comes first\.\n$/);
});
