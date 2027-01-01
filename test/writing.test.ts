import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { fault } from '../src/form/schema.ts';
import { readWritten, save, show, verify, type Draft, type DraftItem, type Row } from '../src/index.ts';
import { at, cli, folder, newStore, refusal, SLOWER } from './help.ts';

const root = fileURLToPath(new URL('../..', import.meta.url));
const read = (name: string): string => readFileSync(join(root, name), 'utf8');
const schema = (name: string): any => JSON.parse(read(`schema/${name}.schema.json`));
const page = read('docs/WRITING.md');

/** What a model gives back that keeps to the prompt. */
const answer = {
  title: 'Shipping has a price',
  state: '## Where it stands\n\nShipping has a price.\n\n## Next\n\nThe payment.\n\n## Waits for\n\nNothing.\n\n## Watch out\n\nPrices are in cents.',
  items: [
    { id: 'decision:shipping', kind: 'decision', text: 'Shipping costs 3.90.', status: 'holds', who: 'Osman', quote: 'Take 3.90.', rows: [14, 15], sure: 'said', reason: 'A packet costs us that much.', supersedes: [] },
    { id: 'task:payment', kind: 'task', text: 'Take payment by card.', status: 'open', who: 'builder', quote: null, rows: [15], sure: 'inferred', reason: null, supersedes: [] },
  ],
};

test('the schema of a draft needs no other file, and says the same as the other one where they share a part', () => {
  const [draft, checkpoint] = [schema('draft-0.1').$defs, schema('checkpoint-0.2').$defs];
  const links = [...JSON.stringify(draft).matchAll(/"\$ref":"([^"]+)"/g)].map((match) => match[1]!);
  for (const link of links) assert.ok(Object.hasOwn(draft, link.replace('#/$defs/', '')), link);
  const shared = Object.keys(draft).filter((name) => Object.hasOwn(checkpoint, name));
  assert.ok(shared.length > 15);
  for (const name of shared) assert.deepEqual(draft[name], checkpoint[name], name);
  assert.equal(schema('draft-0.1').$ref, '#/$defs/draft');
  assert.equal(JSON.parse(read('package.json')).exports['./draft-schema'], './schema/draft-0.1.schema.json');
});

test('the answer of a model has a schema of plain keywords, with every field that the prompt names', () => {
  const { written } = schema('draft-0.1').$defs;
  const words = new Set<string>();
  (function look(part: any): void {
    Object.keys(part).forEach((word) => words.add(word));
    if (part.type === 'object') assert.deepEqual([part.required, part.additionalProperties], [Object.keys(part.properties), false]);
    for (const inner of [...Object.values(part.properties ?? {}), ...(part.items ? [part.items] : [])]) look(inner);
  })(written);
  assert.deepEqual([...words].toSorted(), ['additionalProperties', 'description', 'enum', 'items', 'properties', 'required', 'type']);
  const prompt = /```text\n([\s\S]*?)\n```/.exec(page)![1]!;
  const named = [...prompt.split('AN ITEM:')[1]!.split('WHAT BELONGS IN')[0]!.matchAll(/^- (\w+):/gm)].map((match) => match[1]!);
  assert.deepEqual(named.toSorted(), Object.keys(written.properties.items.items.properties).toSorted());
  assert.equal(fault('written', answer, 'answer'), null);
  assert.match(fault('written', { ...answer, items: [{ ...answer.items[0], status: 'superseded' }] }, 'answer')!, /status must be one of/);
});

test('the answer becomes a draft that save takes, and rows become source', async () => {
  const time = at(0);
  const rows = (given: [number, string?][]): Row[] => given.map(([n, source]) => ({ n, time, kind: 'asked', text: 'Take 3.90.', ...(source && { source }) }));
  const toDraft = (value: unknown, record: Row[], more: object = {}): Draft => readWritten(value, { envelope: { agent: { name: 'builder' }, ...more }, record });
  const store = await newStore();
  await save(store, toDraft(answer, rows([[14, 'turn-14'], [15, 'turn-15']]), { happened: { from: at(0), to: at(9) } }), { changes: true });
  const { envelope, items } = await show(store);
  assert.deepEqual([envelope.title, envelope.happened], [answer.title, { from: at(0), to: at(9) }]);
  assert.deepEqual(items.map(({ id, status, source, reason }) => [id, status, source, reason]), [
    ['decision:shipping', 'holds', ['turn-14', 'turn-15'], 'A packet costs us that much.'],
    ['task:payment', 'open', ['turn-15'], null],
  ]);
  // The next stretch says something new about a known item and has no quote for it. The old one stays.
  const [first] = answer.items;
  const later = { ...answer, items: [{ ...first, text: 'Shipping costs 4.10, before it was 3.90.', quote: null, reason: null, rows: [15] }] };
  await save(store, toDraft(later, rows([[15, 'turn-20']])), { changes: true });
  const { text, quote, reason, source, changed_by } = (await show(store)).items[0]!;
  assert.deepEqual([text, quote, reason, source, changed_by], [later.items[0]!.text, 'Take 3.90.', first!.reason, ['turn-20'], 'builder']);
  // Two rows of one turn are one place, and rows without a source leave the old one.
  const places = async (record: Row[]): Promise<string[]> => {
    await save(store, toDraft({ ...answer, items: [{ ...first, rows: [1, 2] }] }, record), { changes: true });
    return (await show(store)).items[0]!.source;
  };
  assert.deepEqual(await places(rows([[1, 'turn-30'], [2, 'turn-30']])), ['turn-30']);
  assert.deepEqual(await places(rows([[1], [2]])), ['turn-30']);
  assert.equal((await verify(store)).ok, true);
});

