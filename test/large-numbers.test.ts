import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { bitrate, brief, find, log, push, readRecord, save, show, unread, verify } from '../src/index.ts';
import { at, draft, newStore, refusal } from './help.ts';
import { smallServer } from './small-server.ts';
import { key, makeChain, putSent, quick, remake, storeAt } from './two-computers.ts';

// A number behind 9007199254740991 is not exact, so it can stand for another one. Until 0.1.5 `save` took it.

const MOST = Number.MAX_SAFE_INTEGER;
const row = (n: number): string => `${JSON.stringify({ n, time: at(0), kind: 'said', text: 'The kettle is red.' })}\n`;

test('save takes no number that is not exact', async () => {
  const store = await newStore();
  for (const large of [MOST + 1, 1e21]) {
    const { code, message } = await refusal(save(store, draft('First', [], { use: { turns: large } })));
    assert.deepEqual([code, /at most 9007199254740991/.test(message)], ['FORM', true]);
    assert.match((await refusal(() => readRecord(row(large)))).message, /at most 9007199254740991/);
  }
  assert.equal(readRecord(row(MOST))[0]!.n, MOST);
  await save(store, draft('First', [], { use: { turns: MOST } }), { record: row(MOST) });
  assert.equal((await verify(store)).ok, true);
});

test('a store that holds such a number stays readable, verify names it, and it does not leave', async () => {
  const [first] = makeChain(1);
  for (const large of [`${MOST + 1}`, '1e+21']) {
    const store = await storeAt(await smallServer(key));
    const odd = remake(first!, { 'checkpoint.json': first!.files['checkpoint.json'].replace('"use": {}', `"use": {\n    "turns": ${large}\n  }`) });
    await putSent(store, [odd]);
    mkdirSync(join(store.dir, 'records'), { recursive: true });
    writeFileSync(join(store.dir, 'records', `${odd.id}.jsonl`), row(Number(large)));
    assert.equal((await show(store)).envelope.use.turns, Number(large));
    assert.equal((await log(store)).length, 1);
    assert.match((await brief(store)).text, /Do 0\./);
    assert.equal((await unread(store)).checkpoints.length, 1);
    assert.equal((await find(store, 'kettle')).rows.length, 1);
    const { record, broken_records: broken } = await bitrate(store);
    assert.deepEqual([record?.words, broken], [4, 0]);
    assert.deepEqual((await verify(store)).problems.map(({ checkpoint, problem }) => [checkpoint, /at most 9007199254740991/.test(problem)]), [[odd.id, true], [odd.id, true]]);
    // The second one is the row of its record.
    assert.match((await verify(store)).problems[1]!.problem, /^The record cannot be used: line 1\.n must be at most /);
    assert.match((await refusal(push(store, quick))).message, /verify/);
    await save(store, draft('Next'), { changes: true });
    assert.equal((await show(store)).envelope.title, 'Next');
  }
});
