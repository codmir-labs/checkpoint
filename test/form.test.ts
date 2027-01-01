import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { checkContent, checkDraft } from '../src/form/check.ts';
import { readMessage, writeMessage } from '../src/form/message.ts';
import { readCheckpoint } from '../src/form/read.ts';
import type { Content } from '../src/form/types.ts';
import { writeFiles } from '../src/form/write.ts';
import { save, show } from '../src/index.ts';
import { at, draft, newStore, refusal, task } from './help.ts';

function good(): Content {
  return {
    envelope: {
      format: 'checkpoint/0.1',
      title: 'Invite mails are planned',
      lines: ['The invite mails are planned.'],
      branch: 'main',
      parents: ['a'.repeat(40)],
      agent: { name: 'builder', model: null },
      session: 'session-1',
      happened: { from: at(0), to: at(10) },
      recorded: at(11),
      time: { worked_ms: 1, waited_ms: 0 },
      use: { turns: 1, input_tokens: 2, output_tokens: 3, cached_tokens: 4 },
      source: { kind: 'claude-code', session: null, from: 'turn-1', to: 'turn-9' },
      left_out: { keys: 0, rules: 0 },
    },
    state: 'It goes on.\n',
    items: [
      {
        id: 'decision:2026-01-05T10:05',
        kind: 'decision',
        text: 'Mails are plain text.',
        status: 'holds',
        who: 'Ingrid',
        changed_by: 'builder',
        quote: 'No pictures please.',
        valid_from: '2026-01-05',
        valid_to: null,
        supersedes: [],
        contradicts: [],
        source: ['turn-3'],
        sure: 'said',
        reason: null,
      },
    ],
  };
}

/** Puts a value at a place like "envelope.agent.name". `undefined` takes the field away. */
function put(content: Content, place: string, value: unknown): Content {
  const keys = place.split('.');
  const last = keys.pop()!;
  const part = keys.reduce<any>((inner, key) => inner[key], content);
  if (value === undefined) delete part[last];
  else part[last] = value;
  return content;
}

test('a good checkpoint passes and survives writing and reading', () => {
  checkContent(good());
  const files = writeFiles(good());
  const read = readCheckpoint('x', { envelope: files['checkpoint.json'], state: files['state.md'], items: files['items.jsonl'] });
  assert.deepEqual(read, { id: 'x', ...good() });
});

/** The same with what only the form 0.2 has. */
function newer(): Content {
  const content = good();
  const [item] = content.items;
  content.envelope = { ...content.envelope, format: 'checkpoint/0.2', record: { rows: 14, seal: 'ab'.repeat(32) } };
  content.items = [item!, { ...item!, id: 'question:price', kind: 'question', status: 'open', due: '2026-01-07-08:00' }, { ...item!, id: 'task:invite-mail', kind: 'task', status: 'open', due: '2026-01-07T16:00:00Z' }];
  return content;
}

test('a checkpoint with a date or a seal has the form 0.2, and its message stays as it was', () => {
  checkContent(newer());
  const files = writeFiles(newer());
  const read = readCheckpoint('x', { envelope: files['checkpoint.json'], state: files['state.md'], items: files['items.jsonl'] });
  assert.deepEqual(read, { id: 'x', ...newer() });
  assert.match(files['items.jsonl'], /"valid_to":null,"due":"2026-01-07T16:00:00Z","supersedes"/);
  assert.match(files['checkpoint.json'], /"left_out": \{[^}]*\},\n  "record": \{\n    "rows": 14,\n    "seal"/);
  // An older program can still list it.
  assert.match(writeMessage(newer().envelope, { new: 0, changed: 0, closed: 0, taken_back: 0 }), /^Format: checkpoint\/0\.1$/m);
});

test('the number of the form is the lowest that fits, and no other one is right', async () => {
  for (const content of [put(newer(), 'envelope.format', 'checkpoint/0.1'), put(good(), 'envelope.format', 'checkpoint/0.2')]) {
    assert.match((await refusal(() => checkContent(content))).message, /^The envelope names the form checkpoint\/0\.\d, /);
  }
  // Each of the two alone is enough.
  checkContent(put(newer(), 'envelope.record', undefined));
  checkContent({ ...newer(), items: good().items });
});