test('save --written takes the answer as a model gives it', async () => {
  const written = JSON.stringify(answer, null, 2);
  const record = join(folder(), 'record.jsonl');
  writeFileSync(record, [14, 15].map((n) => `${JSON.stringify({ n, time: at(n), kind: 'asked', text: 'Osman: Take 3.90.', source: `turn-${n}` })}\n`).join(''));
  for (const text of [written, `\`\`\`json\n${written}\n\`\`\``, `I looked at {all} rows. Here it is:\n\n\`\`\`\n${written}\n\`\`\`\n\nThe task {payment} is still open.`]) {
    const store = await newStore();
    const { code, err } = await cli(['save', '--written', '-', '--record', record, '--agent', 'writer', '--store', store.dir], { input: text });
    assert.deepEqual([code, err], [0, ''], text);
    const { envelope, items, record_rows } = await show(store);
    assert.deepEqual([envelope.agent.name, envelope.happened, record_rows], ['writer', { from: at(14), to: at(15) }, 2]);
    assert.deepEqual(items.map(({ source }) => source), [['turn-14', 'turn-15'], ['turn-15']]);
  }
  // What it leaves out when there is nothing to say, and without a record. A known item that is not named stays.
  const store = await newStore();
  const file = join(folder(), 'answer.txt');
  writeFileSync(file, JSON.stringify({ title: 'First', state: 'It stands.', items: [{ id: 'fact:a', text: 'It is so.', status: 'holds', who: 'builder', sure: 'done' }] }));
  assert.equal((await cli(['save', '--written', file, '--store', store.dir])).code, 0);
  writeFileSync(file, written);
  assert.equal((await cli(['save', '--written', file, '--store', store.dir])).out.split('\n').length, 2);
  assert.deepEqual((await show(store)).items.map(({ id }) => id), ['decision:shipping', 'fact:a', 'task:payment']);
  assert.equal((await cli(['save', file, '--written', file, '--store', store.dir])).code, 2);
  assert.equal((await cli(['save', file, '--agent', 'writer', '--store', store.dir])).code, 2);
});

test('an answer that cannot be read is refused with the place, and nothing of it is repeated', async () => {
  const written = JSON.stringify(answer, null, 2);
  const line = (part: string): number => written.slice(0, written.indexOf(part)).split('\n').length;
  const cases: [string, RegExp][] = [
    ['Sorry, there was nothing.', /there is no JSON object in the text\.$/],
    [written.slice(0, 700), /it breaks off in line \d+, letter \d+\.$/],
    [`So {this}:\n${written.replace('"who": "Osman",', '"who": "Osman"')}\nand {that}.`, new RegExp(`it is not valid JSON at line ${line('"quote"') + 1}, letter 7\\.$`)],
    [written.replace('Take 3.90.', 'Take\n3.90.'), new RegExp(`it is not valid JSON at line ${line('"quote"')}, letter \\d+\\.$`)],
    [`${written}\n${written}`, /there are two of them in the text\.$/],
    [written.replace('"holds"', '"valid"'), /answer\.items\[0\]\.status must be one of open, holds, done, dropped, taken_back\.$/],
    [written.replace('"text": "Take payment by card.",', ''), /answer\.items\[1\] has no "text"\.$/],
    [written.replace('"title"', '"name"'), /answer has an unknown field "name"\.$/],
  ];
  const store = await newStore();
  for (const [text, message] of cases) {
    const { code, out, err } = await cli(['save', '--written', '-', '--store', store.dir], { input: text });
    assert.deepEqual([code, out], [1, ''], err);
    assert.match(err.trimEnd(), message);
    assert.doesNotMatch(err, /Osman|3\.90|valid"/);
  }
  const { message } = await refusal(() => readWritten(answer, { envelope: { agent: { name: 'builder' } }, record: [{ n: 14, time: at(0), kind: 'asked', text: 'Yes.' }] }));
  assert.equal(message, 'The answer cannot be used: answer.items[0].rows names the row 15, and the record has no such row.');
});

test('a quote that never closes is refused at once', async () => {
  // With two ways to divide the letters each one more would double the time: 30 of them took seconds, 60 a lifetime.
  for (const letters of [30, 300_000]) {
    const begin = performance.now();
    const { message } = await refusal(() => readWritten(`{"title":"${'a'.repeat(letters)}`, { envelope: { agent: { name: 'builder' } } }));
    assert.match(message, /it breaks off in line 1, letter \d+\.$/);
    assert.ok(performance.now() - begin < 1000 * SLOWER, `${letters} letters took ${Math.round(performance.now() - begin)} ms`);
  }
});

test('the table for a draft by hand says what is so', async () => {
  const store = await newStore();
  await save(store, { envelope: { title: 'First', agent: { name: 'a' } }, state: 'So.', items: [{ id: 'task:invite-mail', text: 'Send them.', who: 'The team in the north' }] });
  const end = JSON.parse(/`(\{"id": "task:invite-mail"[^`]+)`/.exec(page)![1]!) as DraftItem;
  await save(store, { envelope: { title: 'Second', agent: { name: 'a' } }, state: 'Done.', items: [end] }, { changes: true });
  assert.equal((await show(store)).items[0]!.status, 'done');
  assert.match((await refusal(save(store, { envelope: { title: 'Third', agent: { name: 'a' } }, items: [] } as unknown as Draft, { changes: true }))).message, /has no "state"/);
});

test('the rows on the page are rows of the made-up record', () => {
  const shown = page.split('\n').filter((line) => line.startsWith('{"n":'));
  assert.equal(shown.length, 3);
  const record = read('examples/own-computer/record.jsonl').split('\n');
  for (const line of shown) assert.ok(record.includes(line), line);
});
