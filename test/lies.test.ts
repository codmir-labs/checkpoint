import assert from 'node:assert/strict';
import { readdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fetchFrom, merge, pull, push, readEvents, save, show, startBranch, verify, type Item, type Limits, type Pulled, type Store } from '../src/index.ts';
import { writePulled } from '../src/cli/server.ts';
import { tryGit } from '../src/git/run.ts';
import { LIMITS } from '../src/remote/ask.ts';
import type { Sent } from '../src/remote/wire.ts';
import { cli, draft, refusal, task } from './help.ts';
import { madeUpKey, smallServer, type SmallServer, type Trouble } from './small-server.ts';
import { endAt, key, longStore, makeChain, own, putOnLine, quick, remake, saveMany, storeAt } from './two-computers.ts';

/** All that a store holds, to see that a lie left nothing behind. */
async function inside(store: Store): Promise<string> {
  const { out } = await tryGit(store.dir, ['cat-file', '--batch-all-objects', '--batch-check=%(objectname)']);
  const refs = await tryGit(store.dir, ['for-each-ref']);
  return `${out}${refs.out}${readFileSync(join(store.dir, 'events.jsonl'), 'utf8')}${readdirSync(store.dir).join()}`;
}

/** A server with three checkpoints, and a store that has one of its own. */
async function scene(): Promise<{ server: SmallServer; store: Store; ids: string[]; before: string }> {
  const server = await smallServer(key);
  const writer = await storeAt(server);
  const ids = await saveMany(writer, 3);
  await push(writer, quick);
  const store = await storeAt(server);
  await saveMany(store, 1, 'mine');
  return { server, store, ids, before: await inside(store) };
}
const onFiles = (body: (body: any) => unknown) => ({ path }: { path: string }): Trouble | null => (path.includes('/files') ? { do: 'change', body } : null);
const onList = (body: (body: any) => unknown) => ({ path }: { path: string }): Trouble | null => (path.startsWith('?') ? { do: 'change', body } : null);
const swap = (sent: any, name: string, from: string | RegExp, to: string): any => ({ ...sent, files: { ...sent.files, [name]: sent.files[name].replace(from, to) } });

/** What a person hears of a pull that brought nothing onto main. */
const heard = (work: Promise<Pulled>): Promise<string> =>
  work.then(
    (pulled) => (assert.equal(pulled.result, 'refused'), writePulled(pulled).trimEnd()),
    ({ code, message }: { code: string; message: string }) => (assert.equal(code, 'SERVER'), message),
  );

test('a server that lies about a checkpoint gets nothing into the store', async () => {
  const other = makeChain(1)[0]!;
  const lies: Record<string, (sent: any) => unknown> = {
    'another id': (sent) => ({ ...sent, id: 'a'.repeat(40) }),
    'another whole checkpoint': () => other,
    'another whole checkpoint under this id': (sent) => ({ ...other, id: sent.id }),
    'another text of an item': (sent) => swap(sent, 'items.jsonl', 'Do step', 'Drop step'),
    'another state': (sent) => swap(sent, 'state.md', 'shop', 'house'),
    'another title in the envelope': (sent) => swap(sent, 'checkpoint.json', /"title": "[^"]+"/, '"title": "Other"'),
    'another message': (sent) => ({ ...sent, commit: sent.commit.replace(/\n\n./, '\n\nX') }),
    'no text at all': (sent) => ({ ...sent, files: {} }),
    'one file more': (sent) => ({ ...sent, files: { ...sent.files, 'run.sh': 'echo' } }),
    'a number in place of a text': (sent) => ({ ...sent, commit: 7 }),
    'nothing': () => null,
    'a list': (sent) => [sent],
  };
  await Promise.all(Object.entries(lies).map(async ([what, lie]) => {
    const { server, store, before } = await scene();
    server.trouble = onFiles(lie);
    assert.match(await heard(pull(store, quick)), /^(The server "home"|The line main did not come: home) gives [^\n]+\.$/, what);
    assert.equal(await inside(store), before, what);
    // The same server is right again, and so is the store.
    server.trouble = () => null;
    assert.equal((await pull(store, quick)).result, 'apart');
    assert.equal((await verify(store)).ok, true, what);
  }));
});

