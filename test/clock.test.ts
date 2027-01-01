import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { tryGit } from '../src/git/run.ts';
import { blame, brief, diff, find, log, merge, readEvents, save, show, startBranch, takeBack, unread, verify, writeBrief, type Brief, type Draft, type Store } from '../src/index.ts';
import { offsetHere } from '../src/times.ts';
import { cli, draft, folder, newStore, task, verified } from './help.ts';

/** Both dates of a commit, as git keeps them. */
async function dates(store: Store, ref = 'main'): Promise<string[]> {
  const { out } = await tryGit(store.dir, ['log', '-1', '--date=raw', '--format=%ad%n%cd', ref, '--']);
  return out.toString().trim().split('\n');
}
const offsets = async (store: Store, ref?: string): Promise<string[]> => (await dates(store, ref)).map((date) => date.split(' ')[1]!);
const line = (text: string): string => /The work was .*/.exec(text)![0];
const when = (from: string, to: string, recorded: string): Partial<Draft['envelope']> => ({ happened: { from, to }, recorded });

/** Does something as on a computer whose clock is in this zone. */
async function inZone<T>(zone: string, work: () => Promise<T>): Promise<T> {
  const old = process.env['TZ'];
  process.env['TZ'] = zone;
  try {
    return await work();
  } finally {
    if (old === undefined) delete process.env['TZ'];
    else process.env['TZ'] = old;
  }
}

test('the brief tells the times by the clock of the writer, and the store keeps them in UTC', async () => {
  const store = await newStore();
  // The offset of `recorded` is another one, and that of the end of the work counts.
  await save(store, draft('First', [task('a')], when('2026-03-02T18:10:00+01:00', '2026-03-02T10:30:00-08:00', '2026-03-02T18:38:00Z')));
  const made = await brief(store, { now: new Date('2026-03-02T18:41:00Z') });
  assert.equal(line(made.text), 'The work was from Monday, March 2, 2026, 09:10 to 10:30 (UTC-8). It was written down at 10:38, 3 minutes ago. A clock time in the notes below is of that clock if this checkpoint wrote the note; older and merged notes can have another.');
  assert.deepEqual([made.offset, made.happened, made.recorded], ['-08:00', { from: '2026-03-02T17:10:00Z', to: '2026-03-02T18:30:00Z' }, '2026-03-02T18:38:00Z']);
  assert.deepEqual(await dates(store), [`${Date.parse('2026-03-02T18:30:00Z') / 1000} -0800`, `${Date.parse('2026-03-02T18:38:00Z') / 1000} -0800`]);
  const { out } = await tryGit(store.dir, ['log', '-1', '--format=%B', 'main', '--']);
  assert.match(out.toString(), /\nHappened: 2026-03-02T17:10:00Z\/2026-03-02T18:30:00Z\nRecorded: 2026-03-02T18:38:00Z\n/);
  assert.ok(!JSON.stringify(readEvents(store)).includes('offset'));
  assert.equal((await verify(store)).ok, true);
});

test('a time with Z is UTC, and then nothing is said about the times in the notes', async () => {
  const store = await newStore();
  await save(store, draft('First', [], when('2026-03-02T17:10:00Z', '2026-03-02T18:30:00Z', '2026-03-02T10:38:00-08:00')));
  const { text } = await brief(store, { now: new Date('2026-03-02T18:41:00Z') });
  assert.equal(line(text), 'The work was from Monday, March 2, 2026, 17:10 to 18:30 (UTC). It was written down at 18:38, 3 minutes ago.');
  assert.deepEqual(await offsets(store), ['+0000', '+0000']);
});

test('over midnight both days have their name, and so has the day on which it was written down', async () => {
  const store = await newStore();
  const now = new Date('2026-03-03T17:00:00Z');
  await save(store, draft('First', [], when('2026-03-02T22:10:00-08:00', '2026-03-03T01:30:00-08:00', '2026-03-03T01:38:00-08:00')));
  assert.match(line((await brief(store, { now })).text), /^The work was from Monday, March 2, 2026, 22:10 to Tuesday, March 3, 2026, 01:30 \(UTC-8\)\. It was written down at 01:38, 7 hours ago\. /);
  await save(store, draft('Second', [], when('2026-03-02T20:10:00-08:00', '2026-03-02T23:30:00-08:00', '2026-03-03T08:00:00-08:00')));
  assert.match(line((await brief(store, { now })).text), /^The work was from Monday, March 2, 2026, 20:10 to 23:30 \(UTC-8\)\. It was written down on Tuesday, March 3, 2026, at 08:00, 1 hour ago\. /);
});

