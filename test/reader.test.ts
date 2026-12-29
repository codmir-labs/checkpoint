import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { bitrate, countWords, log, merge, openStore, save, seen, startBranch, unread, verify, type Store, type Unread } from '../src/index.ts';
import { at, cli, cliFile, draft, folder, newStore, refusal, run, task } from './help.ts';

const file = (store: Store): string => join(store.dir, 'reader.json');
const titles = ({ checkpoints }: Unread): string[] => checkpoints.map(({ title }) => title);
/** Every item that is told, as `<title>: <what> <id>`. */
const told = ({ checkpoints }: Unread): string[] =>
  checkpoints.flatMap((c) => (['new', 'changed', 'closed', 'taken_back'] as const).flatMap((what) => c[what].map(({ id }) => `${c.title}: ${what} ${id}`)));
const when = (minutes: number): object => ({ happened: { from: at(minutes), to: at(minutes) }, recorded: at(minutes) });
const next = (store: Store, title: string, minutes: number, items = [task(title.toLowerCase())], branch = 'main') => save(store, draft(title, items, when(minutes)), { changes: true, branch });

test('unread tells each checkpoint since the last one that was read, the oldest first, and the newest picture once', async () => {
  const store = await newStore();
  assert.equal((await unread(store)).text, 'Nothing is unread on main.\n');
  await next(store, 'First', 0);
  await seen(store);
  const decision = { id: 'decision:plain', text: 'Mails are plain text.', who: 'Ingrid', quote: 'No pictures please.', reason: 'Pictures land in the spam folder.' };
  await save(store, draft('Second', [decision], { ...when(5), lines: ['The mails are planned.'] }), { changes: true });
  await next(store, 'Third', 9, [{ id: 'task:first', status: 'done' }, { id: 'decision:plain', text: 'Mails are plain text, always.' }] as never);
  const found = await unread(store);
  assert.deepEqual(told(found), ['Second: new decision:plain', 'Third: changed decision:plain', 'Third: closed task:first']);
  const [second, third] = found.checkpoints.map(({ id }) => id.slice(0, 10));
  assert.equal(
    found.text,
    `${second}  2026-01-05 09:05 UTC  main  Second
  The mails are planned.

  new  decision:plain  Mails are plain text.
      Why: Pictures land in the spam folder.
      Ingrid: "No pictures please."

${third}  2026-01-05 09:09 UTC  main  Third

  changed  decision:plain  Mails are plain text, always.
      Why: Pictures land in the spam folder.
      Ingrid: "No pictures please."
      Words last changed by builder, not by Ingrid.
  done  task:first  Do first.

How things stand at ${third}:

Third. The shop is being built.
`,
  );
  await seen(store);
  const { code, out } = await cli(['unread', '--store', store.dir]);
  assert.deepEqual([code, out], [0, 'Nothing is unread on main.\n']);
});

test('unread says how many pieces the filter took out', async () => {
  const store = await newStore();
  writeFileSync(join(store.dir, 'rules.json'), '{"rules":[{"name":"client","words":["Blue Heron"]}]}');
  await save(store, draft('First', [task('a'), task('b', 'Call Blue Heron.')]));
  assert.match((await unread(store)).text, /\n {2}The filter left out 1 piece\.\n/);
});

test('a merge tells only what it brought itself, and nothing twice', async () => {
  const store = await newStore();
  await next(store, 'First', 0, [task('a'), task('b'), task('c')]);
  await startBranch(store, 'side');
  await next(store, 'Ours', 1, [task('a', 'Ours.'), task('mine')]);
  // Closed two checkpoints before the merge: there it stands closed once more.
  await next(store, 'Side1', 2, [{ id: 'task:b', status: 'done' }, task('a', 'Theirs.')] as never, 'side');
  await next(store, 'Side2', 3, [task('yours')], 'side');
  await merge(store, 'side', { take: 'both', title: 'Merged', now: new Date(at(4)) });
  const found = await unread(store);
  assert.deepEqual(told(found), [
    'First: new task:a', 'First: new task:b', 'First: new task:c',
    'Ours: new task:mine', 'Ours: changed task:a',
    'Side1: changed task:a', 'Side1: closed task:b',
    'Side2: new task:yours',
    'Merged: new task:a~side',
  ]);
  assert.match(found.text, /new {2}task:a~side {2}Theirs\.\n {6}Contradicts task:a\.\n/);
});