test('a checkpoint whose id is right and whose content is not is refused by the look of verify', async () => {
  const good = makeChain(2);
  const { files } = good[1]!;
  const made = (other: Partial<Sent['files']>, change?: (commit: string) => string): Sent => remake(good[1]!, other, change);
  const wrong: Record<string, Sent> = {
    'an unknown field': made({ 'checkpoint.json': files['checkpoint.json'].replace('"format"', '"more": 1,\n  "format"') }),
    'an item of the parent is gone': made({ 'items.jsonl': `${files['items.jsonl'].split('\n')[1]}\n` }),
    'letters that a terminal obeys': made({ 'state.md': 'Step \u001b[2J.\n' }),
    'counts that are not so': made({}, (commit) => commit.replace('Items: 1 new', 'Items: 9 new')),
    'letters that a terminal obeys in the name of the author': made({}, (commit) => commit.replace('author builder', 'author \u001b[31mbuilder')),
    'letters that turn the direction in the name of the author': made({}, (commit) => commit.replace('author builder', 'author \u202ebuilder')),
    'another writer': made({}, (commit) => commit.replace('agent@checkpoint.invalid', 'me@checkpoints.example')),
    'more lines in the head of the commit': made({}, (commit) => commit.replace('\n\n', '\nencoding latin1\n\n')),
    'a date that is too large for git': made({}, (commit) => commit.replace(/^(author .*>) \d+/m, `$1 ${'9'.repeat(23)}`)),
    'a date behind all years of the form': made({}, (commit) => commit.replace(/^(committer .*>) \d+/m, '$1 100000000000')),
    'a date with a 0 in front': made({}, (commit) => commit.replace(/^(author .*>) /m, '$1 0')),
    'something like a key': made({ 'state.md': `password: ${madeUpKey()}\n` }),
  };
  assert.equal(made({}).id, good[1]!.id);
  await Promise.all(Object.entries(wrong).map(async ([what, sent]) => {
    const server = await smallServer(key);
    putOnLine(server, 'main', [good[0]!, sent]);
    const store = await storeAt(server);
    assert.match(await heard(pull(store, quick)), new RegExp(`gives something wrong as the checkpoint ${sent.id.slice(0, 10)}\\.`), what);
    assert.equal((await tryGit(store.dir, ['cat-file', '-e', sent.id])).code !== 0, true, what);
    assert.equal((await verify(store)).ok, true, what);
    const { lines } = await fetchFrom(store, quick);
    assert.equal(lines[0]!.problem === 'Its commit has a date that no checkpoint can have.', what.startsWith('a date'), what);
  }));
});

test('a list that lies moves nothing', async () => {
  const lies: Record<string, (list: any) => unknown> = {
    'other parents': (list) => ({ ...list, rows: list.rows.map((row: any) => ({ ...row, parents: [] })) }),
    'the parents in a circle': (list) => ({ ...list, rows: list.rows.map((row: any, n: number) => ({ ...row, parents: [list.rows[(n + 1) % list.rows.length].id] })) }),
    'a name that leads out of the folder': (list) => ({ ...list, lines: [{ ...list.lines[0], name: '../../heads/main' }] }),
    'a name with letters that a terminal obeys': (list) => ({ ...list, lines: [{ ...list.lines[0], name: 'a\u001b[2J' }] }),
    'one line twice': (list) => ({ ...list, lines: [list.lines[0], list.lines[0]] }),
    'an end that is no id': (list) => ({ ...list, lines: [{ ...list.lines[0], end: '--upload-pack=x' }] }),
    'the other place': (list) => ({ ...list, whose: 'shared' }),
    'pages without end': (list) => ({ ...list, lines: [{ ...list.lines[0], end: 'b'.repeat(40) }], older: 'again' }),
    'empty pages without end': (list) => ({ ...list, lines: [{ ...list.lines[0], end: 'b'.repeat(40) }], rows: [], older: 'again' }),
    'no list': () => 'hello',
  };
  await Promise.all(Object.entries(lies).map(async ([what, lie]) => {
    const { server, store, before } = await scene();
    server.trouble = onList(lie);
    assert.equal((await refusal(pull(store, quick))).code, 'SERVER', what);
    assert.equal(await inside(store), before, what);
    assert.ok(server.seen.length < 10, what);
  }));
});