test('only a task and a question have a date, and it is a real day or a real minute', async () => {
  const wrong: [string, unknown[]][] = [
    ['items.2.due', [null, '', 'Friday', '2026-02-30Z', '2026-01-07', '2026-01-07+00:00', '2026-01-07-00:00', '2026-01-07+14:01', '2026-01-07-15:00', '2026-01-07+0800', '2026-01-07+08:60', '2026-01-07z', '2026-01-07T16:00:30Z', '2026-01-07T16:00:00.000Z', '2026-01-07T24:00:00Z', '2026-01-07T17:00:00+01:00', 5]],
    ['items.0.due', ['2026-01-07Z']],
    ['envelope.record', [null, {}, 14]],
    ['envelope.record.rows', [-1, 1.5, null, undefined]],
    ['envelope.record.seal', ['', 'AB'.repeat(32), 'ab'.repeat(31), undefined]],
    ['envelope.record.mood', ['fine']],
  ];
  for (const [place, values] of wrong) {
    for (const value of values) assert.equal((await refusal(() => checkContent(put(newer(), place, value)))).code, 'FORM', `${place} = ${JSON.stringify(value)}`);
  }
  assert.match((await refusal(() => checkContent(put(newer(), 'items.0.due', '2026-01-07Z')))).message, /items\[0\]\.due cannot stand there: an item of this kind has none/);
  for (const right of ['2026-01-07Z', '2026-01-07+00:01', '2026-01-07-00:30', '2026-01-07+05:45', '2026-01-07-14:00', '2026-01-07+14:00', '2024-02-29Z']) checkContent(put(newer(), 'items.2.due', right));
  for (const status of ['done', 'dropped', 'superseded', 'taken_back']) checkContent({ ...newer(), items: [{ ...newer().items[2]!, status: status as 'done', reason: 'It is over.' }] });
});

test('the schema of 0.2 is that of 0.1 and what is new, and that of 0.1 stays as it was', () => {
  const file = (name: string): Buffer => readFileSync(new URL(`../../schema/${name}.schema.json`, import.meta.url));
  assert.equal(createHash('sha256').update(file('checkpoint-0.1')).digest('hex'), 'ab29020c50fa68cb07aad2933946f571fabb7aae352c566238355996a9c4b259');
  const [old, now] = ['checkpoint-0.1', 'checkpoint-0.2'].map((name) => JSON.parse(file(name).toString('utf8')).$defs);
  assert.equal(now.item.allOf.pop().then.properties.due, false);
  for (const [part, key] of [['item', 'due'], ['envelope', 'record']] as const) {
    assert.ok(!now[part].required.includes(key));
    delete now[part].properties[key];
  }
  for (const name of ['due', 'record']) delete now[name];
  assert.deepEqual(now.format.enum, ['checkpoint/0.1', 'checkpoint/0.2']);
  assert.deepEqual({ ...now, format: old.format }, old);
});

