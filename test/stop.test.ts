import assert from 'node:assert/strict';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { setImmediate as next } from 'node:timers/promises';
import { fetchFrom, verify, type News, type Store } from '../src/index.ts';
import { makeKeeper } from '../src/cli/server.ts';
import { cliFile, before, refusal, run } from './help.ts';
import { smallServer, type SmallServer } from './small-server.ts';
import { key, longStore, makeChain, own, putOnLine, quick, remake, storeAt } from './two-computers.ts';

// A call that a slow or a hostile server holds for long: a stop is heard soon, and whoever waits hears that it works.

const remembered = (store: Store): string[] => (existsSync(join(store.dir, 'refs/remotes/home/own')) ? readdirSync(join(store.dir, 'refs/remotes/home/own')) : []);
const stopped = { code: 'STOPPED', message: 'The call was stopped. Call it again: it goes on where it was.' };

test('a stop is heard between two texts that take long to look through', async () => {
  const server = await smallServer(key);
  // Each of these letters becomes 18 when it is made ready for the filter, so that one text keeps it busy for a while.
  const slow = makeChain(6).map((one, n) => remake(one, { 'state.md': `${String.fromCodePoint(0xfdfa).repeat(150_000)}${n}\n` }, (commit) => commit.replace(/^parent .*\n/m, '')));
  slow.forEach((one, n) => putOnLine(server, `l${n}`, [one]));
  const store = await storeAt(server);
  const stop = new AbortController();
  const began = server.seen.length;
  // All six are asked for together. What is seen here is heard only when the work lets go.
  const call = refusal(fetchFrom(store, { ...quick, signal: stop.signal }));
  while (server.seen.length < began + 7) await next();
  setTimeout(() => stop.abort(), 20);
  assert.deepEqual(await call, stopped);
  assert.deepEqual(remembered(store), []);
  // Without a moment in between all six would have come before the stop was heard.
  assert.ok((await fetchFrom(store, quick)).checkpoints > 0);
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