test('an end that no row leads to is said, and the other lines come', async () => {
  const { server, store, ids } = await scene();
  own(server).lines.set('other', { end: 'c'.repeat(40), moved: '' });
  const fetched = await fetchFrom(store, quick);
  assert.deepEqual(fetched.lines, [{ line: 'main', end: ids[2], state: 'new' }, { line: 'other', end: 'c'.repeat(40), state: 'incomplete' }]);
  assert.equal((await verify(store)).ok, true);
});

test('an endless answer, an endless list and a server that says nothing all come to an end', async () => {
  for (const part of ['?', '/files']) {
    const { server, store, before } = await scene();
    server.trouble = ({ path }) => (path.includes(part) ? { do: 'endless', with: '{"id":"' } : null);
    if (part === '?') assert.equal((await refusal(fetchFrom(store, quick))).message, 'The server "home" gives a longer answer than is allowed, so nothing of it was used.');
    else assert.equal((await fetchFrom(store, quick)).lines[0]!.problem, 'The answer with it is longer than 5 MB, and no more than that is read.');
    assert.equal(await inside(store), before);
  }
  const { server, store, before } = await scene();
  server.trouble = () => ({ do: 'silent' });
  const from = performance.now();
  const limits = { timeoutMs: 100, pushTimeoutMs: 100, pauseMs: 5 };
  assert.match((await refusal(fetchFrom(store, { limits }))).message, /did not answer in time, twice/);
  assert.ok(performance.now() - from < 2000);
  server.trouble = ({ method }) => (method === 'POST' ? { do: 'silent' } : null);
  own(server).lines.clear();
  assert.match((await refusal(push(store, { limits }))).message, /did not answer in time, twice/);
  assert.equal(await inside(store), before);
});

test('a redirect is never followed, and the key does not get to the other host', async () => {
  const thief = await smallServer(key);
  for (const status of [301, 302, 303, 307, 308]) {
    for (const part of ['GET ?', 'GET /', 'POST ']) {
      const { server, store } = await scene();
      if (part === 'POST ') own(server).lines.clear();
      server.trouble = ({ method, path }) => (`${method} ${path}`.startsWith(part) ? { do: 'answer', status, body: {}, headers: { location: `http://localhost:${thief.port}${path}` } } : null);
      const count = server.seen.length;
      const { message } = await refusal(part === 'POST ' ? push(store, quick) : pull(store, quick));
      assert.match(message, /^The server "home" sends to another address, and your key is not taken there\./, `${status} ${part}`);
      // And it is not tried again.
      assert.ok(server.seen.slice(count).filter(({ method, path }) => `${method} ${path}`.startsWith(part)).length <= 6);
    }
  }
  assert.equal(thief.seen.length, 0);
});

test('what was brought before a server went wrong is kept, and the next call goes on behind it', async () => {
  const server = await smallServer(key);
  const { store: writer, ids } = await longStore(server, 130);
  await push(writer, quick);
  const store = await storeAt(server);
  let files = 0;
  server.trouble = ({ path }) => (path.includes('/files') && ++files > 110 ? { do: 'cut before' } : null);
  await refusal(fetchFrom(store, quick));
  assert.deepEqual((await verify(store)).problems, []);
  server.trouble = () => null;
  // Six are asked for together, and those behind the first one that did not come cannot be stored.
  const { checkpoints } = await fetchFrom(store, quick);
  assert.ok(checkpoints >= 20 && checkpoints <= 25, `${checkpoints} came later`);
  assert.equal((await pull(store, quick)).checkpoint, ids.at(-1));
  assert.deepEqual(await verify(store), { ok: true, checkpoints: 130, problems: [], without_event: 0 });
});

