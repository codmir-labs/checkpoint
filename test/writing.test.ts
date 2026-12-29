import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { fault } from '../src/form/schema.ts';
import { save, show, verify, type Draft } from '../src/index.ts';
import { at, newStore } from './help.ts';

const root = fileURLToPath(new URL('../..', import.meta.url));
const read = (name: string): string => readFileSync(join(root, name), 'utf8');
const schema = (name: string): any => JSON.parse(read(`schema/${name}-0.1.schema.json`));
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
  const [draft, checkpoint] = [schema('draft').$defs, schema('checkpoint').$defs];
  const links = [...JSON.stringify(draft).matchAll(/"\$ref":"([^"]+)"/g)].map((match) => match[1]!);
  for (const link of links) assert.ok(Object.hasOwn(draft, link.replace('#/$defs/', '')), link);
  const shared = Object.keys(draft).filter((name) => Object.hasOwn(checkpoint, name));
  assert.ok(shared.length > 15);
  for (const name of shared) assert.deepEqual(draft[name], checkpoint[name], name);
  assert.equal(schema('draft').$ref, '#/$defs/draft');
  assert.equal(JSON.parse(read('package.json')).exports['./draft-schema'], './schema/draft-0.1.schema.json');
});

test('the answer of a model has a schema of plain keywords, with every field that the prompt names', () => {
  const { written } = schema('draft').$defs;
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

test('the code on the page turns an answer into a draft that save takes, and rows into source', async () => {
  const code = /```js\n(\/\/ Null and[\s\S]*?)```/.exec(page)![1]!;
  const { toDraft } = (await import(`data:text/javascript,${encodeURIComponent(code)}`)) as { toDraft: (...given: unknown[]) => Draft };
  assert.equal(code, read('examples/own-computer/to-draft.mjs'), 'the example uses the code of the page');
  const rows = [{ n: 14, source: 'turn-14' }, { n: 15, source: 'turn-15' }];
  const draft = toDraft(answer, rows, { agent: { name: 'builder' }, happened: { from: at(0), to: at(9) } });
  const store = await newStore();
  await save(store, draft, { changes: true });
  const { envelope, items } = await show(store);
  assert.equal(envelope.title, answer.title);
  assert.deepEqual(items.map(({ id, status, source, reason }) => [id, status, source, reason]), [
    ['decision:shipping', 'holds', ['turn-14', 'turn-15'], 'A packet costs us that much.'],
    ['task:payment', 'open', ['turn-15'], null],
  ]);
  // The next stretch says something new about a known item and has no quote for it. The old one stays.
  const [first] = answer.items;
  const later = { ...answer, items: [{ ...first, text: 'Shipping costs 4.10, before it was 3.90.', quote: null, reason: null, rows: [15] }] };
  await save(store, toDraft(later, [{ n: 15, source: 'turn-20' }], { agent: { name: 'builder' } }), { changes: true });
  const { text, quote, reason, source, changed_by } = (await show(store)).items[0]!;
  assert.deepEqual([text, quote, reason, source, changed_by], [later.items[0]!.text, 'Take 3.90.', first!.reason, ['turn-20'], 'builder']);
  // Two rows of one turn are one place, and rows without a source leave the old one.
  const places = async (record: object[]): Promise<string[]> => {
    await save(store, toDraft({ ...answer, items: [{ ...first, rows: [1, 2] }] }, record, { agent: { name: 'builder' } }), { changes: true });
    return (await show(store)).items[0]!.source;
  };
  assert.deepEqual(await places([{ n: 1, source: 'turn-30' }, { n: 2, source: 'turn-30' }]), ['turn-30']);
  assert.deepEqual(await places([{ n: 1 }, { n: 2 }]), ['turn-30']);
  assert.equal((await verify(store)).ok, true);
});

test('the rows on the page are rows of the made-up record', () => {
  const shown = page.split('\n').filter((line) => line.startsWith('{"n":'));
  assert.equal(shown.length, 3);
  const record = read('examples/own-computer/record.jsonl').split('\n');
  for (const line of shown) assert.ok(record.includes(line), line);
});
