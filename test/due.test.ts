import assert from 'node:assert/strict';
import { test } from 'node:test';
import { brief, diff, due, merge, save, show, startBranch, takeBack, type DraftItem, type Store } from '../src/index.ts';
import { cli, draft, newStore, refusal, task } from './help.ts';

/** Saves on a made-up day in March, by the clock with this offset. */
const on = (store: Store, time: string, items: DraftItem[], more: object = {}): Promise<{ id: string }> =>
  save(store, draft(`Work of ${time.slice(5, 16)}`, items, { happened: { from: time, to: time }, recorded: time }), { changes: true, ...more });
const ids = async (store: Store, options: Parameters<typeof due>[1] = {}): Promise<string[]> => (await due(store, options)).items.map(({ item }) => item.id);
const now = new Date('2026-03-04T12:00:00Z');

test('a minute is kept in UTC and a day with its clock, both stay when a draft does not name them, and null takes them away', async () => {
  const store = await newStore();
  await on(store, '2026-03-02T09:00:00-08:00', [task('call', 'Call the bank.', { due: '2026-03-04T17:00-08:00' }), { id: 'question:price', text: 'What does it cost?', who: 'Ingrid', due: '2026-03-05' }, task('free')]);
  const first = await show(store);
  assert.deepEqual(first.items.map((item) => item.due), ['2026-03-05-08:00', '2026-03-05T01:00:00Z', undefined]);
  assert.deepEqual([first.envelope.format, Object.hasOwn(first.items[2]!, 'due')], ['checkpoint/0.2', false]);
  await on(store, '2026-03-02T10:00:00-08:00', [{ id: 'task:call', text: 'Call the bank about the card.' }]);
  assert.equal((await show(store)).items[1]!.due, '2026-03-05T01:00:00Z');
  await on(store, '2026-03-02T11:00:00-08:00', [{ id: 'task:call', due: null }, { id: 'question:price', due: null }]);
  const { items, envelope } = await show(store);
  // Nothing is left of it, so an older program can read this one again.
  assert.deepEqual([envelope.format, items.some((item) => Object.hasOwn(item, 'due'))], ['checkpoint/0.1', false]);
  const { changed } = await diff(store, 'main');
  assert.deepEqual(changed.map(({ id, fields }) => [id, fields]), [['question:price', ['due']], ['task:call', ['due']]]);
  assert.match((await cli(['diff', 'main', '--store', store.dir])).out, /- due: 2026-03-04 17:00:00 UTC-8\n {4}\+ due: none/);
  assert.match((await cli(['diff', 'main', '--store', store.dir])).out, /- due: 2026-03-05 UTC-8\n {4}\+ due: none/);
  assert.match((await cli(['show', 'main~1', '--store', store.dir])).out, /^ {4}due 2026-03-04 17:00 UTC-8$/m);
  assert.match((await cli(['unread', '--store', store.dir])).out, /^ {6}Due 2026-03-05\.$/m);
  assert.match((await cli(['blame', 'question:price', '--store', store.dir])).out, /Due 2026-03-05\./);
});

test('a date that is none, or for a kind that has none, is refused', async () => {
  const store = await newStore();
  for (const wrong of ['Friday', '2026-02-30', '2026-02-30-08:00', '2026-03-04+00:00', '2026-03-04-00:00', '2026-03-04+14:01', '2026-03-04-8', '2026-03-04T17:00', '2026-03-04T17:00:30Z', '']) {
    assert.equal((await refusal(on(store, '2026-03-02T09:00:00Z', [task('a', 'Do a.', { due: wrong })]))).code, 'FORM', wrong);
  }
  assert.match((await refusal(on(store, '2026-03-02T09:00:00Z', [task('a', 'Do a.', { due: '2026-03-04T17:00:30Z' })]))).message, /a day like 2026-01-31, or with its clock like 2026-01-31Z or 2026-01-31-08:00, or a minute like/);
  // The schema of the draft says it already, for whoever checks with that alone.
  assert.match((await refusal(on(store, '2026-03-02T09:00:00Z', [task('a', 'Do a.', { due: '2026-03-04+00:00' })]))).message, /^draft\.items\[0\]\.due /);
  for (const kind of ['goal', 'decision', 'fact', 'rule', 'lesson']) {
    assert.match((await refusal(on(store, '2026-03-02T09:00:00Z', [{ id: `${kind}:a`, text: 'A.', who: 'Ingrid', due: '2026-03-04' }]))).message, /due cannot stand there/, kind);
  }
});