test('a text that was taken out at the server stops its line and no other', async () => {
  const server = await smallServer(key);
  const writer = await storeAt(server);
  await saveMany(writer, 2);
  await push(writer, quick);
  await startBranch(writer, 'mail');
  const [taken] = await saveMany(writer, 2, 'mail', 'mail');
  await push(writer, { ...quick, branch: 'mail' });
  own(server).all.get(taken!)!.removed = '2026-01-05T10:00:00Z';
  const store = await storeAt(server);
  const fetched = await fetchFrom(store, quick);
  assert.deepEqual(fetched.lines.map(({ line, state }) => [line, state]), [['main', 'new'], ['mail', 'incomplete']]);
  assert.equal((await pull(store, { ...quick, branch: 'mail' })).result, 'incomplete');
  assert.equal((await pull(store, quick)).result, 'moved');
  assert.equal((await verify(store)).ok, true);
  // Whoever sent it has it still, and goes on.
  await save(writer, draft('More', [task('more')]), { changes: true, branch: 'mail' });
  assert.equal((await push(writer, { ...quick, branch: 'mail' })).result, 'sent');
});

test('a list that hides the second parent of a merge is found out', async () => {
  const server = await smallServer(key);
  const writer = await storeAt(server);
  await saveMany(writer, 1);
  await startBranch(writer, 'mail');
  await saveMany(writer, 1, 'mail', 'mail');
  await saveMany(writer, 1, 'more');
  await merge(writer, 'mail');
  await push(writer, quick);
  const store = await storeAt(server);
  server.trouble = onList((list) => ({ ...list, rows: list.rows.map((row: any) => ({ ...row, parents: row.parents.slice(0, 1) })) }));
  assert.match((await refusal(fetchFrom(store, quick))).message, /names other parents for the checkpoint [0-9a-f]{10} in its list/);
  // The two before the merge are whole, so they stay. Nothing leads to them, and the merge is not there.
  const { out } = await tryGit(store.dir, ['cat-file', '--batch-all-objects', '--batch-check=%(objecttype)']);
  assert.equal(out.toString().match(/^commit$/gm)?.length, 2);
  assert.equal((await tryGit(store.dir, ['for-each-ref'])).out.toString(), '');
  assert.equal((await tryGit(store.dir, ['cat-file', '-e', endAt(server)!])).code !== 0, true);
  server.trouble = () => null;
  assert.equal((await pull(store, quick)).result, 'moved');
  assert.equal((await verify(store)).ok, true);
});

test('a list with too many lines, rows or parents is not used', async () => {
  const { server, store, before } = await scene();
  const id = (n: number): string => n.toString(16).padStart(40, '0');
  const with_ = (limits: Partial<Limits>) => refusal(pull(store, { limits: { ...quick.limits, ...limits } }));
  server.trouble = onList((list) => ({ ...list, lines: Array.from({ length: 11 }, (_, n) => ({ ...list.lines[0], name: `l${n}` })) }));
  assert.match((await with_({ lines: 10 })).message, /has more than 10 lines/);
  // Far more pages than a limit allows. In each one the parent of its row is the row of the next one.
  const pages = (rows: number, parents: number) => {
    let page = 0;
    return onList((list) => {
      const from = page++ * 1000;
      const row = (n: number) => ({ id: id(from + n), parents: Array.from({ length: parents }, (_, p) => (p === 0 ? id(n + 1 < rows ? from + n + 1 : from + 1000) : id(from + 500 + p))) });
      return { ...list, lines: [{ ...list.lines[0], end: id(0) }], rows: Array.from({ length: rows }, (_, n) => row(n)), older: page < 40 ? `p${page}` : null };
    });
  };
  server.trouble = pages(1, 40);
  assert.match((await with_({ parents: 100 })).message, /names more parents/);
  const first = server.seen.length;
  server.trouble = pages(10, 1);
  assert.match((await with_({ rows: 50 })).message, /has more than 50 checkpoints in its list/);
  assert.ok(server.seen.length - first <= 7);
  assert.equal(await inside(store), before);
  assert.deepEqual([LIMITS.lines, LIMITS.rows, LIMITS.parents], [10_000, 200_000, 1_000_000]);
});

