import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pull, push, type News, type Store } from '../src/index.ts';
import { makeTeller } from '../src/cli/server.ts';
import { readAfter } from '../src/remote/ask.ts';
import { cli, cliFile, refusal, run } from './help.ts';
import { smallServer, type SmallServer, type Trouble } from './small-server.ts';
import { key, longStore, own, quick, saveMany, storeAt } from './two-computers.ts';

const tooOften = (after?: string): Trouble => ({ do: 'answer', status: 429, body: {}, headers: after === undefined ? {} : { 'retry-after': after } });

test('a server that lets a key ask only so often is waited for, once for all that ask at the same time', async () => {
  await Promise.all([false, true].map(async (asDate) => {
    const server = await smallServer(key);
    // Few enough that a slow computer meets the limit more than once too: with 40 a Mac of GitHub waited once.
    server.limit = { reads: 20, pushes: 1, minuteMs: 1000 };
    server.asDate = asDate;
    const { store, ids } = await longStore(server, 120);
    const news: News[] = [];
    const during = (one: News): void => void news.push(one);
    assert.equal((await push(store, { ...quick, during })).result, 'sent');
    const other = await storeAt(server);
    const refused = server.refused;
    const told = news.length;
    assert.equal((await pull(other, { ...quick, during })).checkpoint, ids.at(-1));
    const waits = news.slice(told).filter((one) => one.kind === 'waits');
    assert.ok(waits.length >= 2, `${waits.length} waits`);
    // Up to six ask at once, so fewer waits than refusals: they are told as one.
    assert.ok(waits.length <= server.refused - refused);
    assert.ok(news.every((one) => one.kind !== 'waits' || (one.seconds >= 1 && one.seconds <= 2)));
    assert.deepEqual(news.filter(({ kind }) => kind === 'far').at(-1), { kind: 'far', done: 120, of: 120 });
  }));
});

test('the six requests of a fetch that meet the limit together are one wait', async () => {
  const server = await smallServer(key);
  const { store } = await longStore(server, 12);
  await push(store, quick);
  const other = await storeAt(server);
  let left = 6;
  server.trouble = ({ path }) => (path.includes('/files') && left-- > 0 ? tooOften('0') : null);
  const news: News[] = [];
  // Long enough that all six answers come before the gate opens, also on a busy computer.
  assert.equal((await pull(other, { limits: { pauseMs: 1500 }, during: (one) => news.push(one) })).result, 'moved');
  assert.equal(news.filter(({ kind }) => kind === 'waits').length, 1);
});

test('nobody is waited for without end: not when waiting does not help, and not for hours', async () => {
  const server = await smallServer(key);
  const store = await storeAt(server);
  await saveMany(store, 1);
  server.trouble = () => tooOften('0');
  const sentence = 'The server "home" lets this key ask only so often, and waiting did not help. Try again in some minutes: it goes on where it was.';
  assert.equal((await refusal(push(store, quick))).message, sentence);
  assert.equal(server.seen.length, 4);
  const long = (pause: string): string => `The server "home" lets this key ask only so often and wants a pause of ${pause}. This call ends without waiting for it. Try again after that: it goes on where it was.`;
  // First with a short minute, so that this test comes to an end also when the call does wait.
  server.trouble = () => tooOften('2');
  assert.equal((await refusal(push(store, { limits: { pauseMs: 5, minuteMs: 100 } }))).message, long('1 minute'));
  assert.equal(server.seen.length, 5);
  server.trouble = () => tooOften('3600');
  assert.equal((await refusal(push(store, quick))).message, long('60 minutes'));
  assert.equal(server.seen.length, 6);
  server.trouble = () => tooOften('500');
  assert.equal((await refusal(pull(store, quick))).message, long('9 minutes'));
  assert.equal(server.seen.length, 7);
  // Without a word on how long it is a minute, and that is a short one here.
  server.trouble = (_, count) => (count === 7 ? tooOften() : null);
  const news: News[] = [];
  const begin = performance.now();
  assert.equal((await push(store, { limits: { pauseMs: 5, minuteMs: 300 }, during: (one) => news.push(one) })).result, 'sent');
  assert.ok(performance.now() - begin >= 299);
  assert.deepEqual(news[0], { kind: 'waits', seconds: 1 });
});