test('without a time in the draft the offset is that of the computer at that moment', async () => {
  const store = await newStore();
  const input = (title: string, recorded?: string): string => JSON.stringify(draft(title, [task(title.toLowerCase()), task('left')], recorded === undefined ? {} : { recorded }));
  await cli(['save', '--store', store.dir], { input: input('First'), env: { TZ: 'Asia/Kathmandu' } });
  assert.deepEqual(await offsets(store), ['+0545', '+0545']);
  // `recorded` alone counts, whatever the computer has.
  await cli(['save', '--store', store.dir], { input: input('Second', '2026-01-05T09:00:00-03:30'), env: { TZ: 'Asia/Kathmandu' } });
  assert.deepEqual(await offsets(store), ['-0330', '-0330']);
  // In summer the same clock is another one.
  const both = await inZone('America/Los_Angeles', async () => ['2026-01-06T09:00:00Z', '2026-07-06T09:00:00Z'].map(offsetHere));
  assert.deepEqual(both, ['-08:00', '-07:00']);
  assert.deepEqual(await verified(store), { ok: true, checkpoints: 2, problems: [], without_event: 0 });
});

const MAY_DIFFER = ' A clock time in the notes below is of that clock if this checkpoint wrote the note; older and merged notes can have another.';

test('a merge and a take-back keep the clock of the checkpoint they build on, whatever the computer has', async () => {
  const now = new Date('2026-03-02T19:05:00Z');
  const later = { now: new Date('2026-03-02T19:08:00Z') };
  const head = async (store: Store, ref: string): Promise<string> => line((await brief(store, { ...later, ref })).text);
  // Osman writes on `main` and Ingrid on `side`, each with a clock time in a note.
  const twoZones = async (main: string, side: string): Promise<Store> => {
    const store = await newStore();
    await save(store, draft('Teas', [task('left')], { recorded: main }));
    await startBranch(store, 'side');
    await save(store, draft('Side', [task('side', 'Ingrid looks again at 10:20.')], { recorded: side }), { branch: 'side', changes: true });
    await save(store, draft('Main', [task('main', 'Osman looks again at 23:10.')], { recorded: main }), { changes: true });
    return store;
  };
  const back = (store: Store, branch: string): Promise<unknown> => takeBack(store, 'task:left', { reason: 'Nobody asked for it.', branch, now });

  const store = await twoZones('2026-03-02T23:10:00+05:30', '2026-03-02T10:20:00-08:00');
  await inZone('Asia/Kathmandu', () => merge(store, 'side', { now }));
  assert.deepEqual(await offsets(store), ['+0530', '+0530']);
  assert.equal(await head(store, 'main'), `The work was from Tuesday, March 3, 2026, 00:35 to 00:35 (UTC+5:30). It was written down at 00:35, 3 minutes ago.${MAY_DIFFER}`);
  await inZone('Asia/Kathmandu', () => back(store, 'side'));
  assert.deepEqual(await offsets(store, 'side'), ['-0800', '-0800']);
  assert.equal(await head(store, 'side'), `The work was from Monday, March 2, 2026, 11:05 to 11:05 (UTC-8). It was written down at 11:05, 3 minutes ago.${MAY_DIFFER}`);

  // Notes in UTC stay notes in UTC on a laptop, and nothing is said about them.
  const server = await twoZones('2026-03-02T17:40:00Z', '2026-03-02T10:20:00-08:00');
  const plain = 'The work was from Monday, March 2, 2026, 19:05 to 19:05 (UTC). It was written down at 19:05, 3 minutes ago.';
  await inZone('America/Los_Angeles', () => back(server, 'main'));
  assert.deepEqual([await offsets(server), await head(server, 'main')], [['+0000', '+0000'], plain]);
  await inZone('America/Los_Angeles', () => merge(server, 'side', { now }));
  assert.deepEqual([await offsets(server), await head(server, 'main')], [['+0000', '+0000'], plain]);
  assert.equal((await verify(server)).ok, true);
});