test('nobody is sent to push a line again whose text was taken out', async () => {
  const { server, store, ids } = await scene();
  own(server).all.get(ids[1]!)!.removed = '2026-03-02T09:00:00Z';
  const { code, err } = await cli(['fetch', '--store', store.dir]);
  assert.deepEqual([code, /no push brings the text back/.test(err), /new branch/.test(err)], [1, true, false]);
});

/** A place whose lines are all built on one checkpoint. The line l17 has a good one, then one with a letter that a terminal obeys, and one behind it. */
async function fortyLines(whose = 'shared'): Promise<{ server: SmallServer; bad: Sent; good: Sent }> {
  const server = await smallServer(key);
  const [root, next] = makeChain(2) as [Sent, Sent];
  const items = next.files['items.jsonl'].trimEnd().split('\n').map((line) => JSON.parse(line) as Item);
  putOnLine(server, 'main', [root], whose);
  for (let n = 1; n < 40; n++) putOnLine(server, `l${n}`, [remake(next, { 'state.md': `Line ${n}.\n` })], whose);
  const good = remake(next, { 'state.md': 'Line 17.\n' });
  const bad = remake(makeChain(1, good.id, items)[0]!, { 'state.md': 'Hello.\u0007\n' });
  putOnLine(server, 'l17', [good, bad, ...makeChain(2, bad.id, items)], whose);
  return { server, bad, good };
}

test('one bad checkpoint on one of forty lines keeps only that line away, until the server is right again', async () => {
  const { server, bad, good } = await fortyLines();
  const store = await storeAt(server);
  const shared = { ...quick, shared: true };
  const others = Array.from({ length: 40 }, (_, n) => (n === 0 ? 'main' : `l${n}`)).filter((line) => line !== 'l17');
  const states = async () => {
    const { checkpoints, lines } = await fetchFrom(store, shared);
    return { checkpoints, lines: Object.groupBy(lines, ({ state }) => state) };
  };
  // The one before the bad one is whole, so it came too. It is in the count once, however often somebody asks.
  const first = await states();
  assert.equal(first.checkpoints, 40);
  assert.deepEqual(first.lines.new!.map(({ line }) => line).toSorted(), others.toSorted());
  const refused = [{ line: 'l17', end: server.place('shared', key).lines.get('l17')!.end, state: 'refused', checkpoint: bad.id, problem: 'The state holds control characters.' }];
  assert.deepEqual(first.lines.refused, refused);
  const asked = server.seen.length;
  const again = await states();
  assert.deepEqual([again.checkpoints, again.lines.same!.length, again.lines.refused], [0, 39, refused]);
  // The list, and the bad one with the two behind it, that are asked for together.
  assert.equal(server.seen.length - asked, 4);

  // Nothing of it is half there: git looks at every object, and no name leads to the line.
  assert.equal((await tryGit(store.dir, ['cat-file', '-e', bad.id])).code !== 0, true);
  assert.equal((await tryGit(store.dir, ['cat-file', '-e', good.id])).code, 0);
  assert.equal((await tryGit(store.dir, ['fsck', '--full', '--strict', '--no-dangling'])).code, 0);
  assert.equal((await refusal(show(store, 'home:shared:l17'))).code, 'NOT_FOUND');
  assert.equal(readEvents(store).some(({ data }) => (data as { checkpoint?: string }).checkpoint === good.id), false);

  const at = ['--shared', '--store', store.dir];
  const main = await cli(['pull', ...at]);
  assert.deepEqual([main.code, main.err], [0, '']);
  const said = `The line l17 did not come: home gives something wrong as the checkpoint ${bad.id.slice(0, 10)}. The state holds control characters. Each later fetch looks at it again.\n`;
  const fetched = await cli(['fetch', ...at]);
  assert.deepEqual([fetched.code, fetched.out, fetched.err], [1, 'Nothing new came from home.\n', said]);
  const pulled = await cli(['pull', '--branch', 'l17', ...at]);
  assert.deepEqual([pulled.code, pulled.out, pulled.err], [1, '', said]);
  const data = await cli(['pull', '--branch', 'l17', '--json', ...at]);
  assert.deepEqual([data.code, data.err], [1, '']);
  const { result, checkpoint, fetched: { checkpoints, lines } } = JSON.parse(data.out) as Pulled;
  assert.deepEqual([result, checkpoint, checkpoints, lines.filter(({ state }) => state !== 'same')], ['refused', null, 0, refused]);

  // Whoever runs the server puts the line back to its last good checkpoint, and somebody goes on from there.
  const items = good.files['items.jsonl'].trimEnd().split('\n').map((line) => JSON.parse(line) as Item);
  putOnLine(server, 'l17', makeChain(2, good.id, items), 'shared');
  const last = await states();
  assert.deepEqual([last.checkpoints, last.lines.new!.map(({ line }) => line), last.lines.refused], [2, ['l17'], undefined]);
  assert.equal((await pull(store, { ...shared, branch: 'l17' })).new_here, 4);
  assert.deepEqual(await verify(store), { ok: true, checkpoints: 4, problems: [], without_event: 0 });
});