test('due lists what is late and what comes, the soonest first, and nothing that ended', async () => {
  const store = await newStore();
  await on(store, '2026-03-02T09:00:00Z', [
    task('later', 'Do it later.', { due: '2026-03-09' }),
    task('soon', 'Do it soon.', { due: '2026-03-04T13:00Z' }),
    task('late', 'Do it now.', { due: '2026-03-03' }),
    task('done', 'Did it.', { due: '2026-03-03' }),
    task('dropped', 'Not that.', { due: '2026-03-03' }),
    task('wrong', 'Wrong.', { due: '2026-03-03' }),
    task('old', 'The old way.', { due: '2026-03-03' }),
    task('free'),
  ]);
  await on(store, '2026-03-02T10:00:00Z', [{ id: 'task:done', status: 'done' }, { id: 'task:dropped', status: 'dropped', reason: 'Too dear.' }, task('new', 'The new way.', { supersedes: ['task:old'] })]);
  // Closed there and gone from the next one: neither of them is listed.
  assert.deepEqual(await ids(store, { now }), ['task:late', 'task:wrong', 'task:soon', 'task:later']);
  await takeBack(store, 'task:wrong', { reason: 'It was wrong.' });
  const found = await due(store, { now });
  assert.deepEqual(found.items.map(({ item, late, ends }) => [item.id, late, ends]), [['task:late', true, '2026-03-04T00:00:00Z'], ['task:soon', false, '2026-03-04T13:00:00Z'], ['task:later', false, '2026-03-10T00:00:00Z']]);
  assert.equal(found.now, '2026-03-04T12:00:00Z');
});

test('--within leaves out what comes later, and never what is late', async () => {
  const store = await newStore();
  assert.equal((await cli(['due', '--store', store.dir])).out, 'There is no checkpoint yet.\n');
  await on(store, '2026-03-02T09:00:00Z', [task('late', 'A.', { due: '2026-03-01' }), task('soon', 'B.', { due: '2026-03-04T13:00Z' }), task('later', 'C.', { due: '2026-03-04T13:01Z' })]);
  assert.deepEqual(await ids(store, { now, withinMs: 3_600_000 }), ['task:late', 'task:soon']);
  const day = new Date(Date.now() + 30 * 3_600_000).toISOString().slice(0, 16);
  await on(store, '2026-03-02T10:00:00Z', [{ id: 'task:soon', due: `${day}Z` }, { id: 'task:later', due: null }]);
  const run = async (...more: string[]): Promise<string> => (await cli(['due', ...more, '--store', store.dir], { env: { TZ: 'UTC' } })).out;
  assert.match(await run('--within', '1d'), /^late by \d+ days {2}2026-03-01 {2}task:late {2}A\. \(builder\)\n$/);
  assert.match(await run('--within', '2d'), /^late by [^\n]*\nin 1 day {2,}\d{4}-\d\d-\d\d \d\d:\d\d UTC {2}task:soon {2}B\. \(builder\)\n$/);
  assert.equal(await run(), await run('--within', '1w'));
  assert.equal(JSON.parse(await run('--json')).items[1].late, false);
  for (const wrong of ['2', '0h', '1y', '-1h', 'soon']) assert.equal((await cli(['due', `--within=${wrong}`, '--store', store.dir])).code, 2, wrong);
  await on(store, '2026-03-02T11:00:00Z', [{ id: 'task:soon', status: 'done' }, { id: 'task:late', status: 'done' }]);
  assert.equal(await run(), 'Nothing is due.\n');
});

test('a day ends by the clock of the one who gave the date, whoever carries it on', async () => {
  const store = await newStore();
  await on(store, '2026-03-02T09:00:00-08:00', [task('call', 'Call the bank.', { due: '2026-03-04' })]);
  // From another clock, once with other words and once in a copied list with the same date.
  await on(store, '2026-03-03T09:00:00+05:30', [{ id: 'task:call', text: 'Call the bank again.' }]);
  await on(store, '2026-03-03T10:00:00Z', [{ id: 'task:call', due: '2026-03-04' }]);
  const at = async (time: string): Promise<unknown[]> => (await due(store, { now: new Date(time) })).items.map(({ item, late, ends }) => [item.text, item.due, late, ends]);
  assert.deepEqual(await at('2026-03-05T07:59:59Z'), [['Call the bank again.', '2026-03-04-08:00', false, '2026-03-05T08:00:00Z']]);
  assert.equal((await at('2026-03-05T08:00:00Z') as unknown[][])[0]![2], true);
  // The same day with its clock is said on purpose, and another day is of the clock of whoever gives it.
  const gives = async (time: string, given: string): Promise<unknown> => (await on(store, time, [{ id: 'task:call', due: given }]), (await due(store, { now })).items[0]!.item.due);
  assert.equal(await gives('2026-03-03T11:00:00Z', '2026-03-04+05:30'), '2026-03-04+05:30');
  assert.equal(await gives('2026-03-03T18:00:00+05:30', '2026-03-06'), '2026-03-06+05:30');
  assert.equal((await due(store, { now })).items[0]!.ends, '2026-03-06T18:30:00Z');
  // A minute of that day is no day that it could keep.
  assert.equal(await gives('2026-03-03T19:00:00Z', '2026-03-06T12:00Z'), '2026-03-06T12:00:00Z');
  assert.equal(await gives('2026-03-03T20:00:00Z', '2026-03-06'), '2026-03-06Z');
});