test('a call that failed does not go on for the length of a pause', async () => {
  const server = await smallServer(key);
  const { store } = await longStore(server, 6);
  await push(store, quick);
  const other = await storeAt(server);
  let count = 0;
  // One request is told to wait for a minute, and then another one fails for good.
  server.trouble = ({ path }) => (!path.includes('/files') ? null : count++ === 0 ? tooOften('60') : { do: 'answer', status: 500, body: {} });
  const begin = performance.now();
  const { code, err } = await cli(['fetch', '--store', other.dir]);
  assert.deepEqual([code, /answers with 500/.test(err)], [1, true]);
  assert.ok(performance.now() - begin < 20_000);
});

test('Retry-After is a number of seconds or a date by the clock of the server', () => {
  const after = (value: string | null, date?: string): number | null => readAfter(new Headers({ ...(value !== null && { 'retry-after': value }), ...(date && { date }) }));
  assert.deepEqual([after('41'), after('0'), after(null), after(''), after('-3'), after('soon'), after('1e9'), after('2027')], [41_000, 0, null, null, null, null, null, 2_027_000]);
  assert.equal(after('Mon, 02 Mar 2026 16:00:41 GMT', 'Mon, 02 Mar 2026 16:00:00 GMT'), 41_000);
  assert.equal(after('Mon, 02 Mar 2026 15:00:00 GMT', 'Mon, 02 Mar 2026 16:00:00 GMT'), 0);
  const soon = after(new Date(Date.now() + 30_000).toUTCString())!;
  assert.ok(soon > 25_000 && soon <= 30_000);
});

test('a wait is told once, and how far a call is at most once every few seconds', () => {
  let [text, now] = ['', 0];
  const tell = makeTeller((part) => (text += part), () => now);
  tell({ kind: 'waits', seconds: 41 });
  for (let done = 50; done <= 1100; done += 50) {
    now += 1000;
    tell({ kind: 'far', done, of: 1100 });
  }
  tell({ kind: 'waits', seconds: 1 });
  const lines = text.split('\n');
  assert.equal(lines[0], 'The server lets this key ask only so often. Going on in 41 seconds.');
  assert.deepEqual(lines.slice(1, -2), ['150', '300', '450', '600', '750', '900', '1,050'].map((done) => `${done} of 1,100`));
  assert.equal(lines.at(-2), 'The server lets this key ask only so often. Going on in 1 second.');
});

test('only a terminal hears of a wait: standard output, --json and a file do not', async () => {
  const says = /The server lets this key ask only so often\. Going on in 2 seconds\./g;
  // The first request of each call has to wait.
  const scene = async (): Promise<{ server: SmallServer; store: Store }> => {
    const server = await smallServer(key);
    const store = await storeAt(server);
    await saveMany(store, 1);
    server.trouble = (_, count) => (count === 0 ? tooOften('1') : null);
    return { server, store };
  };
  const plain = async (): Promise<void> => {
    const { server, store } = await scene();
    const { code, out, err } = await cli(['push', '--store', store.dir]);
    assert.deepEqual([code, err, out.match(says), own(server).all.size], [0, '', null, 1]);
  };
  const onTerminal = async (more: string, times: number): Promise<void> => {
    const { store } = await scene();
    const { out } = await run('script', ['-qec', `'${process.execPath}' '${cliFile}' push --store '${store.dir}' ${more}`, '/dev/null']);
    assert.equal(out.match(says)?.length ?? 0, times, more);
  };
  // `script` of util-linux gives a command a terminal. Other systems have another one, so there this part is left out.
  const there = (await run('script', ['--version'])).out.includes('util-linux');
  await Promise.all([plain(), ...(there ? [onTerminal('', 1), onTerminal('> /dev/null', 1), onTerminal('--json', 0), onTerminal('2> /dev/null', 0)] : [])]);
});