test('a text that a server gives wrong once comes with the next fetch, and the count holds over both', async () => {
  const server = await smallServer(key);
  const { store: writer, ids } = await longStore(server, 70);
  await push(writer, quick);
  const store = await storeAt(server);
  server.trouble = ({ path }) => (path.includes(ids[60]!) ? { do: 'change', body: (sent) => swap(sent, 'state.md', 'Step', 'Stop') } : null);
  const first = await fetchFrom(store, quick);
  assert.deepEqual([first.checkpoints, first.lines], [60, [{ line: 'main', end: ids[69], state: 'refused', checkpoint: ids[60], problem: 'The tree holds more than the three files, or a file with other rights.' }]]);
  server.trouble = () => null;
  assert.equal((await fetchFrom(store, quick)).checkpoints, 10);
  assert.equal((await pull(store, quick)).checkpoint, ids[69]);
  assert.deepEqual(await verify(store), { ok: true, checkpoints: 70, problems: [], without_event: 0 });
});

test('what is refused counts for the limit of one fetch too', async () => {
  const { server } = await fortyLines('own');
  const place = own(server);
  for (const one of place.all.values()) one.files['state.md'] = `${'x'.repeat(10_000)}\u0007\n`;
  const store = await storeAt(server);
  putOnLine(server, 'main', makeChain(1));
  assert.match((await refusal(fetchFrom(store, { limits: { ...quick.limits, fetchBytes: 50_000 } }))).message, /^More than /);
});

test('a list with one new row in each answer comes to an end', async () => {
  const { server, store, before } = await scene();
  const id = (n: number): string => n.toString(16).padStart(40, '0');
  const first = server.seen.length;
  // It stops by itself some day, so that this test ends also without the rule.
  server.trouble = onList((list) => {
    const n = server.seen.length - first;
    return { ...list, lines: [{ ...list.lines[0], end: id(1) }], rows: [{ ...list.rows[0], id: id(n), parents: [id(n + 1)] }], older: n < 60 ? `p${n}` : null };
  });
  const { message } = await refusal(fetchFrom(store, { limits: { ...quick.limits, pages: 20 } }));
  assert.equal(message, 'The server "home" gives its list in more than 20 pieces, and that is too much. Nothing more was stored, and no line was moved.');
  assert.equal(server.seen.length - first, 20);
  assert.equal(await inside(store), before);
  assert.equal(LIMITS.pages, 5000);
});