test('a merge that took one side says which, because no item tells it', async () => {
  const store = await newStore();
  await next(store, 'First', 0, [task('a'), task('b')]);
  await startBranch(store, 'side');
  await next(store, 'Ours', 1, [task('a', 'Ours.'), task('b', 'Ours.')]);
  await next(store, 'Side', 2, [task('a', 'Theirs.'), task('b', 'Theirs.')], 'side');
  await merge(store, 'side', { resolve: ({ id }) => (id === 'task:a' ? 'ours' : 'theirs'), title: 'Merged', now: new Date(at(3)) });
  const found = await unread(store);
  assert.deepEqual(found.checkpoints.at(-1)!.lines, ['Settled as main has it: task:a.', 'Settled as side has it: task:b.']);
  assert.match(found.text, /main {2}Merged\n {2}Settled as main has it: task:a\.\n {2}Settled as side has it: task:b\.\n/);
});

test('a merge that brought nothing is left out and counted, and one with a title of its own is told', async () => {
  const store = await newStore();
  await save(store, draft('First', [task('a')], { recorded: at(0) }));
  await startBranch(store, 'side');
  for (const n of [1, 2, 3]) {
    await save(store, draft(`There ${n}`, [task(`side-${n}`)], { recorded: at(2 * n) }), { changes: true, branch: 'side' });
    await merge(store, 'side', { now: new Date(at(2 * n + 1)), ...(n === 3 && { title: 'The third part comes in' }) });
  }
  const { checkpoints, empty_merges, text, words } = await unread(store);
  assert.deepEqual([checkpoints.map(({ title }) => title), empty_merges, words], [['First', 'There 1', 'There 2', 'There 3', 'The third part comes in'], 2, countWords(text)]);
  assert.match(text, /\n\n2 merges that brought nothing of their own are left out\.\n\nHow things stand at /);
  assert.doesNotMatch(text, /Merge side into main/);
  // For `seen` and `bitrate` they are checkpoints like all others.
  assert.equal((await bitrate(store)).checkpoints, 7);
  await seen(store, 'main~1');
  assert.equal((await bitrate(store)).checkpoints, 2);
  // When only such a merge is unread, it is not said that nothing is.
  await save(store, draft('There 4', [], { recorded: at(9) }), { changes: true, branch: 'side' });
  await merge(store, 'side', { now: new Date(at(10)) });
  await seen(store, 'main^2');
  await seen(store, 'main~1');
  assert.match((await unread(store)).text, new RegExp(`^1 merge that brought nothing of its own is left out\\.\\n\\nHow things stand at ${(await log(store))[0]!.id.slice(0, 10)}:`));
});

test('after a merge the other branch is unread, unless it was read there', async () => {
  const make = async (): Promise<Store> => {
    const store = await newStore();
    await next(store, 'First', 0);
    await startBranch(store, 'side');
    await seen(store);
    await next(store, 'Side', 1, undefined, 'side');
    return store;
  };
  const store = await make();
  assert.deepEqual(titles(await unread(store)), []);
  await merge(store, 'side', { title: 'Merged' });
  assert.deepEqual(titles(await unread(store)), ['Side', 'Merged']);
  const other = await make();
  await seen(other, undefined, { branch: 'side' });
  await merge(other, 'side', { title: 'Merged' });
  assert.deepEqual(titles(await unread(other)), ['Merged']);
});