test('a draft that names no time has the clock of this computer, and so have its days', async () => {
  const store = await newStore();
  const input = JSON.stringify(draft('First', [task('call', 'Call the bank.', { due: '2026-03-04' })]));
  assert.equal((await cli(['save', '--store', store.dir], { input, env: { TZ: 'Asia/Kathmandu' } })).code, 0);
  assert.equal((await show(store)).items[0]!.due, '2026-03-04+05:45');
});

test('a day names its clock to whoever has another one', async () => {
  const store = await newStore();
  const items = [task('own', 'A.', { due: '2026-03-04' }), task('other', 'B.', { due: '2026-03-04Z' }), task('minute', 'C.', { due: '2026-03-04T17:00Z' })];
  await on(store, '2026-03-02T09:00:00-08:00', items);
  const print = async (command: string, zone: string): Promise<string[]> => [...(await cli([command, '--store', store.dir], { env: { TZ: zone } })).out.matchAll(/2026-03-04[^:\n]*(?::\d\d UTC\S*)?/g)].map(([found]) => found.trim().replace(/ {2}.*/, ''));
  // `due` counts from now on for whoever sits here, so it is their clock.
  assert.deepEqual(await print('due', 'America/Los_Angeles'), ['2026-03-04 09:00 UTC-8', '2026-03-04 UTC', '2026-03-04']);
  assert.deepEqual(await print('due', 'UTC'), ['2026-03-04 17:00 UTC', '2026-03-04', '2026-03-04 UTC-8']);
  // The others show everything by the clock of the checkpoint, and are the same on every computer.
  const shown = (await cli(['show', '--store', store.dir], { env: { TZ: 'UTC' } })).out;
  assert.deepEqual([...shown.matchAll(/^ {4}due (.*)$/gm)].map(([, one]) => one), ['2026-03-04 09:00 UTC-8', '2026-03-04 UTC', '2026-03-04']);
  assert.match((await brief(store, { now })).text, /B\. Due 2026-03-04 UTC\.[^]*A\. Due 2026-03-04\./);
});

test('a merge brings a date with its clock, and two dates are a conflict, also of one day', async () => {
  const store = await newStore();
  await on(store, '2026-03-02T09:00:00Z', [task('call', 'Call the bank.')]);
  await startBranch(store, 'side');
  await on(store, '2026-03-02T10:00:00-08:00', [{ id: 'task:call', due: '2026-03-04' }], { branch: 'side' });
  await on(store, '2026-03-02T10:00:00Z', [task('other')]);
  assert.equal((await merge(store, 'side')).result, 'merged');
  assert.deepEqual((await due(store, { now })).items.map(({ ends, item }) => [ends, item.due]), [['2026-03-05T08:00:00Z', '2026-03-04-08:00']]);
  await on(store, '2026-03-02T19:00:00-08:00', [{ id: 'task:call', due: '2026-03-05' }], { branch: 'side' });
  await on(store, '2026-03-02T20:00:00Z', [{ id: 'task:call', due: '2026-03-05' }]);
  const stopped = await merge(store, 'side');
  assert.deepEqual(stopped.result === 'conflicts' && stopped.conflicts.map(({ ours, theirs }) => [ours!.due, theirs!.due]), [['2026-03-05Z', '2026-03-05-08:00']]);
  assert.match((await cli(['merge', 'side', '--store', store.dir])).err, /ours: .* Due 2026-03-05 UTC\.\n {4}theirs: .* Due 2026-03-05 UTC-8\./);
  assert.equal((await merge(store, 'side', { take: 'theirs' })).result, 'merged');
  assert.equal((await due(store, { now })).items[0]!.ends, '2026-03-06T08:00:00Z');
  assert.deepEqual(await ids(store, { ref: 'side', now }), ['task:call']);
});

test('the brief shows a date, and what is late stands before what comes', async () => {
  const store = await newStore();
  await on(store, '2026-03-02T09:00:00-08:00', [
    task('a', 'Free work.', { quote: 'Do it, please.' }),
    task('b', 'Next week.', { due: '2026-03-09' }),
    task('c', 'Call the bank.', { due: '2026-03-04T17:00-08:00', reason: 'It closes then.' }),
    { id: 'goal:shop', text: 'The shop is open.', who: 'Ingrid' },
    { id: 'question:price', text: 'What does it cost?', who: 'Ingrid', due: '2026-03-03' },
  ]);
  const made = await brief(store, { now });
  assert.deepEqual(made.open.map(({ id }) => id), ['goal:shop', 'task:c', 'task:b', 'task:a']);
  assert.match(made.text, /- \[task:c\] Call the bank\. Due 2026-03-04 17:00 UTC-8\. Why: It closes then\./);
  assert.match(made.text, /- \[question:price\] What does it cost\? Due 2026-03-03\./);
  // The same text whenever it is made, but for its age.
  const later = await brief(store, { now: new Date('2026-04-04T12:00:00Z') });
  assert.equal(later.text.replace(/\d+ days ago/, ''), made.text.replace(/\d+ days? ago/, ''));
  await on(store, '2026-03-04T09:00:00-08:00', [{ id: 'task:c', status: 'done' }]);
  assert.match((await brief(store)).text, /- \[task:c\] Call the bank\. Done\. Why/);
});