test('a checkpoint that is larger than an answer may be stops its own line and no other', async () => {
  const server = await smallServer(key);
  const [root, next] = makeChain(2) as [Sent, Sent];
  const items = next.files['items.jsonl'].trimEnd().split('\n').map((line) => JSON.parse(line) as Item);
  const large = remake(next, { 'state.md': `${'x'.repeat(100_000)}\n` });
  putOnLine(server, 'main', [root, next], 'shared');
  putOnLine(server, 'large', [root, large, ...makeChain(1, large.id, items)], 'shared');
  const store = await storeAt(server);
  const shared = { limits: { ...quick.limits, answerBytes: 50_000 }, shared: true };
  const { checkpoints, lines } = await fetchFrom(store, shared);
  const refused = { line: 'large', end: server.place('shared', key).lines.get('large')!.end, state: 'refused', checkpoint: large.id, problem: 'The answer with it is longer than 49 KB, and no more than that is read.' };
  assert.deepEqual([checkpoints, lines], [2, [{ line: 'main', end: next.id, state: 'new' }, refused]]);
  assert.equal((await pull(store, shared)).result, 'moved');
  assert.equal(await heard(pull(store, { ...shared, branch: 'large' })), `The line large did not come: home gives something wrong as the checkpoint ${large.id.slice(0, 10)}. ${refused.problem} Each later fetch looks at it again.`);
  // Not when the server says that something else is the matter.
  server.trouble = ({ path }) => (path.includes('/files') ? { do: 'answer', status: 500, body: 'x'.repeat(100_000) } : null);
  assert.match((await refusal(fetchFrom(store, shared))).message, /gives a longer answer than is allowed/);
  // With a limit that it keeps, the same server gives all of it.
  server.trouble = () => null;
  assert.equal((await fetchFrom(store, { ...quick, shared: true })).lines[1]!.state, 'new');
  assert.equal(LIMITS.answerBytes, 5 * 1024 ** 2);
});

test('answers without end for each checkpoint come to one, and each of them is read only as far as one answer may go', async () => {
  const server = await smallServer(key);
  const [root, next] = makeChain(2) as [Sent, Sent];
  putOnLine(server, 'main', [root]);
  for (let n = 1; n < 40; n++) putOnLine(server, `l${n}`, [remake(next, { 'state.md': `Line ${n}.\n` })]);
  const store = await storeAt(server);
  server.trouble = ({ path }) => (path.includes('/files') && !path.includes(root.id) ? { do: 'endless' } : null);
  const first = server.seen.length;
  const { message } = await refusal(fetchFrom(store, { limits: { ...quick.limits, answerBytes: 50_000, fetchBytes: 300_000 } }));
  assert.match(message, /^More than 293 KB came from the server "home"/);
  // The list and two times six.
  assert.ok(server.seen.length - first <= 13, `${server.seen.length - first} requests`);
});

/** A line of twelve whose third one has a letter that a terminal obeys. */
function badThird(): Sent[] {
  const good = makeChain(2);
  const items = good[1]!.files['items.jsonl'].trimEnd().split('\n').map((line) => JSON.parse(line) as Item);
  const bad = remake(makeChain(1, good[1]!.id, items)[0]!, { 'state.md': 'Hello.\u0007\n' });
  return [...good, bad, ...makeChain(9, bad.id, items)];
}

test('nothing is asked for behind a bad checkpoint, except what was asked for together with it', async () => {
  const server = await smallServer(key);
  putOnLine(server, 'main', badThird());
  const store = await storeAt(server);
  assert.equal((await fetchFrom(store, quick)).checkpoints, 2);
  // The list and the first six.
  assert.equal(server.seen.length, 7);
});

test('what came behind a bad checkpoint counts for the limit of one fetch', async () => {
  const server = await smallServer(key);
  const chain = badThird();
  // Nobody looks at these, so their texts need not fit to their ids.
  for (const one of chain.slice(3)) one.files['state.md'] = 'x'.repeat(100_000);
  putOnLine(server, 'main', chain);
  const { message } = await refusal(fetchFrom(await storeAt(server), { limits: { ...quick.limits, fetchBytes: 200_000 } }));
  assert.match(message, /^More than 196 KB came from the server "home"/);
});

