import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { commitOnTip } from '../src/commit.ts';
import type { Content } from '../src/form/types.ts';
import { find, log, readEvents, rebuildEvents, save, show, verify, type Row, type Store } from '../src/index.ts';
import { stageRecord } from '../src/record/files.ts';
import { allObjects, at, cli, draft, folder, newStore, refusal, run, task } from './help.ts';

const root = fileURLToPath(new URL('../..', import.meta.url));
const row = (n: number, text: string, more: Partial<Row> = {}): Row => ({ n, time: at(n), kind: 'said', text, ...more });
const lines = (rows: unknown[]): string => rows.map((entry) => `${JSON.stringify(entry)}\n`).join('');
const fileOf = (store: Store, id: string): string => join(store.dir, 'records', `${id}.jsonl`);

/** Every byte of every file below a folder. */
function allFiles(dir: string): string {
  return readdirSync(dir, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile()).map((entry) => readFileSync(join(entry.parentPath, entry.name), 'latin1')).join('\n');
}

test('a record lies beside the git data, for its owner only', async () => {
  const store = await newStore();
  const saved = await save(store, draft('First', [task('a')]), { record: lines([row(1, 'We begin.', { source: 'turn:1' }), row(2, 'It works.')]) });
  assert.deepEqual(saved.record, { rows: 2, left_out: { keys: 0, rules: 0 } });
  assert.equal(readFileSync(fileOf(store, saved.id), 'utf8'), lines([{ n: 1, time: at(1), kind: 'said', text: 'We begin.', source: 'turn:1' }, row(2, 'It works.')]));
  assert.equal(statSync(fileOf(store, saved.id)).mode & 0o777, 0o600);
  assert.equal(statSync(join(store.dir, 'records')).mode & 0o777, 0o700);
  assert.deepEqual(readdirSync(join(store.dir, 'records')), [`${saved.id}.jsonl`]);
  assert.equal((await show(store)).record_rows, 2);
  assert.match((await cli(['show', '--store', store.dir])).out, /^record {5}2 rows, only on this computer$/m);
  await save(store, draft('Second', [task('a')]));
  assert.equal((await show(store)).record_rows, null);
  assert.doesNotMatch((await cli(['show', '--store', store.dir])).out, /^record {5}/m);
});

test('a record is in no commit, in no event, in no clone and in no push', async () => {
  const store = await newStore();
  const marker = 'Zanzibar pepper';
  const { id } = await save(store, draft('First', [task('a')]), { record: [row(1, `We talked about ${marker}.`)] });
  assert.ok(allFiles(store.dir).includes(marker));
  await rebuildEvents(store);
  assert.ok(!(await allObjects(store)).includes(marker), 'a git object');
  assert.ok(!JSON.stringify(readEvents(store)).includes(marker), 'an event');

  const clones = folder();
  const other = join(clones, 'pushed');
  assert.equal((await run('git', ['clone', '--quiet', '--mirror', store.dir, join(clones, 'mirror')])).code, 0);
  assert.equal((await run('git', ['clone', '--quiet', '--no-local', store.dir, join(clones, 'copy')])).code, 0);
  assert.equal((await run('git', ['init', '--quiet', '--bare', other])).code, 0);
  assert.equal((await run('git', ['--git-dir', store.dir, 'push', '--quiet', '--mirror', other])).code, 0);
  for (const name of ['mirror', 'copy', 'pushed']) {
    const dir = join(clones, name);
    // The checkpoint has come along, so an empty clone cannot pass here.
    assert.equal((await run('git', ['-C', dir, 'rev-parse', name === 'copy' ? 'HEAD' : 'main'])).out.trim(), id, name);
    assert.ok(!existsSync(join(dir, 'records')), name);
    // Objects are packed, so they are looked at through git.
    assert.ok(!(await run('git', ['-C', dir, 'cat-file', '--batch', '--batch-all-objects'])).out.includes(marker), name);
    assert.ok(!allFiles(dir).includes(marker), name);
  }
});

test('the rows go through the filter, and what is left out is counted', async () => {
  const store = await newStore();
  writeFileSync(join(store.dir, 'rules.json'), JSON.stringify({ rules: [{ name: 'client', words: ['Blue Heron'] }] }));
  const secret = ['x7Kq9', 'Lm2Rt8', 'Vz4Wp1'].join('');
  const rows = [
    row(1, 'The shop is for tea.'),
    row(2, 'The shop is for the blue heron.'),
    row(3, `password = ${secret}`),
    row(4, 'Fine.', { source: 'blue-heron/turn-4' }),
    row(5, 'Here is the token'),
    row(6, `${secret}${secret}`),
    row(7, 'It is in use.'),
  ];
  const saved = await save(store, draft('First', [task('a')]), { record: rows });
  assert.deepEqual(saved.record, { rows: 2, left_out: { keys: 3, rules: 2 } });
  const text = readFileSync(fileOf(store, saved.id), 'utf8');
  assert.deepEqual(text.trim().split('\n').map((line) => JSON.parse(line).n), [1, 7]);
  assert.ok(!allFiles(store.dir).includes(secret));
  // The checkpoint itself lost nothing, and it says nothing about the record.
  assert.deepEqual((await show(store)).envelope.left_out, { keys: 0, rules: 0 });
});