test('seen goes forward, back only with --back, and only inside the history of the branch', async () => {
  const store = await newStore();
  assert.deepEqual(await refusal(seen(store)), { code: 'NOT_FOUND', message: 'There is no checkpoint yet.' });
  await next(store, 'First', 0);
  await startBranch(store, 'side');
  await next(store, 'Second', 1);
  await next(store, 'Third', 2);
  await next(store, 'Side', 3, undefined, 'side');
  assert.equal((await seen(store, 'main~1')).unread, 1);
  assert.deepEqual(titles(await unread(store)), ['Third']);
  assert.equal((await seen(store, 'main~1')).unread, 1, 'the same again changes nothing');
  const before = readFileSync(file(store), 'utf8');
  const back = await cli(['seen', 'main~2', '--store', store.dir]);
  assert.deepEqual([back.code, back.out], [1, '']);
  assert.match(back.err, /^More than this was read already, so nothing was changed\. With --back, [^\n]+\n$/);
  assert.equal((await refusal(seen(store, 'side'))).message, 'This checkpoint is not in the history of the branch main.');
  assert.equal((await refusal(seen(store, 'main', { branch: 'none' }))).code, 'NOT_FOUND');
  assert.equal(readFileSync(file(store), 'utf8'), before);
  const { out } = await cli(['seen', 'main~2', '--back', '--store', store.dir]);
  assert.match(out, /^You have read main up to [0-9a-f]{10}\. 2 checkpoints are still unread\.\n$/);
  assert.deepEqual(titles(await unread(store)), ['Second', 'Third']);
  // What was read on another branch stays read.
  await seen(store, undefined, { branch: 'side' });
  await seen(store, 'main~2', { back: true });
  assert.deepEqual(titles(await unread(store, { branch: 'side' })), []);
});

test('going back behind a merge makes both sides unread again', async () => {
  const store = await newStore();
  await next(store, 'First', 0);
  await startBranch(store, 'side');
  await next(store, 'Ours', 1);
  await next(store, 'Side', 2, undefined, 'side');
  await merge(store, 'side', { title: 'Merged', now: new Date(at(3)) });
  await seen(store);
  await seen(store, 'main~2', { back: true });
  assert.deepEqual(titles(await unread(store)), ['Ours', 'Side', 'Merged']);
});

test('the words of bitrate are those that unread prints, and over the limit the code is 3', async () => {
  const store = await newStore();
  const where = ['--store', store.dir];
  await cli(['bitrate', '--ahead', '2', ...where]);
  await save(store, draft('First', [task('a')]), { record: [{ n: 1, time: at(0), kind: 'asked', text: 'Ingrid: Do a, please.' }, { n: 2, time: at(1), kind: 'thought', text: 'That is a small matter.' }] });
  const small = await cli(['bitrate', ...where]);
  const words = countWords((await cli(['unread', ...where])).out);
  assert.ok(words > 10 && words < 119);
  assert.deepEqual(small, {
    code: 0,
    out: `main: 1 checkpoint is unread, ${words} words, less than half a minute to read.\nThe record behind it has 2 rows and 9 words, less than half a minute to read.\nThe agent may be 2 minutes ahead of you. It can go on.\n`,
    err: '',
  });
  const long = Array.from({ length: 12 }, (_, index) => task(`t${index}`, 'word '.repeat(60).trim()));
  await save(store, draft('Second', long), { changes: true });
  const all = countWords((await cli(['unread', ...where])).out);
  const over = await cli(['bitrate', ...where]);
  assert.equal(over.code, 3);
  assert.match(over.out, new RegExp(`^main: 2 checkpoints are unread, ${all} words, 4 minutes to read\\.\n`));
  assert.equal(over.out.trimEnd().split('\n').at(-1), 'The agent has to wait: 4 minutes are unread, and 2 are allowed. `checkpoint unread` shows them, `checkpoint seen` says that you have read them.');
  const { words: said, minutes, wait, speed, ahead, record } = JSON.parse((await cli(['bitrate', '--json', ...where])).out);
  assert.deepEqual([said, minutes, wait, speed, ahead, record.rows], [all, Math.ceil(all / 238), true, 238, 2, 2]);
  // A faster reader, a higher limit, or the reading itself lets it go on.
  assert.equal((await bitrate(store, { speed: 1000 })).wait, false);
  assert.equal((await cli(['bitrate', '--speed', '238', ...where])).code, 3);
  assert.equal((await cli(['bitrate', '--ahead', 'none', ...where])).code, 0);
  assert.equal((await cli(['bitrate', '--ahead', '0', ...where])).code, 3);
  await cli(['seen', ...where]);
  assert.equal((await cli(['bitrate', ...where])).out, 'main: nothing is unread.\nThe agent may be 0 minutes ahead of you. It can go on.\n');
});