test('a brief that version 0.1.1 gave is written in UTC, and nothing is said about the notes', async () => {
  const store = await newStore();
  await save(store, draft('First', [task('tea')], when('2026-03-02T17:10:00Z', '2026-03-02T18:30:00Z', '2026-03-02T18:38:00Z')));
  const { offset, text, unchanged, ...old } = await brief(store, { now: new Date('2026-03-02T18:41:00Z') });
  assert.deepEqual([offset, unchanged], ['+00:00', []]);
  // It had neither `offset` nor `changed_at`.
  assert.equal(writeBrief({ ...old, unchanged: [] } as unknown as Brief), text);
  const marked = writeBrief({ ...old, unchanged: [{ id: 'task:tea', since: '2026-02-20', at_least: false }] } as unknown as Brief);
  assert.equal(line(marked), 'The work was from Monday, March 2, 2026, 17:10 to 18:30 (UTC). It was written down at 18:38, 3 minutes ago.');
  assert.match(marked, /\[task:tea\] .* \(unchanged since 2026-02-20\)\n/);
});

test('offsets of half and three quarter hours are right, and one that no clock has counts as UTC', async () => {
  const cases = [['+05:30', 'UTC+5:30', '23:30'], ['+05:45', 'UTC+5:45', '23:45'], ['-03:30', 'UTC-3:30', '14:30'], ['+14:00', 'UTC+14', '08:00'], ['-00:00', 'UTC', '18:00'], ['+23:00', 'UTC', '18:00']] as const;
  for (const [offset, name, hour] of cases) {
    const store = await newStore();
    const local = (minutes: number): string => {
      const [hours, more] = [Number(offset.slice(1, 3)), Number(offset.slice(4))];
      const ahead = (offset.startsWith('-') ? -1 : 1) * (hours * 60 + more);
      return new Date(Date.UTC(2026, 2, 2, 18, minutes + ahead)).toISOString().replace('.000Z', offset);
    };
    await save(store, draft('First', [], when(local(-5), local(0), local(1))));
    const { text } = await brief(store);
    assert.ok(line(text).includes(` to ${hour} (${name}). `), `${offset}: ${line(text)}`);
    const { out } = await cli(['log', '--store', store.dir]);
    assert.ok(out.includes(`${hour} ${name}  main  First`), out);
  }
  // Somebody can write any offset into a commit by hand.
  const store = await newStore();
  await save(store, draft('First', [], { recorded: '2026-03-02T18:00:00Z' }));
  const [tree, message] = await Promise.all([['rev-parse', 'main^{tree}'], ['log', '-1', '--format=%B', 'main']].map(async (args) => (await tryGit(store.dir, args)).out.toString().trim()));
  const env = { GIT_AUTHOR_NAME: 'a', GIT_AUTHOR_EMAIL: 'a@example.invalid', GIT_AUTHOR_DATE: '@1772474400 +9900', GIT_COMMITTER_NAME: 'a', GIT_COMMITTER_EMAIL: 'a@example.invalid', GIT_COMMITTER_DATE: '@1772474400 +9900' };
  const { out: strange } = await tryGit(store.dir, ['commit-tree', tree!], `${message}\n`, env);
  assert.deepEqual([(await show(store, strange.toString().trim())).offset, (await log(store, { ref: strange.toString().trim() }))[0]!.offset], ['+00:00', '+00:00']);
});