test('when the record cannot be used, nothing is saved and no message quotes it', async () => {
  const store = await newStore();
  const good = row(1, 'We begin.');
  const bad: [unknown, RegExp][] = [
    ['{"n": 1, "Mango', /line 1 is not valid JSON/],
    [lines([good, { ...good, text: 'Mango' }]), /line 2 has a number that stood there before/],
    [lines([{ ...good, n: 1.5 }]), /line 1\.n must be a whole number/],
    [lines([{ ...good, time: 'Mango' }]), /line 1\.time/],
    [lines([{ ...good, time: '2026-02-30T09:00:00Z' }]), /line 1 has a time that does not exist/],
    [lines([{ ...good, text: 'Mango \u001b[31mred' }]), /line 1\.text/],
    [lines([{ ...good, text: 'Mango \u202eder' }]), /line 1\.text/],
    [lines([{ ...good, kind: 'Mango pie' }]), /line 1\.kind/],
    [lines([{ ...good, mood: 'Mango' }]), /unknown field "mood"/],
    [lines([{ n: 1, time: at(1), kind: 'said' }]), /line 1 has no "text"/],
    ['\n', /it has no row/],
  ];
  for (const [record, message] of bad) {
    const refused = await refusal(save(store, draft('First', [task('a')]), { record: record as string }));
    assert.equal(refused.code, 'RECORD');
    assert.match(refused.message, message);
    assert.doesNotMatch(refused.message, /Mango/);
  }
  const missing = await cli(['save', '--record', join(folder(), 'nothing.jsonl'), '--store', store.dir], { input: JSON.stringify(draft('First', [task('a')])) });
  assert.deepEqual([missing.code, missing.err], [1, 'The file of the record cannot be read, so nothing was saved.\n']);
  assert.deepEqual(await log(store), []);
  assert.ok(!existsSync(join(store.dir, 'records')));
});

test('a refused draft leaves no rows behind, and a folder that cannot be written saves nothing', async () => {
  const store = await newStore();
  assert.equal((await refusal(save(store, draft('First', [{ id: 'task:a' }]), { record: [row(1, 'We begin.')] }))).code, 'FORM');
  assert.deepEqual(readdirSync(join(store.dir, 'records')), []);
  const second = await newStore();
  writeFileSync(join(second.dir, 'records'), 'in the way');
  assert.equal((await refusal(save(second, draft('First', [task('a')]), { record: [row(1, 'We begin.')] }))).code, 'STORE');
  assert.deepEqual(await log(second), []);
});

test('the record stands before the branch moves, and is gone again when the branch did not move', async () => {
  const store = await newStore();
  const { id } = await save(store, draft('First', [task('a')]));
  const seen: string[] = [];
  const staged = stageRecord(store, [row(1, 'We begin.')]);
  const build = async (tip: string | null): Promise<Content> => ({ ...(await show(store, tip!)), envelope: { ...(await show(store, tip!)).envelope, title: 'Second', parents: [tip!] }, items: [] });
  // Somebody else moves the branch each time in between, but for the last time.
  let others = 0;
  const look = (when: string, at: string): number => seen.push(`${when} ${existsSync(fileOf(store, at))} ${readFileSync(join(store.dir, 'refs/heads/main'), 'utf8').trim() === at}`);
  const written = await commitOnTip(store, 'main', async (tip) => {
    const made = await build(tip);
    if (others++ < 1) await save(store, draft(`Other ${others}`), { changes: true });
    return made;
  }, {
    before: (at) => (staged.before(at), look('before', at)),
    missed: (at) => (staged.missed(at), look('missed', at)),
    moved: (at) => (staged.moved(at), look('moved', at)),
  });
  staged.drop();
  assert.deepEqual(seen, ['before true false', 'missed false false', 'before true false', 'moved true true']);
  assert.deepEqual(readdirSync(join(store.dir, 'records')), [`${written!.id}.jsonl`]);
  assert.notEqual(written!.id, id);
});

test('a branch that cannot be moved leaves no record behind', async () => {
  const store = await newStore();
  mkdirSync(join(store.dir, 'refs/heads/main'));
  writeFileSync(join(store.dir, 'refs/heads/main/x'), 'in the way');
  await refusal(save(store, draft('First', [task('a')]), { record: [row(1, 'We begin.')] }));
  assert.deepEqual(readdirSync(join(store.dir, 'records')), []);
});

