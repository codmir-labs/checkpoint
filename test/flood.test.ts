import assert from 'node:assert/strict';
import fs, { appendFileSync, readFileSync, statSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { join } from 'node:path';
import { test } from 'node:test';
import { fetchFrom, pull, readEvents, save, verify, type Fetched, type FetchOptions, type Limits, type Sent, type Store } from '../src/index.ts';
import { writeOthers } from '../src/cli/server.ts';
import { readItems } from '../src/form/read.ts';
import { LIMITS } from '../src/remote/ask.ts';
import { cli, draft, refusal, task } from './help.ts';
import { smallServer, type SmallServer } from './small-server.ts';
import { endAt, key, makeChain, own, putOnLine, quick, remake, storeAt } from './two-computers.ts';

// In a shared place anybody can make a list too long, or send more than one call brings. None of that keeps the others away.

/** A chain that no other one shares a checkpoint with. */
function chainOf(name: string, count: number): Sent[] {
  const root = remake(makeChain(1)[0]!, { 'state.md': `The line ${name}.\n` });
  return [root, ...makeChain(count - 1, root.id, readItems(root.files['items.jsonl']))];
}
const goOn = (chain: Sent[], count: number): Sent[] => makeChain(count, chain.at(-1)!.id, readItems(chain.at(-1)!.files['items.jsonl']));
const at = (limits: Partial<Limits>, more: FetchOptions = {}): FetchOptions => ({ ...more, limits: { ...quick.limits, ...limits } });
const states = ({ lines }: Fetched): Record<string, string> => Object.fromEntries(lines.map(({ line, state }) => [line, state]));
const problemOf = ({ lines }: Fetched, name: string): string | undefined => lines.find(({ line }) => line === name)!.problem;
const textsAsked = (server: SmallServer, from = 0): number => server.seen.slice(from).filter(({ path }) => path.includes('/files')).length;
const sound = async (store: Store): Promise<void> => assert.deepEqual((await verify(store)).problems, []);

const TOO_LONG = (what: string): string => `The list of the server ${what}, and one fetch reads no more. This line needs something that stands below that. So long a list is no ordinary work: tell whoever runs the server.`;

/** From the oldest row on: two lines, a flood of 60, one line that goes on behind it, and one that begins there. Ten rows are in an answer. */
async function flooded() {
  const server = await smallServer(key);
  server.rowsMost = 10;
  const [old, main] = [chainOf('old', 5), chainOf('main', 3)];
  putOnLine(server, 'old', old);
  putOnLine(server, 'main', main);
  putOnLine(server, 'flood', chainOf('flood', 60));
  putOnLine(server, 'main', goOn(main, 2));
  putOnLine(server, 'top', chainOf('top', 1));
  return { server, store: await storeAt(server) };
}

test('a line that makes the list too long keeps only itself away, also from what stands below it', async () => {
  const { server, store } = await flooded();
  const first = await fetchFrom(store, at({ rows: 30 }));
  assert.deepEqual(states(first), { old: 'new', main: 'new', flood: 'refused', top: 'new' });
  assert.equal(problemOf(first, 'flood'), TOO_LONG('has more than 30 rows'));
  assert.equal(first.checkpoints, 11);
  await sound(store);
  // The rows that are not read are never asked for of the flood, so each later call costs the same pieces of the list and no text.
  const from = server.seen.length;
  assert.deepEqual(states(await fetchFrom(store, at({ rows: 30 }))), { old: 'same', main: 'same', flood: 'refused', top: 'same' });
  assert.deepEqual([textsAsked(server, from), server.seen.length - from], [0, 4]);
  // With a limit that it keeps, the flood comes too.
  assert.equal(states(await fetchFrom(store, quick))['flood'], 'new');
  await sound(store);
});

test('what stands in the part of the list that was read comes, whichever limit ended it', async () => {
  for (const [limits, what] of [[{ rows: 30, pages: 5 }, 'comes in more than 4 pieces'], [{ pages: 3 }, 'comes in more than 2 pieces'], [{ parents: 25, pages: 4 }, 'names more than 25 parents']] as const) {
    const { server, store } = await flooded();
    const fetched = await fetchFrom(store, at(limits, { line: 'main' }));
    assert.equal(states(fetched)['top'], 'new', what);
    assert.equal(states(fetched)['flood'], 'refused', what);
    if (what.startsWith('comes')) {
      // Of the answers that one call reads only one is left for what stands below, and main needs three.
      assert.deepEqual([states(fetched), problemOf(fetched, 'main')], [{ old: 'refused', main: 'refused', flood: 'refused', top: 'new' }, TOO_LONG(what)]);
      assert.equal(textsAsked(server), 1 + 1);
    }
    await sound(store);
  }
});

test('a list in small pieces or with many parents leaves room for the texts of the line that somebody waits for', async () => {
  for (const limits of [{ pages: 20 }, { parents: 25 }]) {
    const { server, store } = await flooded();
    server.rowsMost = 2;
    const { result, new_here } = await pull(store, at(limits));
    assert.deepEqual([result, new_here], ['moved', 5], JSON.stringify(limits));
    // All requests together are no more than that.
    if (limits.pages) assert.ok(server.seen.length - textsAsked(server) + 3 <= limits.pages, `${server.seen.length}`);
    await sound(store);
  }
});

/** Twelve long lines and a short one, all of them below a flood. */
async function deep() {
  const server = await smallServer(key);
  server.rowsMost = 10;
  for (let n = 0; n < 12; n++) putOnLine(server, `long-${n}`, chainOf(`long-${n}`, 20));
  putOnLine(server, 'short', chainOf('short', 3));
  putOnLine(server, 'flood', chainOf('flood', 60));
  return { server, store: await storeAt(server) };
}

test('below the list each line has its turn, so a short one comes beside many long ones', async () => {
  const { server, store } = await deep();
  // Four pieces of the list, and a fifth of what is left for texts of lines that nobody here knows: each of the thirteen gets four turns, and the short one needs three.
  const fetched = await fetchFrom(store, at({ rows: 30, pages: 4 + 300 }));
  assert.deepEqual(fetched.lines.filter(({ state }) => state === 'new').map(({ line }) => line), ['short']);
  assert.equal(textsAsked(server), 60 + 3);
  await sound(store);
});

test('below the list the line that somebody waits for comes first, and then those that came before', async () => {
  const { server, store } = await deep();
  const few = { rows: 30, pages: 4 + 25 };
  const { result, new_here } = await pull(store, { ...at(few), branch: 'long-7' });
  assert.deepEqual([result, new_here], ['moved', 20]);
  // It goes on, and a new flood is above it. Nobody names it now, and it comes all the same.
  const chain = chainOf('long-7', 20);
  putOnLine(server, 'long-7', goOn(chain, 15));
  putOnLine(server, 'flood', chainOf('another flood', 60));
  const fetched = await fetchFrom(store, at({ rows: 30, pages: 4 + 17 }));
  assert.deepEqual(fetched.lines.filter(({ state }) => state === 'moved').map(({ line }) => line), ['long-7']);
  await sound(store);
});

test('below the list the line that somebody waits for shares its turn with no other one that came before', async () => {
  const server = await smallServer(key);
  server.rowsMost = 10;
  const names = ['main', ...Array.from({ length: 12 }, (_, n) => `known-${n}`)];
  const chains = new Map(names.map((name) => [name, chainOf(name, 1)]));
  chains.forEach((chain, name) => putOnLine(server, name, chain));
  const store = await storeAt(server);
  await fetchFrom(store, quick);
  // All of them go on, below a flood.
  chains.forEach((chain, name) => putOnLine(server, name, goOn(chain, 12)));
  putOnLine(server, 'flood', chainOf('flood', 60));
  const few = at({ rows: 30, pages: 4 + 40 });
  assert.equal(states(await fetchFrom(store, few))['main'], 'refused');
  const { result, new_here } = await pull(store, { ...few, branch: 'main' });
  assert.deepEqual([result, new_here], ['moved', 13]);
  await sound(store);
});

test('the texts below the list have a limit for their bytes and for the parents that they name', async () => {
  for (const limits of [{ fetchBytes: 60_000 }, { parents: 40 }]) {
    const { server, store } = await deep();
    await fetchFrom(store, at({ rows: 30, ...limits }));
    assert.ok(textsAsked(server) < 60, `${JSON.stringify(limits)} ${textsAsked(server)}`);
  }
});

test('a fault below the list keeps its own line away, and is named as it is above', async () => {
  const { server, store } = await flooded();
  const [root, next, last] = chainOf('odd', 3) as [Sent, Sent, Sent];
  const { all } = own(server);
  const rows = [...all];
  // These two stand below all others.
  all.clear();
  const gone = chainOf('gone', 2);
  const other = chainOf('other', 2);
  putOnLine(server, 'odd', [root, next, last]);
  putOnLine(server, 'gone', gone);
  putOnLine(server, 'other', other);
  all.get(gone[0]!.id)!.removed = '2026-01-05T10:00:00Z';
  rows.forEach(([id, one]) => all.set(id, one));
  server.trouble = ({ path }) => {
    if (path.includes(next.id)) return { do: 'answer', status: 503, body: { code: 'unreadable' } };
    return path.includes(other[1]!.id) ? { do: 'answer', status: 200, body: { ...root } } : null;
  };
  const fetched = await fetchFrom(store, at({ rows: 30 }));
  assert.deepEqual(states(fetched), { old: 'new', main: 'new', flood: 'refused', top: 'new', odd: 'refused', gone: 'incomplete', other: 'refused' });
  assert.deepEqual(fetched.lines.filter(({ line }) => ['odd', 'other'].includes(line)).map(({ checkpoint, problem }) => [checkpoint, problem]), [
    [next.id, 'It says that it cannot read this one, and whoever runs it can look why. A computer that has it goes on as before.'],
    [other[1]!.id, 'The answer holds another one.'],
  ]);
  await sound(store);
  // A key that ends there is said as that.
  let texts = 0;
  server.trouble = ({ path }) => (texts > 0 || path.includes('/files') ? (texts++, { do: 'answer', status: 404, body: {} }) : null);
  assert.match((await refusal(fetchFrom(store, at({ rows: 30 })))).message, /^The server "home" has nothing at this address for your key\./);
});

const LATE = (size: string): string => `More than ${size} came in this call, and this line was not whole by then. What came is kept: fetch again if you expect so much.`;

test('when too much came, the lines that are whole move, and those that need the least come first', async () => {
  const server = await smallServer(key);
  putOnLine(server, 'long', chainOf('long', 40));
  putOnLine(server, 'six', chainOf('six', 6));
  putOnLine(server, 'one', chainOf('one', 1));
  putOnLine(server, 'longer', chainOf('longer', 50));
  const store = await storeAt(server);
  const some = at({ fetchBytes: 20_000 });
  const first = await fetchFrom(store, some);
  assert.deepEqual(states(first), { long: 'refused', six: 'new', one: 'new', longer: 'refused' });
  assert.equal(problemOf(first, 'long'), LATE('20 KB'));
  await sound(store);
  assert.equal(readEvents(store).length, 7);
  // What came is kept, so some calls bring all of it.
  let count = 0;
  while (Object.values(states(await fetchFrom(store, at({ fetchBytes: 100_000 })))).includes('refused')) assert.ok(++count < 20);
  assert.ok(count > 1, `${count}`);
  await sound(store);
});

test('answers that nobody can use take the room of no line that came before or that somebody waits for', async () => {
  const server = await smallServer(key);
  const [main, work] = [chainOf('main', 2), chainOf('work', 8)];
  putOnLine(server, 'main', main);
  const store = await storeAt(server);
  await fetchFrom(store, quick);
  for (let n = 0; n < 30; n++) putOnLine(server, `flood-${n}`, chainOf(`flood-${n}`, 1));
  const floods = new Set([...own(server).lines].filter(([name]) => name.startsWith('flood')).map(([, { end }]) => end));
  putOnLine(server, 'main', goOn(main, 8));
  putOnLine(server, 'work', work);
  server.trouble = ({ path }) => (path.includes('/files') && floods.has(path.slice(1, 41)) ? { do: 'endless' } : null);
  const limits = { answerBytes: 50_000, fetchBytes: 300_000 };
  // Nobody here knows the line work, and each one of the flood needs less.
  const fetched = await fetchFrom(store, at(limits));
  assert.deepEqual([states(fetched)['main'], states(fetched)['work']], ['moved', 'refused']);
  const pulled = await pull(store, { ...at(limits), branch: 'work' });
  assert.deepEqual([pulled.result, pulled.new_here], ['moved', 8]);
  await sound(store);
});

test('known lines with texts that nobody can use take the room of no line that has a branch here, call after call', async () => {
  const server = await smallServer(key);
  const main = chainOf('main', 2);
  putOnLine(server, 'main', main);
  const flood = Array.from({ length: 30 }, (_, n) => chainOf(`flood-${n}`, 1));
  flood.forEach((chain, n) => putOnLine(server, `flood-${n}`, chain));
  const store = await storeAt(server);
  await pull(store, quick);
  // By now all of them are known here, and each one needs one checkpoint.
  const long = new Set(flood.map((chain, n) => {
    const more = goOn(chain, 1);
    putOnLine(server, `flood-${n}`, more);
    return more[0]!.id;
  }));
  putOnLine(server, 'main', goOn(main, 1));
  server.trouble = ({ path }) => (path.includes('/files') && long.has(path.slice(1, 41)) ? { do: 'endless' } : null);
  const fetched = await fetchFrom(store, at({ answerBytes: 50_000, fetchBytes: 300_000 }));
  assert.deepEqual([states(fetched)['main'], fetched.lines.filter(({ late }) => late).length > 10], ['moved', true]);
  await sound(store);
});

const SLOW = 'Your connection is too slow for a text on this line or on the lines before it: what one request asks for has to come within a minute, and it did not when it was asked for alone either. What came is kept. A faster connection brings the rest.';

test('a connection that is too slow for six long texts at once brings them one after the other', async () => {
  const server = await smallServer(key);
  for (let n = 0; n < 8; n++) putOnLine(server, `long-${n}`, chainOf(`long-${n}`, 1));
  // The first six do not come beside each other. Behind them no other one is asked for before the last one is here.
  let texts = 0;
  let atOnce = 0;
  let open = 0;
  server.trouble = ({ path }) => {
    if (!path.includes('/files')) return null;
    if (texts++ < 6) return { do: 'half', rest: new Promise(() => {}) };
    atOnce = Math.max(atOnce, ++open);
    return { do: 'late', until: new Promise<void>((resolve) => setTimeout(() => (open--, resolve()), 50)) };
  };
  const store = await storeAt(server);
  const { checkpoints, lines } = await fetchFrom(store, at({ timeoutMs: 1000 }));
  assert.deepEqual([checkpoints, lines.every(({ state }) => state === 'new'), textsAsked(server), atOnce], [8, true, 6 + 6 + 2, 1]);
  await sound(store);
});

test('texts that come too slowly keep only their own lines away, and what is whole by then moves', async () => {
  const server = await smallServer(key);
  const main = chainOf('main', 2);
  putOnLine(server, 'main', main);
  const store = await storeAt(server);
  await fetchFrom(store, quick);
  putOnLine(server, 'main', goOn(main, 1));
  for (let n = 0; n < 30; n++) putOnLine(server, `long-${n}`, chainOf(`long-${n}`, 1));
  const slow = new Set([...own(server).lines].filter(([name]) => name.startsWith('long')).map(([, { end }]) => end));
  server.trouble = ({ path }) => (path.includes('/files') && slow.has(path.slice(1, 41)) ? { do: 'half', rest: new Promise(() => {}) } : null);
  const from = server.seen.length;
  const fetched = await fetchFrom(store, at({ timeoutMs: 1000 }));
  assert.deepEqual([states(fetched)['main'], states(fetched)['long-0'], problemOf(fetched, 'long-0'), fetched.lines.filter(({ late }) => late).length], ['moved', 'refused', SLOW, 30]);
  // Six at once, three of them alone, and then nobody waits for the others.
  assert.equal(textsAsked(server, from), 6 + 3);
  // A server that gives nothing of them is not there, and then nobody asks for one alone.
  server.trouble = ({ path }) => (path.includes('/files') ? { do: 'silent' } : null);
  assert.match((await refusal(fetchFrom(store, at({ timeoutMs: 300 })))).message, /did not answer in time, twice/);
  await sound(store);
});

test('fetch says how a line comes that a limit kept away', async () => {
  const server = await smallServer(key);
  putOnLine(server, 'main', chainOf('main', 10));
  const late = ({ lines }: Fetched): string[] => lines.filter((one) => one.late).map(({ line }) => line);
  for (const limits of [{ fetchBytes: 1 }, { eventBytes: 1000 }]) {
    const fetched = await fetchFrom(await storeAt(server), at(limits));
    assert.deepEqual([states(fetched), late(fetched)], [{ main: 'refused' }, ['main']]);
    assert.equal(writeOthers(fetched), '`checkpoint pull home --branch <line>` lets the line that you need go first.\n');
    assert.match(writeOthers({ ...fetched, whose: 'shared' }), /^`checkpoint pull home --branch <line> --shared` lets/);
  }
  // The order does not help the one that had the first turn, one that is too long itself, and nobody when the file of the events is full.
  for (const limits of [{ fetchBytes: 1 }, { eventBytes: 10 }]) assert.deepEqual(late((await pull(await storeAt(server), at(limits))).fetched), [], JSON.stringify(limits));
  const { store } = await flooded();
  assert.deepEqual(late(await fetchFrom(store, at({ rows: 30, pages: 5 }))), ['old', 'main']);
  const full = await storeAt(server);
  await save(full, draft('Mine', [task('a')]));
  assert.deepEqual(late(await fetchFrom(full, at({ eventBytes: 100 }))), []);
  // A fault goes away by no other order, and when all came there is nothing to say.
  const all = await fetchFrom(await storeAt(server), quick);
  server.trouble = ({ path }) => (path.includes('/files') ? { do: 'answer', status: 503, body: { code: 'unreadable' } } : null);
  const wrong = await fetchFrom(await storeAt(server), quick);
  assert.deepEqual([states(all), writeOthers(all), states(wrong), writeOthers(wrong)], [{ main: 'new' }, '', { main: 'refused' }, '']);
});

test('with too many lines those come that this store knows, and the one that somebody waits for', async () => {
  const server = await smallServer(key);
  for (const name of ['main', 'mail']) putOnLine(server, name, chainOf(name, 2));
  const store = await storeAt(server);
  const few = at({ lines: 10 });
  await fetchFrom(store, few);
  for (let n = 0; n < 8; n++) putOnLine(server, `l${n}`, chainOf(`l${n}`, 1));
  assert.equal((await fetchFrom(await storeAt(server), few)).not_looked_at, 0);
  putOnLine(server, 'l8', chainOf('l8', 1));
  putOnLine(server, 'mail', goOn(chainOf('mail', 2), 1));
  const fetched = await fetchFrom(store, few);
  assert.deepEqual([states(fetched), fetched.not_looked_at], [{ main: 'same', mail: 'moved' }, 9]);
  const pulled = await pull(store, { ...few, branch: 'l3' });
  assert.deepEqual([pulled.result, pulled.fetched.not_looked_at], ['moved', 8]);
  assert.equal((await pull(store, { ...few, branch: 'nowhere' })).result, 'no such line');
  // Those with a wrong name count too, and one that the list is wrong about is named when somebody here knows it.
  const other = await storeAt(server);
  server.trouble = ({ path }) => (path.startsWith('?') ? { do: 'change', body: (list) => ({ ...list, lines: [...Array.from({ length: 10 }, (_, n) => ({ name: `HEAD${n} `, end: endAt(server, 'main') })), { name: 'main', end: 7 }] }) } : null);
  assert.deepEqual([(await fetchFrom(other, few)).lines, (await fetchFrom(other, few)).not_looked_at], [[], 11]);
  assert.deepEqual([states(await fetchFrom(store, few)), (await fetchFrom(store, few)).not_looked_at], [{ main: 'refused' }, 10]);
  await sound(store);
});

test('the command says how many lines it did not look at, and how one of them comes', async () => {
  const server = await smallServer(key);
  const chain = chainOf('main', 1);
  putOnLine(server, 'main', chain, 'shared');
  const { dir } = await storeAt(server);
  for (let n = 0; n < 10_000; n++) own(server, 'shared').lines.set(`l${n}`, { end: chain[0]!.id, moved: '' });
  const { code, out, err } = await cli(['fetch', '--shared', '--store', dir]);
  const said = 'home has more lines than one fetch goes through, so only those that this store knows already were looked at. 10,001 other lines did not come. `checkpoint pull home --branch <line> --shared` brings one of them, and whoever runs the server can look who made so many.\n';
  assert.deepEqual([code, out, err], [1, 'Nothing new came from home.\n', said]);
  const pulled = await cli(['pull', 'home', '--shared', '--store', dir]);
  assert.deepEqual([pulled.code, pulled.err], [0, '']);
  const json = await cli(['fetch', '--shared', '--json', '--store', dir]);
  const { lines, not_looked_at } = JSON.parse(json.out) as Fetched;
  assert.deepEqual([json.code, json.err, lines.map(({ line }) => line), not_looked_at], [1, '', ['main'], 10_000]);
});

test('when the events of others have used up the room, the line that somebody waits for still comes', async () => {
  const server = await smallServer(key);
  const main = chainOf('main', 2);
  putOnLine(server, 'main', main);
  putOnLine(server, 'flood', chainOf('flood', 20));
  const store = await storeAt(server);
  await fetchFrom(store, quick);
  const file = join(store.dir, 'events.jsonl');
  const eventBytes = statSync(file).size;
  putOnLine(server, 'main', goOn(main, 2));
  const fetched = await fetchFrom(store, at({ eventBytes }));
  assert.deepEqual([states(fetched)['main'], statSync(file).size], ['refused', eventBytes]);
  const pulled = await pull(store, at({ eventBytes }));
  assert.deepEqual([pulled.result, pulled.new_here, states(pulled.fetched)], ['moved', 4, { main: 'moved', flood: 'same' }]);
  assert.equal(readEvents(store).length, 24);
  // That room has an end too.
  putOnLine(server, 'main', goOn(goOn(main, 2), 120));
  const long = await pull(store, at({ eventBytes }));
  assert.equal(long.result, 'refused');
  assert.ok(statSync(file).size <= eventBytes * 5);
  assert.equal(LIMITS.eventBytes, 64 * 1024 ** 2);
  await sound(store);
});

test('two fetches at once do not fill the file of the events beyond its limit', async () => {
  const server = await smallServer(key);
  putOnLine(server, 'main', chainOf('main', 3));
  const write = fs.writeFileSync;
  const filled = async (bytes: number, eventBytes: number): Promise<{ state: string; size: number }> => {
    const store = await storeAt(server);
    const file = join(store.dir, 'events.jsonl');
    let first = true;
    // What another one writes between the count and the turn of this one.
    fs.writeFileSync = (path, ...more) => {
      if (first && String(path) === join(store.dir, 'events.writing')) {
        first = false;
        appendFileSync(file, `${'x'.repeat(bytes - 1)}\n`);
      }
      write(path, ...more);
    };
    syncBuiltinESMExports();
    try {
      const { lines } = await fetchFrom(store, at({ eventBytes }));
      return { state: lines[0]!.state, size: statSync(file).size };
    } finally {
      fs.writeFileSync = write;
      syncBuiltinESMExports();
    }
  };
  const all = await storeAt(server);
  await fetchFrom(all, quick);
  const needs = readFileSync(join(all.dir, 'events.jsonl')).length;
  assert.deepEqual(await filled(1000, needs + 1000), { state: 'new', size: needs + 1000 });
  assert.deepEqual(await filled(1001, needs + 1000), { state: 'refused', size: 1001 });
});