test('an evening in the west is not the next day: log, show, unread, blame, find, diff and the days in the brief', async () => {
  const store = await newStore();
  const items = [
    { id: 'decision:kettle', text: 'The kettle is red.', who: 'Ingrid', quote: 'Red, please.' },
    { id: 'rule:ask', text: 'Ask before you buy.', who: 'Osman' },
    { id: 'fact:tap', text: 'The tap is slow.', who: 'Osman', valid_to: '2026-04-01T20:00:00-08:00' },
    { id: 'task:tea', text: 'Buy tea.', who: 'Osman', valid_from: '2026-03-02' },
  ];
  const record = [{ n: 1, time: '2026-03-02T21:15:00-08:00', kind: 'asked', text: 'Red, please, the kettle.' }];
  // In UTC all of this is on the 3rd of March.
  const { id } = await save(store, draft('First', items, when('2026-03-02T21:10:00-08:00', '2026-03-02T21:30:00-08:00', '2026-03-02T21:31:00-08:00')), { record });
  const short = id.slice(0, 10);
  const print = async (...args: string[]): Promise<string> => (await cli([...args, '--store', store.dir], { env: { LANG: 'de_DE.UTF-8', LC_ALL: 'de_DE.UTF-8', TZ: 'Asia/Kathmandu' } })).out;
  assert.equal(await print('log'), `${short}  2026-03-02 21:30 UTC-8  main  First  (4 new)\n`);
  const shown = await print('show');
  for (const part of ['happened   Monday, March 2, 2026, 21:10 to 21:30 (UTC-8)\nrecorded   2026-03-02 21:31 UTC-8\n', 'Ingrid, inferred, since 2026-03-02 21:30 UTC-8\n', 'since 2026-03-02 21:30 UTC-8 until 2026-04-01 20:00 UTC-8\n', 'Osman, inferred, since 2026-03-02\n']) assert.ok(shown.includes(part), `${part}\n${shown}`);
  assert.ok((await print('unread')).startsWith(`${short}  2026-03-02 21:30 UTC-8  main  First\n`));
  assert.ok((await print('blame', 'task:tea')).startsWith(`${short}  2026-03-02 21:31 UTC-8  main  brought by builder`));
  const found = await print('find', 'kettle');
  for (const part of [`2026-03-02 21:30 UTC-8  decision  ${short}  `, `2026-03-02 21:15 UTC-8  asked  ${short}  1  `]) assert.ok(found.includes(part), found);
  const { text } = await brief(store);
  for (const part of ['Ingrid, 2026-03-02: "Red, please."', 'Osman, 2026-03-02.', 'Until 2026-04-01 20:00 UTC-8.']) assert.ok(text.includes(part), `${part}\n${text}`);
  assert.equal((await print('brief')).split('\n').slice(6).join('\n'), text.split('\n').slice(6).join('\n'));

  // As data all times are UTC, and the offset stands beside them.
  const later = when('2026-03-12T21:10:00-07:00', '2026-03-12T21:30:07-07:00', '2026-03-12T21:31:00-07:00');
  await save(store, draft('Second', [{ id: 'fact:tap', valid_from: '2026-03-02T21:30:07-08:00' }], later), { changes: true });
  const data = [(await log(store))[1]!, await show(store, id), (await unread(store)).checkpoints[0]!, (await blame(store, 'task:tea'))[0]!, ...(await find(store, 'kettle')).items, ...(await find(store, 'kettle')).rows];
  assert.deepEqual(data.map(({ offset }) => offset), data.map(() => '-08:00'));
  assert.equal((await diff(store, 'main')).offset, '-07:00');
  assert.ok(JSON.stringify(data).includes('"2026-03-03T05:30:00Z"') && !JSON.stringify(data).includes('T21:'));
  // Both sides by the clock of the newer one, and to the second.
  assert.match(await print('diff', 'main'), /- valid_from: 2026-03-02 22:30:00 UTC-7\n {4}\+ valid_from: 2026-03-02 22:30:07 UTC-7\n/);
  const { text: after, unchanged } = await brief(store);
  assert.deepEqual(unchanged, [{ id: 'task:tea', since: '2026-03-03', changed_at: '2026-03-03T05:30:00Z', at_least: false }]);
  assert.match(after, /\[task:tea\] .* \(unchanged since 2026-03-02\)\n/);
});

test('an answer with a record has the offset of the last row', async () => {
  const store = await newStore();
  const dir = folder();
  const rows = [['2026-03-02T09:20:00-08:00', 2], ['2026-03-02T09:10:00-08:00', 1]].map(([time, n]) => JSON.stringify({ n, time, kind: 'asked', text: 'Take 3.90.' }));
  writeFileSync(join(dir, 'record.jsonl'), `${rows.join('\n')}\n`);
  const input = JSON.stringify({ title: 'First', state: 'Shipping has a price.', items: [] });
  const { code, err } = await cli(['save', '--written', '-', '--record', join(dir, 'record.jsonl'), '--store', store.dir], { input });
  assert.deepEqual([code, err], [0, '']);
  const { envelope, offset } = await show(store);
  assert.deepEqual([envelope.happened, offset], [{ from: '2026-03-02T17:10:00Z', to: '2026-03-02T17:20:00Z' }, '-08:00']);
});