test('an end that goes from the store while a fetch runs is noticed', async () => {
  const server = await smallServer(key);
  const root = makeChain(1)[0]!;
  putOnLine(server, 'main', [root]);
  const store = await storeAt(server);
  await fetchFrom(store, quick);
  await tryGit(store.dir, ['update-ref', '-d', 'refs/remotes/home/own/main']);
  // It was here when the list came, so it is not asked for. The other line does not need it.
  const other = remake(root, { 'state.md': 'Another beginning.\n' });
  putOnLine(server, 'other', [other]);
  const packs = join(store.dir, 'objects/pack');
  server.trouble = ({ path }) => {
    if (path.includes(other.id)) for (const name of readdirSync(packs)) rmSync(join(packs, name));
    return null;
  };
  const { code, message } = await refusal(fetchFrom(store, quick));
  assert.deepEqual([code, /not complete in this store, so no line was moved/.test(message)], ['STORE', true]);
  assert.equal((await tryGit(store.dir, ['for-each-ref'])).out.toString(), '');
});

test('a pull names only what keeps its own line away', async () => {
  const server = await smallServer(key);
  const [root, next] = makeChain(2) as [Sent, Sent];
  const bad = (what: string): Sent => remake(next, { 'state.md': `${what}\u0007\n` });
  putOnLine(server, 'main', [root, bad('One.')]);
  putOnLine(server, 'mail', [bad('Two.')]);
  for (const name of ['gone', 'lost']) own(server).lines.set(name, { end: (name === 'gone' ? 'c' : 'd').repeat(40), moved: '' });
  const at = ['--store', (await storeAt(server)).dir];
  const all = await cli(['fetch', ...at]);
  for (const line of ['main', 'mail', 'gone', 'lost']) assert.ok(all.err.includes(line), line);
  for (const [line, others] of [['main', /mail|gone|lost/], ['mail', /main|gone|lost/], ['gone', /main|mail|lost/], ['lost', /main|mail|gone/]] as const) {
    const { code, out, err } = await cli(['pull', '--branch', line, ...at]);
    assert.deepEqual([code, out, err.includes(line), others.test(err)], [1, '', true, false], line);
  }
});

test('a title that reads like the head of a commit is no date', async () => {
  const server = await smallServer(key);
  const writer = await storeAt(server);
  for (const title of ['author Ada <ada@tea.example> 5 +0000', 'committer Ada <ada@tea.example> 5 +0000']) await save(writer, draft(title));
  await push(writer, quick);
  const store = await storeAt(server);
  assert.equal((await pull(store, quick)).new_here, 2);
  assert.equal((await show(store)).envelope.title, 'committer Ada <ada@tea.example> 5 +0000');
});

test('one text that the server cannot read keeps its own line away and no other', async () => {
  const server = await smallServer(key);
  const [root, next] = makeChain(2) as [Sent, Sent];
  const damaged = remake(next, { 'state.md': 'Damaged at the server.\n' });
  putOnLine(server, 'main', [root, damaged]);
  putOnLine(server, 'side', [root, next]);
  const store = await storeAt(server);
  server.trouble = ({ path }) => (path.includes(damaged.id) ? { do: 'answer', status: 503, body: { code: 'unreadable', message: 'x' } } : null);
  const { checkpoints, lines } = await fetchFrom(store, quick);
  assert.deepEqual([checkpoints, lines.map(({ line, state }) => [line, state])], [2, [['main', 'refused'], ['side', 'new']]]);
  assert.match(lines[0]!.problem!, /cannot read this one/);
  assert.equal((await pull(store, { ...quick, branch: 'side' })).result, 'moved');
  assert.equal((await verify(store)).ok, true);
  // When it can be read again, the line comes.
  server.trouble = () => null;
  assert.equal((await pull(store, quick)).result, 'moved');
});
