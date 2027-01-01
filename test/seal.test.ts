import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHmac } from 'node:crypto';
import fs, { appendFileSync, chmodSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { join } from 'node:path';
import { test } from 'node:test';
import { openStore, readEvents, save, show, takeBack, verify, type Row, type Store } from '../src/index.ts';
import { stageRecord } from '../src/record/files.ts';
import { changed, envelope as inEnvelope } from './cases.ts';
import { makeChain, putSent } from './two-computers.ts';
import { allObjects, at, cli, cliFile, draft, folder, newStore, refusal, run, task } from './help.ts';

const row = (n: number, text: string): Row => ({ n, time: at(n), kind: 'said', text });
const rows = [row(1, 'We begin.'), row(2, 'The kettle costs 30.'), row(3, 'It works.')];
const recordOf = (store: Store, id: string): string => join(store.dir, 'records', `${id}.jsonl`);
const saltOf = (store: Store, id: string): string => join(store.dir, 'salts', id);
const stateOf = async (store: Store, id: string): Promise<string | undefined> => (await verify(store)).records.find((one) => one.checkpoint === id)?.record;

async function sealed(): Promise<{ store: Store; id: string }> {
  const store = await newStore();
  const { id } = await save(store, draft('First', [task('a')]), { record: rows });
  return { store, id };
}

test('the seal is worked out from the rows as they are stored and a salt that stays here', async () => {
  const { store, id } = await sealed();
  const { envelope } = await show(store);
  const salt = readFileSync(saltOf(store, id), 'utf8');
  assert.match(salt, /^[0-9a-f]{64}\n$/);
  // As docs/FORMAT.md says it, so that another program can do the same.
  const seal = createHmac('sha256', Buffer.from(salt.trim(), 'hex')).update(readFileSync(recordOf(store, id))).digest('hex');
  assert.deepEqual([envelope.format, envelope.record], ['checkpoint/0.2', { rows: 3, seal }]);
  assert.deepEqual([statSync(saltOf(store, id)).mode & 0o777, statSync(join(store.dir, 'salts')).mode & 0o777], [0o600, 0o700]);
  assert.deepEqual(await verify(store), { ok: true, checkpoints: 1, problems: [], without_event: 0, records: [{ checkpoint: id, record: 'whole' }] });
});

test('the salt is in no commit, no event and no clone, and no two seals are the same', async () => {
  const store = await newStore();
  const first = await save(store, draft('First', [task('a')]), { record: rows });
  const second = await save(store, draft('Second', [task('b')]), { record: rows });
  const [one, other] = [first, second].map(({ id }) => readFileSync(saltOf(store, id), 'utf8').trim()) as [string, string];
  assert.notEqual(one, other);
  assert.notEqual((await show(store, first.id)).envelope.record!.seal, (await show(store)).envelope.record!.seal);
  const objects = await allObjects(store);
  for (const salt of [one, other]) assert.ok(!objects.includes(salt) && !JSON.stringify(readEvents(store)).includes(salt));
  const clone = join(folder(), 'clone');
  assert.equal((await run('git', ['clone', '--quiet', '--mirror', store.dir, clone])).code, 0);
  assert.ok(!existsSync(join(clone, 'salts')) && !existsSync(join(clone, 'records')));
});

test('one changed letter is noticed, and verify names the checkpoint and the record', async () => {
  const { store, id } = await sealed();
  await save(store, draft('Second', [task('b')]), { record: [row(4, 'We go on.')] });
  const text = readFileSync(recordOf(store, id), 'utf8');
  writeFileSync(recordOf(store, id), text.replace('costs 30', 'costs 80'));
  const found = await verify(store);
  assert.equal(found.ok, false);
  assert.deepEqual(found.problems, [{ checkpoint: id, problem: `Its record "records/${id}.jsonl" was changed after it was saved, or the salt beside it was.` }]);
  assert.deepEqual(found.records.map(({ record }) => record), ['changed', 'whole']);
  const { code, out } = await cli(['verify', '--store', store.dir]);
  assert.equal(code, 1);
  // The other one is whole, and has no line of its own.
  assert.match(out, /^1 record is whole\.$/m);
  assert.doesNotMatch(out, /record whole/);
  assert.match(out, new RegExp(`^${id.slice(0, 10)}  Its record "records/${id}\\.jsonl" was changed`, 'm'));
  assert.match(out, new RegExp(`^${id.slice(0, 10)}  record changed$`, 'm'));
  assert.ok(!out.includes('kettle'));
});

test('every other change to its rows is noticed too, also one that breaks the form', async () => {
  const { store, id } = await sealed();
  const text = readFileSync(recordOf(store, id), 'utf8');
  const lines = text.split('\n').slice(0, -1);
  const changes = {
    'a row is gone': lines.slice(1).join('\n'),
    'the last row is gone': `${lines.slice(0, 2).join('\n')}\n`,
    'nothing is left': '',
    'a row stands between them': `${[lines[0], JSON.stringify(row(9, 'New.')), ...lines.slice(1)].join('\n')}\n`,
    'the order': `${lines.toReversed().join('\n')}\n`,
    'a blank': text.replace('{"n":2,', '{"n": 2,'),
    'no JSON any more': text.replace('{"n":2,', '"n":2,'),
  };
  for (const [what, now] of Object.entries(changes)) {
    writeFileSync(recordOf(store, id), now);
    const { problems, records } = await verify(store);
    assert.deepEqual([records[0]!.record, problems.length], ['changed', 1], what);
  }
  // Read as text, a broken byte and the sign that stands for one are the same.
  const odd = await save(store, draft('Second', [task('b')]), { record: [row(4, 'A sign \ufffd here.')] });
  const bytes = readFileSync(recordOf(store, odd.id));
  const place = bytes.indexOf(Buffer.from('\ufffd'));
  writeFileSync(recordOf(store, odd.id), Buffer.concat([bytes.subarray(0, place), Buffer.from([0xff]), bytes.subarray(place + 3)]));
  assert.equal(await stateOf(store, odd.id), 'changed');
});

test('rows that came behind it later are no change', async () => {
  const { store, id } = await sealed();
  appendFileSync(recordOf(store, id), `${JSON.stringify(row(4, 'We go on.'))}\n${JSON.stringify(row(5, 'And on.'))}\n`);
  assert.deepEqual([(await verify(store)).ok, await stateOf(store, id)], [true, 'whole']);
  // Of these nobody can say anything but whether they keep the form.
  appendFileSync(recordOf(store, id), 'Mango\n');
  assert.deepEqual((await verify(store)).problems, [{ checkpoint: id, problem: 'The record cannot be used: line 6 is not valid JSON.' }]);
});

test('a record that is not here is no fault and never called changed', async () => {
  const { store, id } = await sealed();
  const clone = join(folder(), 'other');
  cpSync(store.dir, clone, { recursive: true });
  // Node gives the copy the rights of the system, and `verify` would say that it is open.
  chmodSync(clone, 0o700);
  for (const part of ['records', 'salts']) rmSync(join(clone, part), { recursive: true });
  const there = openStore(clone);
  assert.deepEqual([(await verify(there)).ok, await stateOf(there, id)], [true, 'not on this computer']);
  const { code, out } = await cli(['verify', '--store', clone]);
  assert.deepEqual([code, out], [0, '1 record is not on this computer.\nThe store is whole: 1 checkpoint.\n']);
  assert.deepEqual(JSON.parse((await cli(['verify', '--json', '--store', clone])).out).records, [{ checkpoint: id, record: 'not on this computer' }]);
  assert.match((await cli(['show', '--store', clone])).out, /^record {5}3 rows, not on this computer$/m);
  // Whoever deletes only the record leaves a salt behind, and that does no harm.
  rmSync(recordOf(store, id));
  assert.deepEqual([(await verify(store)).ok, await stateOf(store, id)], [true, 'not on this computer']);
});

test('a record whose salt is gone cannot be told, and that is a fault', async () => {
  const { store, id } = await sealed();
  const problem = `Its record "records/${id}.jsonl" is here, and its salt "salts/${id}" is not, or cannot be used. So nobody can tell whether a row was changed.`;
  for (const spoil of [() => writeFileSync(saltOf(store, id), 'Mango'), () => rmSync(saltOf(store, id))]) {
    spoil();
    assert.deepEqual((await verify(store)).problems, [{ checkpoint: id, problem }]);
    assert.equal(await stateOf(store, id), 'cannot be told');
  }
});

test('what is no ordinary file is a fault, and nobody waits for it', { skip: process.platform === 'win32' }, async () => {
  for (const [part, words] of [['salts', 'cannot be used'], ['records', 'is no ordinary file']] as const) {
    const { store, id } = await sealed();
    const file = part === 'salts' ? saltOf(store, id) : recordOf(store, id);
    rmSync(file);
    assert.equal((await run('mkfifo', [file])).code, 0);
    // With an end, so that a red test does not go on for ever.
    const { status, stdout: out } = spawnSync(process.execPath, [cliFile, 'verify', '--store', store.dir], { encoding: 'utf8', timeout: 20_000 });
    assert.equal(status, 1, part);
    assert.ok(out.includes(words) && /record cannot be told/.test(out), out);
    // The search goes on with the others.
    assert.equal((await cli(['find', 'kettle', '--store', store.dir])).code, 0);
    if (part === 'records') assert.equal((await cli(['show', '--store', store.dir])).code, 1);
  }
});

test('a seal that does not keep the form is no seal, and the envelope is named for it', async () => {
  const store = await newStore();
  const [first] = makeChain(1);
  const odd = changed(first!, { 'checkpoint.json': inEnvelope((e) => Object.assign(e, { format: 'checkpoint/0.2', record: { rows: 1, seal: 'short' } })) });
  await putSent(store, [odd]);
  mkdirSync(join(store.dir, 'records'));
  writeFileSync(recordOf(store, odd.id), `${JSON.stringify(rows[0])}\n`);
  const { problems, records } = await verify(store);
  assert.deepEqual([problems.length, records], [1, [{ checkpoint: odd.id, record: 'without a seal' }]]);
  assert.match(problems[0]!.problem, /envelope\.record\.seal/);
});

test('salt and record are on the disk before the branch moves, the salt first', async (t) => {
  const store = await newStore();
  const [force, copy] = [fs.fsyncSync, fs.copyFileSync];
  t.after(() => {
    Object.assign(fs, { fsyncSync: force, copyFileSync: copy });
    syncBuiltinESMExports();
  });
  const forced: number[] = [];
  const salts = (): string[] => readdirSync(join(store.dir, 'salts'));
  fs.fsyncSync = (handle) => {
    assert.equal(existsSync(join(store.dir, 'refs/heads/main')), false);
    forced.push(fs.fstatSync(handle).ino);
    force(handle);
  };
  fs.copyFileSync = (...args) => {
    // A record without its salt would be a fault. A salt without a record is none.
    assert.equal(salts().length, 1);
    copy(...args);
  };
  syncBuiltinESMExports();
  const { id } = await save(store, draft('First', [task('a')]), { record: rows });
  // A disk that cannot do this for a folder stops no save.
  fs.copyFileSync = copy;
  fs.fsyncSync = (handle) => {
    if (fs.fstatSync(handle).isDirectory()) throw Object.assign(new Error('x'), { code: 'EINVAL' });
  };
  syncBuiltinESMExports();
  await save(store, draft('Second', [task('b')]), { record: rows });
  const files = [saltOf(store, id), join(store.dir, 'salts'), recordOf(store, id), join(store.dir, 'records'), store.dir];
  assert.deepEqual(forced, files.map((file) => statSync(file).ino));
});

test('a record that cannot be placed takes its salt along, and the folder of the salts is shut again', async () => {
  const store = await newStore();
  mkdirSync(join(store.dir, 'salts'));
  chmodSync(join(store.dir, 'salts'), 0o755);
  const staged = stageRecord(store, rows);
  if (process.platform !== 'win32') assert.equal(statSync(join(store.dir, 'salts')).mode & 0o777, 0o700);
  for (const part of readdirSync(join(store.dir, 'records'))) rmSync(join(store.dir, 'records', part));
  assert.equal((await refusal(() => staged.before('a'.repeat(40)))).code, 'STORE');
  assert.deepEqual([readdirSync(join(store.dir, 'salts')), readdirSync(join(store.dir, 'records'))], [[], []]);
});

test('a checkpoint without a seal stays as it was, and that is no fault', async () => {
  const [store, other] = [await newStore(), await newStore()];
  const made = draft('First', [task('a')], { happened: { from: at(0), to: at(1) }, recorded: at(2) });
  const { id } = await save(store, made, { record: rows, seal: false });
  // The same bytes as without a record, so the same id on every computer.
  assert.equal((await save(other, made)).id, id);
  assert.equal((await show(store)).envelope.format, 'checkpoint/0.1');
  assert.ok(!existsSync(join(store.dir, 'salts')));
  await takeBack(store, 'task:a', { reason: 'It was wrong.' });
  const { ok, records } = await verify(store);
  assert.deepEqual([ok, records.map(({ record }) => record)], [true, ['without a seal', 'without a seal']]);
  assert.match((await cli(['verify', '--store', store.dir])).out, /^2 checkpoints without a seal\.\nThe store is whole: 2 checkpoints\.$/m);
  const file = join(folder(), 'day.jsonl');
  writeFileSync(file, rows.map((one) => `${JSON.stringify(one)}\n`).join(''));
  const input = JSON.stringify(draft('Second', [task('b')]));
  assert.equal((await cli(['save', '--record', file, '--no-seal', '--store', store.dir], { input })).code, 0);
  assert.equal((await show(store)).envelope.record, undefined);
  assert.equal((await cli(['save', '--no-seal', '--store', store.dir], { input })).code, 2);
  assert.equal((await cli(['save', '--record', file, '--store', store.dir], { input })).code, 0);
  assert.equal((await show(store)).envelope.record!.rows, 3);
});

test('the filter comes before the seal, and what it left out is told by nothing', async () => {
  const store = await newStore();
  writeFileSync(join(store.dir, 'rules.json'), JSON.stringify({ rules: [{ name: 'client', words: ['Blue Heron'] }] }));
  const { id } = await save(store, draft('First', [task('a')]), { record: [...rows, row(4, 'It is for the Blue Heron.')] });
  assert.equal((await show(store)).envelope.record!.rows, 3);
  assert.equal(await stateOf(store, id), 'whole');
  const all = await save(store, draft('Second', [task('b')]), { record: [row(5, 'For the Blue Heron.')] });
  assert.deepEqual([(await show(store)).envelope.record!.rows, await stateOf(store, all.id)], [0, 'whole']);
});

test('without a place for the salt nothing is saved, and a refused draft leaves none behind', async () => {
  const store = await newStore();
  await refusal(save(store, draft('First', [{ id: 'task:a' }]), { record: rows }));
  assert.deepEqual([readdirSync(join(store.dir, 'salts')), readdirSync(join(store.dir, 'records'))], [[], []]);
  rmSync(join(store.dir, 'salts'), { recursive: true });
  writeFileSync(join(store.dir, 'salts'), 'in the way');
  assert.equal((await refusal(save(store, draft('First', [task('a')]), { record: rows }))).code, 'STORE');
  assert.deepEqual(readdirSync(join(store.dir, 'records')), []);
  // A store can come from another computer, and must not lead our writing to another place.
  const linked = await newStore();
  symlinkSync(folder(), join(linked.dir, 'salts'));
  assert.equal((await refusal(() => openStore(linked.dir))).code, 'STORE');
});

test('a branch that cannot be moved leaves no salt behind, and writers at once have each their own', async () => {
  const store = await newStore();
  mkdirSync(join(store.dir, 'refs/heads/main'));
  writeFileSync(join(store.dir, 'refs/heads/main/x'), 'in the way');
  await refusal(save(store, draft('First', [task('a')]), { record: rows }));
  assert.deepEqual(readdirSync(join(store.dir, 'salts')), []);
  const busy = await newStore();
  const saved = await Promise.all(Array.from({ length: 6 }, (_, n) => save(busy, draft(`Work ${n}`, [task(`work-${n}`)]), { changes: true, record: [row(n, `Row ${n}.`)] })));
  assert.deepEqual(readdirSync(join(busy.dir, 'salts')).toSorted(), saved.map(({ id }) => id).toSorted());
  assert.ok((await verify(busy)).records.every(({ record }) => record === 'whole'));
});