test('every field is checked, and a missing or unknown one is an error', async () => {
  const wrong: [string, unknown[]][] = [
    ['envelope.title', ['', ' a', 'a\nb', 'x'.repeat(101), 5, null, 'a\u202eb', 'a\ud800']],
    ['envelope.lines', [null, 'One.', ['One.', ''], ['a\nb'], ['x'.repeat(151)], ['1', '2', '3', '4', '5', '6']]],
    ['envelope.branch', ['-a', 'a..b', 'a.lock', 'HEAD', 'a b', 'a//b', '/a', 'a/', 'b'.repeat(40), '']],
    ['envelope.parents', ['x', ['abc'], ['a'.repeat(40), 'a'.repeat(40)]]],
    ['envelope.agent', [null, 'builder']],
    ['envelope.agent.name', ['', null]],
    ['envelope.agent.model', [3, '']],
    ['envelope.session', [3]],
    ['envelope.happened', [null]],
    ['envelope.happened.from', ['2026-01-05', '2026-02-30T09:00:00Z', '2026-01-05T09:00:00+01:00', at(30), '2026-01-05T25:00:00Z']],
    ['envelope.happened.to', [3]],
    ['envelope.recorded', ['yesterday', null]],
    ['envelope.time', [null]],
    ['envelope.time.worked_ms', [-1, 1.5, '1']],
    ['envelope.time.waited_ms', [-1]],
    ['envelope.use', [null]],
    ['envelope.use.turns', [-1]],
    ['envelope.use.input_tokens', ['1']],
    ['envelope.use.output_tokens', [null]],
    ['envelope.use.cached_tokens', [0.5]],
    ['envelope.source', ['chat']],
    ['envelope.source.kind', [null]],
    ['envelope.source.session', [1]],
    ['envelope.source.from', [1]],
    ['envelope.source.to', [1]],
    ['envelope.left_out', [null]],
    ['envelope.left_out.keys', [-1]],
    ['envelope.left_out.rules', ['none']],
    ['items.0.id', ['invite', 'thing:x', 'decision:', 'decision:a b', 'task:x', `decision:${'x'.repeat(120)}`]],
    ['items.0.kind', ['idea', 'task']],
    ['items.0.text', ['', 'a\nb', 'x'.repeat(501), 'a\u001b[31m']],
    ['items.0.status', ['closed', 'open', 'done', 'dropped', 'superseded', 'taken_back']],
    ['items.0.who', ['', null]],
    ['items.0.changed_by', ['', 5, 'Ingrid']],
    ['items.0.quote', ['', 5]],
    ['items.0.valid_from', [null, 'monday', '2026-02-30']],
    ['items.0.valid_to', ['later', 5]],
    ['items.0.supersedes', [null, ['x'], ['decision:2026-01-05T10:05']]],
    ['items.0.contradicts', [null, ['x']]],
    ['items.0.source', [null, [5]]],
    ['items.0.sure', ['maybe']],
    ['items.0.reason', ['', 5]],
  ];
  for (const [place, values] of wrong) {
    for (const value of values) {
      assert.equal((await refusal(() => checkContent(put(good(), place, value)))).code, 'FORM', `${place} = ${JSON.stringify(value)}`);
    }
    if (/\.(time|use)\./.test(place)) checkContent(put(good(), place, undefined));
    else assert.match((await refusal(() => checkContent(put(good(), place, undefined)))).message, / has no "/, `${place} is missing`);
  }
  for (const place of ['envelope', 'envelope.agent', 'envelope.happened', 'envelope.time', 'envelope.use', 'envelope.source', 'envelope.left_out', 'items.0']) {
    assert.match((await refusal(() => checkContent(put(good(), `${place}.mood`, 'fine')))).message, /unknown field "mood"/, place);
  }
});

test('the state has at most 600 words', async () => {
  checkContent({ ...good(), state: 'word '.repeat(600) });
  assert.match((await refusal(() => checkContent({ ...good(), state: 'word '.repeat(601) }))).message, /601 words/);
});

test('items stand in order and only once', async () => {
  const [item] = good().items;
  const second = { ...item!, id: 'decision:a' };
  checkContent({ ...good(), items: [item!, second] });
  assert.match((await refusal(() => checkContent({ ...good(), items: [second, item!] }))).message, /order/);
  assert.match((await refusal(() => checkContent({ ...good(), items: [item!, item!] }))).message, /same id/);
});

test('a newer form is refused in one sentence, before anything else is looked at', async () => {
  for (const format of ['checkpoint/0.3', 'checkpoint/1.0']) {
    const envelope = JSON.stringify({ format, strange: true });
    const { code, message } = await refusal(() => readCheckpoint('x', { envelope, state: '', items: '' }));
    assert.equal(code, 'NEWER_FORMAT');
    assert.match(message, /^This checkpoint has the form checkpoint\/\d\.\d, and this program reads up to checkpoint\/0\.2: a newer Checkpoint is needed\.$/);
  }
  assert.equal((await refusal(() => checkDraft({ envelope: { format: 'checkpoint/0.3' }, x: 1 }))).code, 'NEWER_FORMAT');
  assert.equal((await refusal(() => readMessage('T\n\nFormat: checkpoint/2.0\nStrange: yes\n'))).code, 'NEWER_FORMAT');
});

test('a commit message with control characters is not printed', async () => {
  const message = writeMessage(good().envelope, { new: 0, changed: 0, closed: 0, taken_back: 0 }).replace('Invite', '\u001b[31mInvite');
  assert.equal((await refusal(() => readMessage(message))).code, 'FORM');
});

test('the commit message can be read back', () => {
  const { envelope } = good();
  const counts = { new: 1, changed: 2, closed: 3, taken_back: 4 };
  const { title, branch, happened, recorded } = envelope;
  assert.deepEqual(readMessage(writeMessage(envelope, counts)), { title, branch, happened, recorded, counts });
});

test('a title that begins with a word of the message is a title', async () => {
  const counts = { new: 0, changed: 0, closed: 0, taken_back: 0 };
  for (const title of ['Format: json', 'Format: checkpoint/0.2', 'Branch: main', 'Items: 1 new, 0 changed, 0 closed, 0 taken back']) {
    assert.equal(readMessage(writeMessage({ ...good().envelope, title }, counts)).title, title);
  }
  assert.equal((await refusal(() => readMessage('Fix the fence\n\nFormat of the labels\n\nFormat: json\n'))).code, 'FORM');
});

test('a draft: only the title and the name are a must, times become UTC, texts one line', async () => {
  const store = await newStore();
  const happened = { from: '2026-01-05T10:00:00+01:00', to: '2026-01-05T10:30+01:00' };
  await save(store, { envelope: { title: ' Two\nlines ', agent: { name: 'builder' }, happened }, state: 'x', items: [task('a', 'One\n two.')] });
  const { envelope, items } = await show(store);
  assert.equal(envelope.title, 'Two lines');
  assert.deepEqual(envelope.happened, { from: at(0), to: at(30) });
  assert.deepEqual([items[0]!.text, items[0]!.kind, items[0]!.status, items[0]!.sure, items[0]!.valid_from], ['One two.', 'task', 'open', 'inferred', at(30)]);
});

test('a draft that does not keep the form is refused and nothing is written', async () => {
  const store = await newStore();
  const refused = async (change: object, said: RegExp): Promise<void> => {
    const { code, message } = await refusal(save(store, { ...draft('A'), ...change } as never));
    assert.equal(code, 'FORM');
    assert.match(message, said);
  };
  await refused({ envelope: { ...draft('A').envelope, parents: [] } }, /unknown field "parents"/);
  await refused({ envelope: { ...draft('A').envelope, left_out: {} } }, /unknown field/);
  await refused({ mood: 1 }, /unknown field "mood"/);
  await refused({ state: ' \n' }, /empty/);
  await refused({ items: [{ id: 'task:a' }] }, /needs a "text" and a "who"/);
  await refused({ items: [task('a'), task('a')] }, /same id twice/);
  // The kind is named as wrong only when it is, and nothing of the id is repeated.
  for (const id of ['note:x', 'Task:a', ':a', 'note: x']) {
    await refused({ items: [{ ...task('a'), id }] }, /^draft\.items\[0\]\.id must begin with one of goal, task, decision, question, fact, rule, lesson, then a colon and a name, like task:invite-mail\.$/);
  }
  for (const id of ['invite-mail', 'task:', 'task: a']) await refused({ items: [{ ...task('a'), id }] }, /^draft\.items\[0\]\.id does not have the right form \(a kind, a colon and a name, like task:invite-mail\)\.$/);
  await refused({ items: [task('a', 'x', { status: 'dropped' })] }, /reason/);
  for (const part of ['envelope', 'state', 'items']) {
    const { [part as 'state']: _, ...rest } = draft('A');
    assert.equal((await refusal(save(store, JSON.stringify(rest)))).message, `draft has no "${part}".`);
  }
  assert.equal((await refusal(show(store))).code, 'NOT_FOUND');
});
