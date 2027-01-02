import assert from 'node:assert/strict';
import { subscribe, unsubscribe } from 'node:diagnostics_channel';
import { existsSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { setImmediate as next } from 'node:timers/promises';
import { fetchFrom, pull, PulledInPart, save, verify, type News, type Store } from '../src/index.ts';
import { makeKeeper } from '../src/cli/server.ts';
import { cli, cliFile, before, draft, refusal, run, task } from './help.ts';
import { smallServer, type SmallServer, type Trouble } from './small-server.ts';
import { key, longStore, makeChain, own, putOnLine, quick, remake, storeAt, tip } from './two-computers.ts';

// A call that a slow or a hostile server holds for long: a stop is heard soon, and whoever waits hears that it works.

const remembered = (store: Store): string[] => (existsSync(join(store.dir, 'refs/remotes/home/own')) ? readdirSync(join(store.dir, 'refs/remotes/home/own')) : []);
const stopped = { code: 'STOPPED', message: 'The call was stopped. Call it again: it goes on where it was.' };

test('a stop is heard between two texts that take long to look through', async () => {
  const server = await smallServer(key);
  // Each of these letters becomes 18 when it is made ready for the filter, so that one text keeps it busy for a while. Shorter ones are all done within the half second that a stop leaves, on a fast computer.
  const slow = makeChain(6).map((one, n) => remake(one, { 'state.md': `${String.fromCodePoint(0xfdfa).repeat(200_000)}${n}\n` }, (commit) => commit.replace(/^parent .*\n/m, '')));
  slow.forEach((one, n) => putOnLine(server, `l${n}`, [one]));
  const store = await storeAt(server);
  const stop = new AbortController();
  // The stop comes when the last of the six is here whole. Earlier it would end the requests, and that says nothing of the texts.
  let whole = 0;
  const onWhole = (): void => {
    if (++whole === 7) setTimeout(() => stop.abort(), 1);
  };
  subscribe('undici:request:trailers', onWhole);
  try {
    assert.deepEqual(await refusal(fetchFrom(store, { ...quick, signal: stop.signal })), stopped);
  } finally {
    unsubscribe('undici:request:trailers', onWhole);
  }
  assert.deepEqual([whole, remembered(store)], [7, []]);
  // Without a moment in between, all six would have been looked at and stored before the stop was heard.
  const { checkpoints } = await fetchFrom(store, quick);
  assert.ok(checkpoints > 0 && checkpoints < 6, `${checkpoints}`);
});

test('a stop before the lines move moves none, and one while they move leaves each with its events', async () => {
  const server = await smallServer(key);
  await longStore(server, 1);
  const [one] = makeChain(1) as [ReturnType<typeof makeChain>[0]];
  for (let n = 0; n < 400; n++) putOnLine(server, `l${n}`, [one]);
  const early = await storeAt(server);
  const stop = new AbortController();
  const during = (news: News): void => void (news.kind === 'far' && news.done === news.of && stop.abort());
  assert.deepEqual(await refusal(fetchFrom(early, { ...quick, during, signal: stop.signal })), stopped);
  assert.deepEqual(remembered(early), []);

  const late = await storeAt(server);
  const other = new AbortController();
  const call = refusal(fetchFrom(late, { ...quick, signal: other.signal }));
  while (remembered(late).length === 0) await next();
  other.abort();
  assert.deepEqual(await call, stopped);
  assert.ok(remembered(late).length < 400, `${remembered(late).length} lines`);
  assert.equal((await fetchFrom(late, quick)).lines.filter(({ state }) => state === 'same').length >= 99, true);
  assert.equal(remembered(late).length, 400);
  assert.deepEqual([(await verify(late)).ok, own(server).all.size], [true, 1]);
});

/** Three checkpoints on main and one on each of ten other lines, whose texts never come whole. */
async function held() {
  const server = await smallServer(key);
  const main = makeChain(3);
  putOnLine(server, 'main', main);
  for (let n = 0; n < 10; n++) putOnLine(server, `l${n}`, [remake(makeChain(1)[0]!, { 'state.md': `Line ${n}.\n` })]);
  const ids = main.map(({ id }) => id);
  const only = (trouble: Trouble): void => void (server.trouble = ({ path }) => (path.includes('/files') && !ids.some((id) => path.includes(id)) ? trouble : null));
  return { server, ids, only, store: await storeAt(server) };
}
const inPart = async (call: Promise<unknown>): Promise<PulledInPart> => {
  const error = await call.then(() => null, (one: unknown) => one);
  assert.ok(error instanceof PulledInPart, String(error));
  return error;
};

test('pull moves its branch before the other lines come, and a stop or a fault behind that says both', async () => {
  const { server, ids, only, store } = await held();
  only({ do: 'answer', status: 500, body: {} });
  const heard: string[] = [];
  // When it is told that the line came, the branch has moved.
  let there: Promise<string | undefined> | undefined;
  const fault = await inPart(pull(store, { ...quick, during: (news) => void (heard.push(news.kind), news.kind === 'came' && (there = tip(store))) }));
  const both = 'main has moved already, and the other lines of home did not all come.';
  assert.deepEqual([fault.code, fault.message], ['SERVER', `The server "home" answers with 500, and this program does not know what that means there. ${both}`]);
  const { fetched, ...pulled } = fault.pulled;
  assert.deepEqual(pulled, { result: 'moved', branch: 'main', checkpoint: ids[2], new_here: 3, only_here: 0, other: 'home:main' });
  assert.deepEqual(fetched, { remote: 'home', whose: 'own', checkpoints: 3, lines: [{ line: 'main', end: ids[2], state: 'new' }], not_looked_at: 0 });
  assert.deepEqual([await there, await tip(store), remembered(store), heard.filter((kind) => kind === 'came')], [ids[2], ids[2], ['main'], ['came']]);
  // Each other state of the branch is said too.
  assert.match((await inPart(pull(store, quick))).message, / There is nothing new for main, and the other lines of home did not all come\.$/);
  const apart = await storeAt(server);
  await save(apart, draft('Mine', [task('a')]));
  assert.match((await inPart(pull(apart, quick))).message, / What is new on main is here as home:main, and the other lines of home did not all come\.$/);

  const other = await storeAt(server);
  const stop = new AbortController();
  only({ do: 'late', until: new Promise(() => {}) });
  const end = await inPart(pull(other, { ...quick, signal: stop.signal, during: ({ kind }) => void (kind === 'came' && stop.abort()) }));
  assert.deepEqual([end.code, end.message, await tip(other), remembered(other)], ['STOPPED', `${stopped.message} ${both}`, ids[2], ['main']]);
  // What ends a call before its line came is said as before.
  server.trouble = ({ path }) => (path.includes('/files') ? { do: 'answer', status: 500, body: {} } : null);
  assert.match((await refusal(pull(await storeAt(server), quick))).message, /what that means there\.$/);
  server.trouble = () => null;
  assert.equal((await pull(other, quick)).fetched.lines.filter(({ state }) => state === 'new').length, 10);
  assert.equal((await verify(other)).ok, true);
});

test('the command says what came and what did not, in both forms', async () => {
  const { server, ids, only, store } = await held();
  only({ do: 'answer', status: 500, body: {} });
  const json = await cli(['pull', '--json', '--store', store.dir]);
  const last = / main has moved already, and the other lines of home did not all come\.\n$/;
  assert.deepEqual([json.code, JSON.parse(json.out).result, last.test(json.err)], [1, 'moved', true], json.err);
  const words = await cli(['pull', '--store', (await storeAt(server)).dir]);
  assert.deepEqual([words.code, words.out, last.test(words.err)], [1, `3 new checkpoints on main. It stands at ${ids[2]!.slice(0, 10)} now.\n`, true], words.err);
});

test('a branch that cannot move keeps no other line away', { skip: process.platform === 'win32' }, async () => {
  const { server, store } = await held();
  writeFileSync(join(store.dir, 'refs/heads/main.lock'), '');
  const { code } = await refusal(pull(store, quick));
  assert.deepEqual([code, remembered(store).length, server.place('own', key).lines.size], ['BUSY', 11, 11]);
});

test('whoever waits for a slow server hears every half a minute how far it is, and a program that reads JSON does not', async () => {
  const said: string[] = [];
  const keeper = makeKeeper((text) => void said.push(text), 5);
  const heard = async (news?: News): Promise<string> => {
    if (news) keeper.during(news);
    for (const count = said.length; said.length < count + 2; ) await next();
    return said.at(-1)!;
  };
  const safe = 'Ctrl-C is safe: what came stays, and the next call goes on from there.\n';
  try {
    assert.equal(await heard(), `Still at work. The server has not given its list yet. ${safe}`);
    assert.equal(await heard({ kind: 'list', rows: 4000 }), `Still at work. 4,000 rows of its list came so far. No line was moved yet. ${safe}`);
    assert.equal(await heard({ kind: 'far', done: 6, of: 1200 }), `Still at work. 6 of 1,200 checkpoints came so far. No line was moved yet. ${safe}`);
    assert.equal(await heard({ kind: 'far', done: 1200, of: 1200 }), `Still at work. 1,200 of 1,200 checkpoints came so far. ${safe}`);
    assert.equal(await heard({ kind: 'came', line: 'main' }), `Still at work. 1,200 of 1,200 checkpoints came so far. main came, and no other line was moved yet. ${safe}`);
    assert.equal(await heard({ kind: 'far', done: 7, of: 1200 }), `Still at work. 7 of 1,200 checkpoints came so far. main came, and no other line was moved yet. ${safe}`);
    assert.equal(await heard({ kind: 'far', done: 1200, of: 1200 }), `Still at work. 1,200 of 1,200 checkpoints came so far. ${safe}`);
  } finally {
    keeper.stop();
  }

  // Half a minute is a moment here.
  const quicker = before('const real = globalThis.setInterval; globalThis.setInterval = (work, ms, ...rest) => real(work, ms === 30_000 ? 20 : ms, ...rest)');
  const slowly = async (server: SmallServer, args: string[]): Promise<string> => {
    const store = await storeAt(server);
    server.trouble = () => ({ do: 'late', until: new Promise((done) => setTimeout(done, 300)) });
    const { code, err } = await run(process.execPath, [...quicker, cliFile, ...args, '--store', store.dir]);
    assert.equal(code, 0, err);
    return err;
  };
  const server = await smallServer(key);
  putOnLine(server, 'main', makeChain(1));
  for (const command of ['fetch', 'pull']) {
    const err = await slowly(server, [command]);
    assert.match(err, /^(?:Still at work\. [^\n]+ Ctrl-C is safe: [^\n]+\n)+$/);
    assert.match(err, /1 row of its list came so far\. No line was moved yet\./);
    assert.equal(await slowly(server, [command, '--json']), '');
  }
});
