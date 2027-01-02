import assert from 'node:assert/strict';
import { chmodSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { Dates } from '../src/dates.ts';
import { gitText } from '../src/git/run.ts';
import { writeFiles } from '../src/form/write.ts';
import { passedEvents, tellPassed } from '../src/passed.ts';
import { fetchFrom, followEvents, merge, pull, push, readEvents, readEventsNow, rebuildEvents, save, show, startBranch, verify, type CheckpointEvent, type DraftItem, type Store } from '../src/index.ts';
import { allObjects, cli, draft, newStore, task } from './help.ts';
import { smallServer } from './small-server.ts';
import { key, own, quick, storeAt } from './two-computers.ts';

const T = (time: string): number => Date.parse(`2026-03-${time}Z`);
/** Saves on a made-up day in March. */
const on = (store: Store, time: string, items: DraftItem[], branch = 'main'): Promise<{ id: string }> =>
  save(store, draft(`Work of ${time}`, items, { happened: { from: `2026-03-${time}Z`, to: `2026-03-${time}Z` }, recorded: `2026-03-${time}Z` }), { changes: true, branch });
const passed = (store: Store): CheckpointEvent[] => readEvents(store).filter(({ type }) => type === 'due.passed');
const look = (store: Store, time: string): Promise<void> => tellPassed(store, new Dates(store), T(time));
const told = (store: Store): string[] => passed(store).map(({ id, time }) => `${id} at ${time}`);
/** What stands in the history alone at a moment. */
const worked = async (store: Store, time: string): Promise<string[]> => (await passedEvents(store, new Dates(store), T(time))).map(({ id }) => id);

test('a date that passes is one event, from the moment on at which it is over', async () => {
  const store = await newStore();
  const { id } = await on(store, '02T09:00:00', [task('call', 'Call the bank.', { due: '2026-03-04T17:00Z' }), task('day', 'Write it.', { due: '2026-03-04' })]);
  await look(store, '04T16:59:59');
  assert.deepEqual(told(store), []);
  await look(store, '04T17:00:00');
  await look(store, '04T17:00:01');
  assert.deepEqual(told(store), ['due:task:call:2026-03-04T17:00:00Z at 2026-03-04T17:00:00Z']);
  const [event] = passed(store);
  assert.deepEqual([event!.subject, event!.source, event!.specversion], [id, `urn:uuid:${store.id}`, '1.0']);
  assert.deepEqual(event!.data, {
    checkpoint: id, branch: 'main', title: 'Work of 02T09:00:00', happened: { from: '2026-03-02T09:00:00Z', to: '2026-03-02T09:00:00Z' }, recorded: '2026-03-02T09:00:00Z',
    counts: { new: 0, changed: 0, closed: 0, taken_back: 0 }, lines: ['due passed: Call the bank.'], item: 'task:call', due: '2026-03-04T17:00:00Z',
  });
  await look(store, '05T00:00:00');
  assert.equal(told(store)[1], 'due:task:day:2026-03-04Z at 2026-03-05T00:00:00Z');
});

test('nothing passes that was done, moved or taken away in time', async () => {
  const store = await newStore();
  await on(store, '02T09:00:00', ['done', 'moved', 'freed', 'late'].map((name) => task(name, `Do ${name}.`, { due: '2026-03-04T17:00Z' })));
  await on(store, '04T17:00:00', [{ id: 'task:done', status: 'done' }, { id: 'task:moved', due: '2026-03-06T17:00Z' }, { id: 'task:freed', due: null }]);
  await on(store, '04T18:00:00', [{ id: 'task:late', status: 'done' }]);
  await look(store, '05T00:00:00');
  assert.deepEqual(told(store), ['due:task:late:2026-03-04T17:00:00Z at 2026-03-04T17:00:00Z']);
  // The date that it was moved to is one of its own.
  await look(store, '07T00:00:00');
  assert.deepEqual(told(store).slice(1), ['due:task:moved:2026-03-06T17:00:00Z at 2026-03-06T17:00:00Z']);
});

test('a date that is moved after it passed has an event for each, and back again none', async () => {
  const store = await newStore();
  const due = (day: string): DraftItem[] => [task('call', 'Call the bank.', { due: `2026-03-0${day}T17:00Z` })];
  await on(store, '02T09:00:00', due('3'));
  await look(store, '03T18:00:00');
  await on(store, '03T19:00:00', due('5'));
  await look(store, '05T18:00:00');
  await on(store, '05T19:00:00', due('3'));
  await look(store, '05T20:00:00');
  assert.deepEqual(told(store).map((one) => one.slice(14, 24)), ['2026-03-03', '2026-03-05']);
});

test('it does not matter when somebody looks: after a week off the same events come, also of what was done since', async () => {
  const [awake, off] = [await newStore(), await newStore()];
  const steps: [string, DraftItem[]][] = [
    ['02T09:00:00', [task('a', 'A.', { due: '2026-03-03T12:00Z' }), task('b', 'B.', { due: '2026-03-04' })]],
    ['03T15:00:00', [{ id: 'task:a', text: 'A, with more words.' }]],
    ['05T09:00:00', [{ id: 'task:a', status: 'done' }, { id: 'task:b', status: 'done' }]],
    ['06T09:00:00', [task('c')]],
  ];
  for (const [time, items] of steps) {
    // One looks each hour before the next step, the other one only at the end.
    if (steps[0]![0] !== time) for (let hour = T(steps[steps.findIndex(([one]) => one === time) - 1]![0]); hour < T(time); hour += 3_600_000) await tellPassed(awake, new Dates(awake), hour);
    await on(awake, time, items);
    await on(off, time, items);
  }
  await look(off, '10T00:00:00');
  await look(awake, '10T00:00:00');
  assert.equal(passed(off).length, 2);
  assert.deepEqual(passed(off).map(({ source: _, ...event }) => event), passed(awake).map(({ source: _, ...event }) => event));
  // The words are those that stood there when the time was over.
  assert.deepEqual(passed(off).map(({ data }) => data.lines), [['due passed: A.'], ['due passed: B.']]);
});

test('a date that lies in the past when it is saved passes with its checkpoint', async () => {
  const store = await newStore();
  await on(store, '05T09:00:00', [task('call', 'Call the bank.', { due: '2026-03-04' }), task('over', 'Over.', { due: '2026-03-04', status: 'done' })]);
  await look(store, '05T10:00:00');
  assert.deepEqual(told(store), ['due:task:call:2026-03-04Z at 2026-03-05T09:00:00Z']);
});

test('the same ids and events when the file is built anew, whatever had been told', async () => {
  const store = await newStore();
  await on(store, '02T09:00:00', [task('a', 'A.', { due: '2026-03-03T12:00Z' }), task('b', 'B.', { due: '2026-03-04' })]);
  await on(store, '05T09:00:00', [{ id: 'task:a', status: 'done' }]);
  await readEventsNow(store);
  const before = passed(store);
  assert.equal(before.length, 2);
  await rebuildEvents(store);
  assert.deepEqual(passed(store), before);
  rmSync(join(store.dir, 'events.jsonl'));
  await rebuildEvents(store);
  assert.deepEqual(passed(store), before);
  await readEventsNow(store);
  assert.equal(passed(store).length, 2);
});

test('after the file was built anew nobody who reads on misses a date that was told late', async () => {
  const store = await newStore();
  await on(store, '02T09:00:00', [task('a', 'A.', { due: '2026-03-03' })]);
  const { id } = await on(store, '05T09:00:00', [task('b')]);
  await readEventsNow(store);
  const since = (): string[] => readEvents(store, `${id}:saved`).map((event) => event.id);
  assert.deepEqual(since(), ['due:task:a:2026-03-03Z']);
  await rebuildEvents(store);
  assert.deepEqual(since(), ['due:task:a:2026-03-03Z']);
});

test('a clock that was wrong and goes back tells nothing twice', async () => {
  const store = await newStore();
  await on(store, '02T09:00:00', [task('call', 'Call the bank.', { due: '2099-03-04' })]);
  await tellPassed(store, new Dates(store), Date.parse('2099-04-01T00:00:00Z'));
  assert.equal(passed(store).length, 1);
  await look(store, '03T00:00:00');
  // By the right clock the date is still to come, so the history alone would not give it.
  await rebuildEvents(store);
  assert.equal(passed(store).length, 1);
  await tellPassed(store, new Dates(store), Date.parse('2099-05-01T00:00:00Z'));
  assert.equal(passed(store).length, 1);
});

test('several programs that look at the same moment write one event', async () => {
  const store = await newStore();
  await on(store, '02T09:00:00', Array.from({ length: 5 }, (_, n) => task(`${n}`, `Do ${n}.`, { due: '2026-03-04' })));
  const ran = await Promise.all(Array.from({ length: 6 }, () => cli(['events', '--store', store.dir])));
  assert.deepEqual(ran.map(({ code }) => code), Array(6).fill(0));
  assert.equal(passed(store).length, 5);
  assert.equal(new Set(told(store)).size, 5);
  for (const { out } of ran) assert.equal(out.match(/"due\.passed"/g)!.length, 5);
});

test('of several branches each speaks for itself until the next checkpoint or a merge', async () => {
  const store = await newStore();
  await on(store, '02T09:00:00', ['done', 'open', 'side'].map((name) => task(name, `Do ${name}.`, { due: '2026-03-04' })));
  await startBranch(store, 'side');
  await startBranch(store, 'left');
  // What a side says does not count for main: there it is still open.
  await on(store, '02T10:00:00', [{ id: 'task:side', status: 'done' }], 'side');
  assert.deepEqual(await worked(store, '05T00:00:00'), ['done', 'open', 'side'].map((name) => `due:task:${name}:2026-03-04Z`));
  assert.equal((await merge(store, 'side', { now: new Date(T('02T11:00:00')) })).result, 'merged');
  // The branches stay where they are. That one was only started, and this one was taken in.
  await on(store, '03T09:00:00', [{ id: 'task:done', status: 'done' }]);
  assert.deepEqual(await worked(store, '05T00:00:00'), ['due:task:open:2026-03-04Z']);
});

test('who brings a side up to date says nothing for main', async () => {
  const store = await newStore();
  await on(store, '02T09:00:00', [task('call', 'Call the bank.', { due: '2026-03-04' })]);
  await startBranch(store, 'side');
  await on(store, '02T10:00:00', [task('x')], 'side');
  await startBranch(store, 'side-of-side', { from: 'side' });
  await on(store, '02T11:00:00', [task('y')]);
  await on(store, '02T12:00:00', [task('z')], 'side-of-side');
  for (const [into, hour] of [['side', '13'], ['side-of-side', '14']]) {
    assert.equal((await merge(store, 'main', { into: into!, now: new Date(T(`02T${hour}:00:00`)) })).result, 'merged');
    await on(store, `03T${hour}:00:00`, [{ id: 'task:call', status: 'done' }], into);
  }
  // On both sides it is done, and on main it is still open: that is what `due main` says too.
  assert.deepEqual(await worked(store, '04T23:00:00'), []);
  assert.deepEqual(await worked(store, '05T00:00:00'), ['due:task:call:2026-03-04Z']);
  // The other way round the side is over, as before.
  assert.equal((await merge(store, 'side', { now: new Date(T('04T09:00:00')) })).result, 'merged');
  assert.deepEqual(await worked(store, '05T00:00:00'), []);
});

test('a branch that is not here speaks until something is built on it', async () => {
  const server = await smallServer(key);
  const [one, other, third] = [await storeAt(server), await storeAt(server), await storeAt(server)];
  await on(one, '02T09:00:00', [task('call', 'Call the bank.', { due: '2026-03-04' })]);
  await startBranch(one, 'pay');
  await startBranch(one, 'new');
  await on(one, '02T10:00:00', [task('x')]);
  await on(one, '02T11:00:00', [task('y')], 'pay');
  assert.equal((await merge(one, 'main', { into: 'pay', now: new Date(T('02T12:00:00')) })).result, 'merged');
  await on(one, '03T09:00:00', [{ id: 'task:call', status: 'done' }], 'pay');
  await push(one, { ...quick, branch: 'pay' });
  await push(one, { ...quick, branch: 'new' });
  await pull(other, { ...quick, branch: 'pay' });
  // Two checkpoints of main lie in its history, one below `pay` and one that `pay` took in.
  const dates = new Dates(other);
  assert.deepEqual(await passedEvents(other, dates, T('05T00:00:00')), []);
  // The same history says something else as soon as main is here, also to somebody who has read it already.
  const [main] = (await gitText(other.dir, ['log', '--format=%H', '--grep', 'Work of 02T10', 'pay'])).split('\n');
  await startBranch(other, 'main', { from: main! });
  assert.deepEqual((await passedEvents(other, dates, T('05T00:00:00'))).map(({ data }) => data.branch), ['main']);
  // This branch was only started, so its last checkpoint names main. It is the only one that has the promise there.
  await pull(third, { ...quick, branch: 'new' });
  assert.deepEqual(await worked(third, '05T00:00:00'), ['due:task:call:2026-03-04Z']);
});

test('a branch that is further on another computer does not speak here with what only a side brought', async () => {
  const server = await smallServer(key);
  const [one, other] = [await storeAt(server), await storeAt(server)];
  await on(one, '02T09:00:00', [task('free')]);
  await push(one, quick);
  await pull(other, quick);
  await on(one, '02T10:00:00', [task('call', 'Call the bank.', { due: '2026-03-04' })]);
  await startBranch(one, 'pay');
  await on(one, '03T09:00:00', [{ id: 'task:call', status: 'done' }], 'pay');
  await push(one, { ...quick, branch: 'pay' });
  await pull(other, { ...quick, branch: 'pay' });
  // Here main still stands before the promise.
  assert.deepEqual(await worked(other, '05T00:00:00'), []);
  // There it was made on main, and is late.
  assert.deepEqual(await worked(one, '05T00:00:00'), ['due:task:call:2026-03-04Z']);
});

test('of several that are built on one the first counts', async () => {
  const store = await newStore();
  await on(store, '02T09:00:00', [task('free')]);
  for (const name of ['promise', 'late']) await startBranch(store, name);
  await on(store, '02T10:00:00', [task('call', 'Call the bank.', { due: '2026-03-04' })], 'promise');
  await merge(store, 'promise', { now: new Date(T('03T09:00:00')) });
  await on(store, '03T10:00:00', [{ id: 'task:call', status: 'done' }]);
  await merge(store, 'promise', { into: 'late', now: new Date(T('06T09:00:00')) });
  // From the third on nobody waited for it on `promise`. On `late` it is late from the beginning.
  assert.deepEqual((await passedEvents(store, new Dates(store), T('07T00:00:00'))).map(({ time, data }) => [time, data.branch]), [['2026-03-06T09:00:00Z', 'late']]);
});

test('the history is read in portions, and no checkpoint is left out between them', async () => {
  const store = await newStore();
  for (let n = 1; n <= 5; n++) await on(store, `0${n}T09:00:00`, [task(`${n}`, `Do ${n}.`, { due: `2026-03-0${n}T10:00Z` })]);
  const dates = new Dates(store, 2);
  assert.deepEqual((await passedEvents(store, dates, T('09T00:00:00'))).map(({ data }) => data.item), [1, 2, 3, 4, 5].map((n) => `task:${n}`));
  assert.equal(dates.steps.size, 5);
});

test('a checkpoint of a clock that was fast is told early, with the time that stands in it', async () => {
  const store = await newStore();
  await on(store, '20T09:00:00', [task('call', 'Call the bank.', { due: '2026-03-04' })]);
  await look(store, '05T00:00:00');
  assert.deepEqual(told(store), ['due:task:call:2026-03-04Z at 2026-03-20T09:00:00Z']);
});

test('two branches with the same promise give one event', async () => {
  const store = await newStore();
  await on(store, '02T09:00:00', [task('call', 'Call the bank.', { due: '2026-03-04' })]);
  await startBranch(store, 'side');
  await on(store, '02T10:00:00', [task('x')], 'side');
  await on(store, '02T11:00:00', [task('y')]);
  await look(store, '05T00:00:00');
  assert.equal(passed(store).length, 1);
});

test('--follow brings it by itself, and once, also when the file is built anew', async (t) => {
  const store = await newStore();
  await on(store, '02T09:00:00', [task('a', 'A.', { due: '2026-03-03' })]);
  const stop = new AbortController();
  // Otherwise a red test would go on for ever.
  t.after(() => stop.abort());
  const seen: string[] = [];
  const reading = (async () => {
    for await (const event of followEvents(store, { signal: stop.signal, everyMs: 10, datesEveryMs: 20 })) seen.push(event.type === 'due.passed' ? event.id : event.data.title!);
  })();
  const until = async (count: number): Promise<void> => {
    for (let n = 0; seen.length < count && n < 500; n++) await new Promise((resolve) => setTimeout(resolve, 10));
  };
  await until(2);
  // Nobody calls anything between this save and the event but the one who follows.
  await on(store, '04T09:00:00', [task('b', 'B.', { due: '2026-03-03' })]);
  await until(4);
  assert.equal(seen.length, 4);
  await rebuildEvents(store);
  await on(store, '05T09:00:00', [task('c')]);
  await until(5);
  await new Promise((resolve) => setTimeout(resolve, 100));
  stop.abort();
  await reading;
  assert.deepEqual(seen, ['Work of 02T09:00:00', 'due:task:a:2026-03-03Z', 'Work of 04T09:00:00', 'due:task:b:2026-03-03Z', 'Work of 05T09:00:00']);
});

test('how often --follow looks at the dates is well below a minute', () => {
  const [, every] = /datesEveryMs = ([\d_]+)/.exec(readFileSync(new URL('../../src/events.ts', import.meta.url), 'utf8')) ?? [];
  assert.ok(Number(every!.replace('_', '')) <= 30_000);
});

test('the title goes through the filter once more', async () => {
  const store = await newStore();
  const recorded = '2026-03-02T09:00:00Z';
  await save(store, draft('The Blue Heron waits', [task('a', 'A.', { due: '2026-03-03' })], { recorded, happened: { from: recorded, to: recorded } }));
  writeFileSync(join(store.dir, 'rules.json'), JSON.stringify({ rules: [{ name: 'client', words: ['Blue Heron'] }] }));
  await look(store, '05T00:00:00');
  assert.deepEqual(passed(store).map(({ data }) => data.title), ['Untitled']);
});

test('the words go through the filter once more', async () => {
  const store = await newStore();
  await on(store, '02T09:00:00', [task('a', 'Call the Blue Heron.', { due: '2026-03-03' }), task('long', `Do ${'much '.repeat(60)}`, { due: '2026-03-03' })]);
  writeFileSync(join(store.dir, 'rules.json'), JSON.stringify({ rules: [{ name: 'client', words: ['Blue Heron'] }] }));
  await look(store, '05T00:00:00');
  assert.deepEqual(passed(store).map(({ data }) => [...data.lines[0]!].length), ['A line was left out.'.length, 100]);
  assert.ok(!readFileSync(join(store.dir, 'events.jsonl'), 'utf8').includes('due passed: Call the Blue'));
  assert.ok((await allObjects(store)).includes('Blue Heron'));
  // With broken rules nothing is written, and what is there can still be read.
  writeFileSync(join(store.dir, 'rules.json'), '{');
  assert.equal((await readEventsNow(store)).length, 3);
});

test('who cannot write a passed date still gets the other events, and hears why', async (t) => {
  const store = await newStore();
  const { id } = await on(store, '02T09:00:00', [task('a', 'A.', { due: '2026-03-03' })]);
  const rules = join(store.dir, 'rules.json');
  const right = readFileSync(rules, 'utf8');
  const tried = async (why: RegExp): Promise<void> => {
    const { code, out, err } = await cli(['events', '--store', store.dir]);
    assert.deepEqual([code, out.trim().split('\n').map((line) => JSON.parse(line).id)], [0, [`${id}:saved`]]);
    assert.match(err, /^Dates that have passed cannot be told now: [^\n]+\n$/);
    assert.match(err, why);
  };
  writeFileSync(rules, '{');
  await tried(/rules\.json/);
  // --follow goes on, and tells it as soon as it can.
  const stop = new AbortController();
  t.after(() => stop.abort());
  const heard: string[] = [];
  const seen: string[] = [];
  const reading = (async () => {
    for await (const event of followEvents(store, { signal: stop.signal, everyMs: 10, datesEveryMs: 20, trouble: ({ code }) => heard.push(code) })) seen.push(event.type);
  })();
  const until = async (done: () => boolean): Promise<void> => {
    for (let n = 0; !done() && n < 500; n++) await new Promise((resolve) => setTimeout(resolve, 10));
  };
  await until(() => heard.length > 0);
  // It looks some times more, and says it only once.
  await new Promise((resolve) => setTimeout(resolve, 150));
  assert.deepEqual([heard, seen], [['RULES'], ['checkpoint.saved']]);
  writeFileSync(rules, right);
  await until(() => seen.length > 1);
  stop.abort();
  await reading;
  assert.deepEqual(seen, ['checkpoint.saved', 'due.passed']);
  if (process.platform === 'win32' || process.getuid?.() === 0) return;
  const { id: second } = await on(store, '04T09:00:00', [task('b', 'B.', { due: '2026-03-03' })]);
  chmodSync(store.dir, 0o500);
  t.after(() => chmodSync(store.dir, 0o700));
  const { code, out, err } = await cli(['events', '--since', `${second}:saved`, '--store', store.dir]);
  assert.deepEqual([code, out], [0, '']);
  assert.match(err, /cannot be written to/);
});

test('a store without a checkpoint has no event, and a commit that is none stops no other', async () => {
  const store = await newStore();
  assert.deepEqual(await readEventsNow(store), []);
  const { id } = await on(store, '02T09:00:00', [task('a', 'A.', { due: '2026-03-03' })]);
  const tree = await gitText(store.dir, ['mktree'], '');
  const people = { GIT_AUTHOR_NAME: 'x', GIT_AUTHOR_EMAIL: 'x@example.invalid', GIT_COMMITTER_NAME: 'x', GIT_COMMITTER_EMAIL: 'x@example.invalid' };
  await gitText(store.dir, ['update-ref', 'refs/heads/main', await gitText(store.dir, ['commit-tree', tree, '-p', id], 'By hand.', people)]);
  assert.deepEqual((await readEventsNow(store)).map((event) => event.id), [`${id}:saved`, 'due:task:a:2026-03-03Z']);
});

test('what was written by hand and does not keep the form tells nothing, and stops nothing', async () => {
  const store = await newStore();
  const { id } = await on(store, '02T09:00:00', [task('a', 'A.', { due: '2026-03-03' })]);
  const people = { GIT_AUTHOR_NAME: 'x', GIT_AUTHOR_EMAIL: 'x@example.invalid', GIT_COMMITTER_NAME: 'x', GIT_COMMITTER_EMAIL: 'x@example.invalid' };
  const { envelope, items } = await show(store);
  const spoil: [string, object, object][] = [
    ['item', {}, { text: 'Two\nlines.' }],
    ['date', {}, { due: '2026-03-03' }],
    ['time', { recorded: '2026-13-45T09:00:00Z' }, {}],
    ['title', { title: undefined }, {}],
  ];
  for (const [name, inEnvelope, inItem] of spoil) {
    const files = writeFiles({ envelope: { ...envelope, branch: name, parents: [id], ...inEnvelope }, state: 'By hand.', items: [{ ...items[0]!, id: `task:${name}`, due: '2026-03-03Z', ...inItem }] });
    const rows: string[] = [];
    for (const [file, text] of Object.entries(files)) rows.push(`100644 blob ${await gitText(store.dir, ['hash-object', '-w', '--stdin'], text)}\t${file}`);
    const tree = await gitText(store.dir, ['mktree'], `${rows.join('\n')}\n`);
    await gitText(store.dir, ['update-ref', `refs/heads/${name}`, await gitText(store.dir, ['commit-tree', tree, '-p', id], 'By hand.', people)]);
  }
  assert.deepEqual(await worked(store, '05T00:00:00'), ['due:task:a:2026-03-03Z']);
});

test('a date and a seal travel, the salt does not, and a line that nobody took in tells nothing', async () => {
  const server = await smallServer(key);
  const [one, other] = [await storeAt(server), await storeAt(server)];
  const { id } = await save(one, draft('First', [task('a', 'A.', { due: '2026-03-03' })], { happened: { from: '2026-03-02T09:00:00-08:00', to: '2026-03-02T09:00:00-08:00' }, recorded: '2026-03-02T09:00:00-08:00' }), { record: [{ n: 1, time: '2026-03-02T16:00:00Z', kind: 'asked', text: 'Mango, please.' }] });
  await push(one, quick);
  assert.ok(!JSON.stringify([...own(server).all.values()]).includes('Mango'));
  await fetchFrom(other, quick);
  assert.deepEqual((await readEventsNow(other)).map(({ type }) => type), ['checkpoint.saved']);
  await pull(other, quick);
  assert.deepEqual((await readEventsNow(other)).map((event) => [event.id, event.time]).slice(1), [['due:task:a:2026-03-03-08:00', '2026-03-04T08:00:00Z']]);
  assert.deepEqual((await verify(other)).records, [{ checkpoint: id, record: 'not on this computer' }]);
  assert.equal((await verify(other)).ok, true);
});