test('without a limit nothing waits, and the first limit counts from now on', async () => {
  const store = await newStore();
  const where = ['--store', store.dir];
  await next(store, 'First', 0);
  await startBranch(store, 'side');
  await next(store, 'Second', 1);
  await next(store, 'Side', 2, undefined, 'side');
  assert.deepEqual([(await bitrate(store)).wait, (await bitrate(store)).ahead, (await bitrate(store)).checkpoints], [false, null, 2]);
  await bitrate(store, { ahead: null });
  const set = await cli(['bitrate', '--ahead', '0', ...where]);
  assert.deepEqual([set.code, set.out], [0, 'The limit counts from now on. 3 checkpoints that you had not read count as read.\nmain: nothing is unread.\nThe agent may be 0 minutes ahead of you. It can go on.\n']);
  assert.equal((await unread(store, { branch: 'side' })).checkpoints.length, 0);
  await next(store, 'Third', 3);
  assert.equal((await bitrate(store)).wait, true);
  // Only the first one: another number, or taking it out and setting it again, reads nothing for anybody.
  await bitrate(store, { ahead: null });
  assert.equal((await bitrate(store)).wait, false);
  const again = await bitrate(store, { ahead: 0 });
  assert.deepEqual([again.wait, again.checkpoints, again.counted_as_read], [true, 1, undefined]);
});

test('an empty store lets the first step begin, and wrong numbers are refused', async () => {
  const store = await newStore();
  const { code, out } = await cli(['bitrate', '--ahead', '0', '--store', store.dir]);
  assert.deepEqual([code, out], [0, 'The limit counts from now on.\nmain: nothing is unread.\nThe agent may be 0 minutes ahead of you. It can go on.\n']);
  assert.equal((await refusal(bitrate(store, { branch: 'none' }))).code, 'NOT_FOUND');
  for (const args of [['--ahead', 'soon'], ['--ahead', '1.5'], ['--speed', '0'], ['--speed', 'none']]) {
    assert.equal((await cli(['bitrate', ...args, '--store', store.dir])).code, 2, args.join(' '));
  }
  for (const wrong of [{ ahead: -1 }, { ahead: 1.5 }, { speed: 0 }, { speed: NaN }]) assert.equal((await refusal(bitrate(store, wrong))).code, 'READER');
});

test('a reader.json that cannot be used is an error, and never "nothing is unread"', async () => {
  const store = await newStore();
  await next(store, 'First', 0);
  const { id } = (await log(store))[0]!;
  const good = { format: 'checkpoint-reader/0.1', ahead: 5, seen: [id] };
  const broken: [string, RegExp][] = [
    ['', /is not valid JSON/],
    ['{"format":', /is not valid JSON/],
    ['[]', /is not an object/],
    [JSON.stringify({ ...good, format: 'checkpoint-reader/0.2' }), /does not have the form/],
    [JSON.stringify({ ...good, until: id }), /has a field that this program does not know/],
    [JSON.stringify({ ...good, seen: undefined }), /has no "seen"/],
    [JSON.stringify({ ...good, seen: ['--all'] }), /has a wrong value in "seen"/],
    [JSON.stringify({ ...good, ahead: '5' }), /has a wrong value in "ahead"/],
    [JSON.stringify({ ...good, speed: 0 }), /has a wrong value in "speed"/],
    [JSON.stringify({ ...good, seen: ['a'.repeat(40)] }), /names a checkpoint that is not in this store/],
  ];
  for (const [text, says] of broken) {
    writeFileSync(file(store), text);
    for (const work of [() => unread(store), () => seen(store), () => bitrate(store), () => bitrate(store, { ahead: 9 }), () => bitrate(store, { ahead: null })]) {
      const { code, message } = await refusal(work);
      assert.equal(code, 'READER', text);
      assert.match(message, says);
    }
    assert.equal(readFileSync(file(store), 'utf8'), text);
    assert.match((await verify(store)).problems[0]!.problem, says);
  }
  const { code, out, err } = await cli(['bitrate', '--store', store.dir]);
  assert.deepEqual([code, out], [1, '']);
  assert.match(err, /^reader\.json in the store [^\n]+, so nobody can say what was read\.\n$/);
  rmSync(file(store));
  mkdirSync(file(store));
  assert.match((await refusal(bitrate(store))).message, /cannot be read/);
});