test('several writers at once keep each their own record', async () => {
  const store = await newStore();
  const saved = await Promise.all(Array.from({ length: 8 }, (_, n) => save(store, draft(`Work ${n}`, [task(`work-${n}`)]), { changes: true, record: [row(n, `Row of writer ${n}.`)] })));
  assert.equal((await log(store)).length, 8);
  saved.forEach(({ id }, n) => assert.equal(JSON.parse(readFileSync(fileOf(store, id), 'utf8')).text, `Row of writer ${n}.`));
  assert.equal(readdirSync(join(store.dir, 'records')).length, 8);
  assert.equal((await verify(store)).ok, true);
});

test('a line break in a row becomes a space, and a time with an offset becomes UTC', async () => {
  const store = await newStore();
  const { id } = await save(store, draft('First', [task('a')]), { record: [row(1, 'One line.\n\tAnd another.\n', { time: '2026-01-05T11:01:00+02:00' })] });
  assert.deepEqual(JSON.parse(readFileSync(fileOf(store, id), 'utf8')), { n: 1, time: '2026-01-05T09:01:00Z', kind: 'said', text: 'One line. And another.' });
});

test('verify names a record without a checkpoint and one that cannot be read; a missing one is no fault', async () => {
  const store = await newStore();
  const { id } = await save(store, draft('First', [task('a')]), { record: [row(1, 'We begin.')] });
  await save(store, draft('Second', [task('b')]));
  assert.equal((await verify(store)).ok, true);
  const names = [`${'0'.repeat(40)}.jsonl`, `${'1'.repeat(40)}.jsonl`, 'notes.txt', 'young.part', 'old.part'];
  for (const name of names) writeFileSync(join(store.dir, 'records', name), lines([row(1, 'We begin.')]));
  for (const name of [names[0]!, 'old.part']) utimesSync(join(store.dir, 'records', name), new Date(2020, 0), new Date(2020, 0));
  const left = ' A save that was broken off leaves one like it, and it can be deleted.';
  // The young ones may belong to a save that is still running.
  const problem = (name: string, more: string): object => ({ checkpoint: null, problem: `The file "records/${name}" belongs to no checkpoint.${more}` });
  assert.deepEqual((await verify(store)).problems.toSorted((a, b) => (a.problem < b.problem ? -1 : 1)), [problem(names[0]!, left), problem('notes.txt', ''), problem('old.part', left)]);

  const broken = await newStore();
  const first = await save(broken, draft('First', [task('a')]), { record: [row(1, 'The kettle is new.')], seal: false });
  await save(broken, draft('Second', [task('b')]), { record: [row(2, 'The kettle is old.')] });
  writeFileSync(fileOf(broken, first.id), '{"n": 1, "text": "The kettle\n');
  assert.deepEqual((await verify(broken)).problems, [{ checkpoint: first.id, problem: 'The record cannot be used: line 1 is not valid JSON.' }]);
  // The rest is still searched, and it is said that something is missing.
  const found = await find(broken, 'kettle');
  assert.deepEqual([found.rows.map(({ n }) => n), found.broken_records], [[2], 1]);
  assert.match((await cli(['find', 'kettle', '--store', broken.dir])).err, /^1 record could not be read/);
  assert.equal(id.length, 40);
});

test('the folder of the records is closed for others again when somebody opened it', async () => {
  const store = await newStore();
  mkdirSync(join(store.dir, 'records'));
  chmodSync(join(store.dir, 'records'), 0o755);
  await save(store, draft('First', [task('a')]), { record: [row(1, 'We begin.')] });
  assert.equal(statSync(join(store.dir, 'records')).mode & 0o777, 0o700);
});

test('the schema of a record needs no other file and says the same as the others where they share a part', () => {
  const read = (name: string): { $defs: Record<string, unknown> } => JSON.parse(readFileSync(join(root, `schema/${name}-0.1.schema.json`), 'utf8'));
  const [record, checkpoint, drafts] = [read('record').$defs, read('checkpoint').$defs, read('draft').$defs];
  for (const name of ['time', 'line']) assert.deepEqual(record[name], checkpoint[name], name);
  // What only the record has must not hide a part of another file.
  for (const name of ['row', 'rowKind']) assert.ok(!Object.hasOwn(checkpoint, name) && !Object.hasOwn(drafts, name), name);
  assert.deepEqual(Object.keys(record).toSorted(), ['line', 'row', 'rowKind', 'time']);
  assert.equal(JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).exports['./record-schema'], './schema/record-0.1.schema.json');
});