test('two who say something at the same moment lose nothing', async () => {
  const store = await newStore();
  const where = ['--store', store.dir];
  await next(store, 'First', 0);
  await startBranch(store, 'side');
  await bitrate(store, { ahead: 60 });
  await next(store, 'Second', 1);
  await next(store, 'Side', 2, undefined, 'side');
  await Promise.all([seen(store), bitrate(store, { ahead: 0 }), seen(store, undefined, { branch: 'side' }), bitrate(store, { speed: 300 })]);
  const found = await bitrate(store);
  assert.deepEqual([found.ahead, found.speed, found.checkpoints, (await unread(store, { branch: 'side' })).checkpoints.length], [0, 300, 0, 0]);
  // The same with programs of their own.
  await next(store, 'Third', 3);
  const ran = await Promise.all([cli(['seen', ...where]), cli(['bitrate', '--ahead', '7', ...where]), cli(['bitrate', '--speed', '200', ...where])]);
  assert.deepEqual(ran.map(({ err }) => err), ['', '', '']);
  const { ahead, speed, checkpoints } = await bitrate(store);
  assert.deepEqual([ahead, speed, checkpoints], [7, 200, 0]);
  assert.deepEqual(readdirSync(store.dir).filter((name) => name.startsWith('reader')), ['reader.json']);
});

test('a lock that a killed program left behind is named, and nothing is changed', async () => {
  const store = await newStore();
  await next(store, 'First', 0);
  await bitrate(store, { ahead: 5 });
  const before = readFileSync(file(store), 'utf8');
  const lock = `${file(store)}.lock`;
  writeFileSync(lock, '');
  const { code, message } = await refusal(seen(store));
  assert.deepEqual([code, message], ['BUSY', 'Nothing was changed: the lock file "reader.json.lock" stands in the store. If nobody else is saying what they have read, delete it.']);
  assert.equal(readFileSync(file(store), 'utf8'), before);
  assert.equal((await bitrate(store)).ahead, 5, 'asking does not need the lock');
  utimesSync(lock, new Date(0), new Date(0));
  assert.match((await verify(store)).problems[0]!.problem, /^The lock file "reader\.json\.lock" is older than a minute/);
});

test('a pipe that is closed too early does not turn "wait" into "go on"', async () => {
  const store = await newStore();
  await bitrate(store, { ahead: 0 });
  await next(store, 'First', 0);
  const code = join(store.dir, 'code');
  const ask = (command: string) => run('sh', ['-c', `("$NODE" "$CLI" ${command} --store "$STORE"; echo $? > "$CODE") | true`], { env: { NODE: process.execPath, CLI: cliFile, STORE: store.dir, CODE: code } });
  await ask('bitrate');
  assert.equal(readFileSync(code, 'utf8'), '3\n');
  await ask('unread');
  assert.equal(readFileSync(code, 'utf8'), '0\n');
  await ask('nothing 2>&1');
  assert.equal(readFileSync(code, 'utf8'), '2\n', 'wrong use stays wrong use');
});

test('reader.json is for its owner only, is written in one move and does not travel', async () => {
  const store = await newStore();
  await next(store, 'First', 0);
  await bitrate(store, { ahead: 15, speed: 200 });
  assert.equal(statSync(file(store)).mode & 0o777, 0o600);
  const { ino } = statSync(file(store));
  await seen(store);
  assert.notEqual(statSync(file(store)).ino, ino);
  assert.deepEqual(readdirSync(store.dir).filter((name) => name.startsWith('reader')), ['reader.json']);
  assert.deepEqual(Object.keys(JSON.parse(readFileSync(file(store), 'utf8'))), ['format', 'ahead', 'speed', 'seen']);
  const copy = join(folder(), 'copy');
  assert.equal((await run('git', ['clone', '--quiet', '--bare', store.dir, copy])).code, 0);
  assert.equal(existsSync(join(copy, 'reader.json')), false);
  rmSync(file(store));
  symlinkSync('/dev/null', file(store));
  assert.match((await refusal(() => openStore(store.dir))).message, /"reader\.json" in the store is a link/);
});
