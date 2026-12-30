import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { rank } from '../src/find/bm25.ts';
import { measure, stem } from '../src/find/porter.ts';
import { wordReader } from '../src/find/words.ts';
import { brief, find, graph, merge, save, startBranch, takeBack, type Row } from '../src/index.ts';
import { at, cli, draft, newStore, refusal, task, SLOWER } from './help.ts';

// The examples of Porter's paper for the measure m, and for each step, with what all five steps together make of them.
const MEASURES = ['tr ee tree y by', 'trouble oats trees ivy', 'troubles private oaten orrery'];
const STEMS = `connect connect, connected connect, connecting connect, connection connect, connections connect,
  relate relat, conflate conflat, pirate pirat, prelate prelat, derivate deriv, demonstrate demonstr, necessitate necessit, renovate renov,
  caresses caress, ponies poni, ties ti, caress caress, cats cat, feed feed, agreed agre, plastered plaster, bled bled, motoring motor, sing sing,
  conflated conflat, troubled troubl, sized size, hopping hop, tanned tan, falling fall, hissing hiss, fizzed fizz, failing fail, filing file, happy happi, sky sky,
  relational relat, conditional condit, rational ration, valency valenc, hesitancy hesit, digitizer digit, conformably conform, radically radic, differently differ, vilely vile,
  analogously analog, vietnamization vietnam, predication predic, operator oper, feudalism feudal, decisiveness decis, hopefulness hope, callousness callous, formality formal,
  sensitivity sensit, sensibility sensibl, triplicate triplic, formative form, formalize formal, electricity electr, electrical electr, hopeful hope, goodness good,
  revival reviv, allowance allow, inference infer, airliner airlin, gyroscopic gyroscop, adjustable adjust, defensible defens, irritant irrit, replacement replac, adjustment adjust,
  dependent depend, adoption adopt, communism commun, activate activ, angularity angular, homologous homolog, effective effect, bowdlerize bowdler, probate probat, rate rate, cease ceas,
  controlling control, rolling roll, yes ye, by by, dying dy, generalizations gener, oscillators oscil`;

test("the endings of English words are cut as in Porter's examples", () => {
  for (const pair of STEMS.split(',')) {
    const [word, wanted] = pair.trim().split(' ');
    assert.equal(stem(word!), wanted, word);
  }
  MEASURES.forEach((words, m) => words.split(' ').forEach((word) => assert.equal(measure(word), m, word)));
});

test('numbers and names stay whole, words are cut, and empty words are gone', () => {
  const read = wordReader();
  assert.deepEqual(read('What did B-12 cost? It costs 3.90, and we\'ve sent it at 09:52.'), ['b-12', 'cost', 'cost', '3.90', 'sent', '09:52']);
  assert.deepEqual(read('The invite-mails in teas.json aren’t Ingrid’s: tries 1, 2.'), ['invit', 'mail', 'tea', 'json', 'ingrid', 'tri', '1', '2']);
  assert.deepEqual(read('Größe und 茶'), ['größe', 'und', '茶']);
});

test('a thought is found like every other row, and goes through the filter like it', async () => {
  const store = await newStore();
  const rows: Row[] = [
    { n: 1, time: at(0), kind: 'asked', text: 'Ingrid: Is the kettle ready?' },
    { n: 2, time: at(1), kind: 'thought', text: 'I am not sure about the thermostat, so I look first.', source: 'turn-1' },
    { n: 3, time: at(2), kind: 'thought', text: `The token is ${randomBytes(20).toString('hex')}.` },
  ];
  const { record } = await save(store, draft('First', [task('a')], { recorded: at(3) }), { record: rows });
  assert.deepEqual(record, { rows: 2, left_out: { keys: 1, rules: 0 } });
  assert.ok((await find(store, 'thermostat')).rows.some(({ kind, n }) => kind === 'thought' && n === 2));
  assert.match((await cli(['find', 'thermostat', '--store', store.dir])).out, /2026-01-05 09:01 UTC {2}thought {2}[0-9a-f]{10} {2}2 {2}I am not sure about the thermostat/);
});

test('a rare word counts more than a common one, and a short text more than a long one', () => {
  const text = (hits: number[], length = 10): { hits: number[]; length: number } => ({ hits, length });
  assert.deepEqual(rank([text([1, 0]), text([1, 0]), text([0, 1]), text([1, 0]), text([0, 0])]), [2, 0, 1, 3]);
  assert.deepEqual(rank([text([1], 40), text([1], 20), text([3], 40)]), [2, 1, 0]);
  assert.deepEqual(rank([]), []);
});

const talk = (from: number, texts: string[]): Row[] => texts.map((text, index) => ({ n: from + index, time: at(from + index), kind: 'said', text }));
const filler = (count: number): string[] => Array.from({ length: count }, (_, index) => `Step ${index} goes on without news.`);

test('the rows around a hit come along, each once, in the order of time', async () => {
  const store = await newStore();
  const texts = [...filler(12), 'What about the shipping?', 'Take 3.90.', 'Good, the shipping is set.', ...filler(12)];
  const first = await save(store, draft('First', [task('a')]), { record: talk(100, texts) });
  // It is saved later and happened before.
  const second = await save(store, draft('Second', [task('b')]), { record: talk(0, ['The shipping is a question.', 'Yes.']) });
  const { rows, items } = await find(store, 'shipping', { limit: 4 });
  assert.deepEqual(items, []);
  const numbers = rows.map(({ n }) => n);
  assert.deepEqual(numbers.slice(0, 2), [0, 1]);
  assert.deepEqual(numbers, numbers.toSorted((a, b) => a - b));
  assert.equal(new Set(numbers).size, numbers.length);
  for (const n of [111, 112, 113, 114, 115]) assert.ok(numbers.includes(n), String(n));
  assert.ok(numbers.length <= 2 + 3 * 5);
  assert.deepEqual([rows[0]!.checkpoint, rows.at(-1)!.checkpoint], [second.id, first.id]);
  // One place has five rows.
  assert.equal((await find(store, 'step news', { limit: 1 })).rows.length, 5);
  // The last rows of a record can be found too, whatever is left over behind the last whole step.
  for (let count = 1; count < 9; count++) {
    const short = await newStore();
    await save(short, draft('First'), { record: talk(0, [...filler(count), 'The end is a walrus.']) });
    assert.equal((await find(short, 'walrus')).rows.at(-1)?.n, count, `${count + 1} rows`);
  }
});

test('the same rows given with two checkpoints are found once', async () => {
  const store = await newStore();
  const rows = talk(0, ['The kettle is red.', 'Fine.']);
  const { id } = await save(store, draft('First', [task('a')]), { record: rows });
  await save(store, draft('Second', [task('b')]), { record: [...rows, ...talk(2, ['The kettle is blue now.'])] });
  const found = (await find(store, 'kettle')).rows;
  assert.deepEqual(found.map(({ n }) => n), [0, 1, 2]);
  assert.equal(found[2]!.checkpoint === id, false);
});

test('an item is found at its last words, also when it ended long ago', async () => {
  const store = await newStore();
  const at1 = { happened: { from: at(0), to: at(1) } };
  await save(store, draft('First', [{ id: 'fact:kettle', text: 'The kettle is red.', who: 'builder' }, task('sieve', 'Buy a sieve.')], at1));
  const second = await save(store, draft('Second', [{ id: 'fact:kettle', text: 'The kettle is blue.' }, { id: 'task:sieve', status: 'done' }], { happened: { from: at(1), to: at(5) } }), { changes: true });
  await save(store, draft('Third', [task('c')]), { changes: true });
  await save(store, draft('Fourth', [task('d')]), { changes: true });
  const kettle = (await find(store, 'What was with the kettles?')).items;
  assert.deepEqual(kettle.map(({ checkpoint, time, item }) => [checkpoint, time, item.text]), [[second.id, at(5), 'The kettle is blue.']]);
  assert.deepEqual((await find(store, 'sieve')).items.map(({ item }) => [item.id, item.status]), [['task:sieve', 'done']]);
  const back = await takeBack(store, 'fact:kettle', { reason: 'It was a pot.' });
  assert.deepEqual((await find(store, 'pot')).items.map(({ checkpoint, item }) => [checkpoint, item.status]), [[back.id, 'taken_back']]);
});

test('--branch, --items, --rows and --limit narrow the search', async () => {
  const store = await newStore();
  await save(store, draft('First', [task('kettle-a', 'Clean the kettle.')]), { record: talk(0, ['The kettle is dirty.']) });
  await startBranch(store, 'side');
  await save(store, draft('Side', [task('kettle-b', 'Buy a kettle.')]), { changes: true, branch: 'side', record: talk(50, ['A new kettle costs 30.']) });
  const count = async (...args: string[]): Promise<number[]> => {
    const { items, rows } = JSON.parse((await cli(['find', 'kettle', '--json', '--store', store.dir, ...args])).out);
    return [items.length, rows.length];
  };
  assert.deepEqual(await count(), [2, 2]);
  assert.deepEqual(await count('--branch', 'main'), [1, 1]);
  assert.deepEqual(await count('--branch', 'side'), [2, 2]);
  assert.deepEqual(await count('--items'), [2, 0]);
  assert.deepEqual(await count('--rows'), [0, 2]);
  assert.deepEqual(await count('--limit', '1'), [1, 1]);
  assert.equal((await cli(['find', 'kettle', '--items', '--rows', '--store', store.dir])).code, 2);
  assert.equal((await cli(['find', 'kettle', '--branch', 'nowhere', '--store', store.dir])).code, 1);
});

test('the command prints items, then rows, with time, kind and checkpoint', async () => {
  const store = await newStore();
  const { id } = await save(store, draft('First', [{ id: 'decision:kettle', text: 'The kettle is red.', who: 'Ingrid', quote: 'Red, please.', reason: 'It is seen from afar.' }], { happened: { from: at(0), to: at(3) } }), {
    record: [{ n: 7, time: at(2), kind: 'asked', text: 'Red, please, the kettle.' }],
  });
  const { out, err, code } = await cli(['find', 'which', 'kettle', '--store', store.dir]);
  const short = id.slice(0, 10);
  assert.deepEqual([code, err], [0, '']);
  assert.equal(out, `2026-01-05 09:03 UTC  decision  ${short}  decision:kettle [holds] The kettle is red. Why: It is seen from afar. Ingrid: "Red, please."\n\n2026-01-05 09:02 UTC  asked  ${short}  7  Red, please, the kettle.\n`);
  assert.equal((await cli(['find', 'walrus', '--store', store.dir])).out, 'Nothing was found.\n');
  assert.equal((await cli(['find', 'kettle', '--store', (await newStore()).dir])).out, 'Nothing was found.\n');
  const empty = await cli(['find', 'What did you do?', '--store', store.dir]);
  assert.deepEqual([empty.code, empty.out], [1, '']);
  assert.match(empty.err, /^The question has no word that can be looked for\.[^\n]+\n$/);
  assert.equal((await refusal(find(store, '???'))).code, 'QUESTION');
});

test('a rule that was written later keeps rows and items back', async () => {
  const store = await newStore();
  const items = [{ id: 'fact:kettle', text: 'The kettle is for the Blue Heron.', who: 'builder' }, { id: 'fact:kettle-size', text: 'The kettle holds two litres.', who: 'builder' }];
  await save(store, draft('First', items), { record: talk(0, ['The kettle is new.', 'It is for the Blue Heron.', 'The kettle is red.']) });
  writeFileSync(join(store.dir, 'rules.json'), JSON.stringify({ rules: [{ name: 'client', words: ['blue heron'] }] }));
  const found = await find(store, 'kettle heron');
  assert.deepEqual([found.items.map(({ item }) => item.id), found.rows.map(({ n }) => n)], [['fact:kettle-size'], [0, 2]]);
  assert.deepEqual(found.left_out, { keys: 0, rules: 2 });
  const { out } = await cli(['find', 'kettle', 'heron', '--store', store.dir]);
  assert.doesNotMatch(out, /Heron/);
  assert.match(out, /The filter left out 2 pieces/);
});

test('control characters that somebody put into a record by hand never reach the terminal', async () => {
  const store = await newStore();
  const { id } = await save(store, draft('First', [task('a')]), { record: talk(0, ['The kettle is red.']) });
  writeFileSync(join(store.dir, 'records', `${id}.jsonl`), `${JSON.stringify({ n: 1, time: at(0), kind: 'said', text: 'The kettle \u001b[2J is gone.' })}\n`);
  const { out, err } = await cli(['find', 'kettle', '--store', store.dir]);
  assert.ok(!out.includes('\u001b') && !err.includes('\u001b'));
  assert.match(err, /could not be read/);
});

test('30 records of 6,000 rows each are searched in under two seconds', async (t) => {
  const store = await newStore();
  // As many different words as a real text has: a few common ones and a long tail.
  const words = Array.from({ length: 30_000 }, (_, index) => (index % 9 === 0 ? `B-${index}` : `${randomBytes(3).toString('hex').replace(/\d/g, 'e')}ing`));
  const word = (): string => words[Math.floor(words.length * Math.random() ** 4)]!;
  for (let count = 0; count < 30; count++) await save(store, draft(`Day ${count}`, [task(`day-${count}`)]), { changes: true });
  mkdirSync(join(store.dir, 'records'));
  const ids = (await graph(store)).map(({ id }) => id);
  ids.forEach((id, day) => {
    const rows = Array.from({ length: 6000 }, (_, n) => ({ n, time: at(day * 1440 + n / 5), kind: 'said', text: `The ${Array.from({ length: 20 }, word).join(' ')} is done.` }));
    rows[day * 100]!.text = 'What about the shipping cost? Take 3.90.';
    writeFileSync(join(store.dir, 'records', `${id}.jsonl`), rows.map((row) => `${JSON.stringify(row)}\n`).join(''));
  });
  const times: number[] = [];
  // The best of three, because something else on the computer can hold one of them up.
  for (let tries = 0; tries < 3; tries++) {
    const start = performance.now();
    const { out } = await cli(['find', 'What does shipping cost, 3.90?', '--store', store.dir]);
    times.push(Math.round(performance.now() - start));
    // Six places, and two of them can overlap.
    assert.ok((out.match(/shipping cost/g)?.length ?? 0) >= 3);
  }
  t.diagnostic(`find in 180,000 rows: ${times.join(', ')} ms`);
  assert.ok(Math.min(...times) < 2000 * SLOWER, `find took ${times.join(', ')} ms`);
});

test('a word is found however its accent is stored', async () => {
  const store = await newStore();
  const forms = ['Café', 'Café'.normalize('NFD')];
  assert.notEqual(forms[0], forms[1]);
  for (const [index, form] of forms.entries()) await save(store, draft('First', [{ id: `fact:${index}`, text: `The ${form} is open.`, who: 'Osman' }]), { changes: true });
  for (const form of forms) assert.equal((await find(store, form.toLowerCase())).items.length, 2);
});

test('when both sides ended an item in different ways, find says the same as the brief', async () => {
  // Which side is taken, and whether each one went on after the end.
  for (const take of ['ours', 'theirs'] as const) {
    for (const [ours, theirs] of [[0, 0], [1, 0], [0, 1], [1, 1]] as const) {
      const store = await newStore();
      let minute = 0;
      const step = (): object => ({ recorded: at(++minute), happened: { from: at(minute), to: at(minute) } });
      await save(store, draft('First', [task('kettle', 'Buy a kettle.')], step()));
      await startBranch(store, 'side');
      await save(store, draft('Done', [{ id: 'task:kettle', status: 'done' }], step()), { changes: true });
      await save(store, draft('Dropped', [{ id: 'task:kettle', status: 'dropped', reason: 'Nobody drinks tea.' }], step()), { changes: true, branch: 'side' });
      if (ours) await save(store, draft('On', [], step()), { changes: true });
      if (theirs) await save(store, draft('On', [], step()), { changes: true, branch: 'side' });
      await merge(store, 'side', { take, now: new Date(at(++minute)) });
      const wanted = take === 'ours' ? 'done' : 'dropped';
      const said = [(await brief(store)).finished[0]!.status, (await find(store, 'kettle')).items[0]!.item.status];
      assert.deepEqual(said, [wanted, wanted], `${take}, ${ours}, ${theirs}`);
    }
  }
});

test('after a merge the words of the side that was taken are the last ones', async () => {
  // Which side closed the item, and whether it went on after that.
  for (const closes of ['main', 'side']) {
    for (const goesOn of [true, false]) {
      const store = await newStore();
      const step = (minute: number): object => ({ happened: { from: at(minute), to: at(minute) }, recorded: at(minute) });
      await save(store, draft('First', [{ id: 'fact:kettle', text: 'The kettle is red.', who: 'builder' }, task('a')], step(0)));
      await startBranch(store, 'side');
      const other = closes === 'main' ? 'side' : 'main';
      await save(store, draft('It ends', [{ id: 'fact:kettle', status: 'dropped', reason: 'It broke.' }], step(1)), { changes: true, branch: closes });
      if (goesOn) await save(store, draft('On', [task('b')], step(2)), { changes: true, branch: closes });
      await save(store, draft('Other words', [{ id: 'fact:kettle', text: 'The kettle is blue.' }], step(3)), { changes: true, branch: other });
      const words = async (): Promise<string[]> => (await find(store, 'kettle', { branch: 'main' })).items.map(({ item }) => `${item.status}: ${item.text}`);
      await merge(store, 'side', { take: closes === 'main' ? 'ours' : 'theirs', now: new Date(at(4)) });
      assert.deepEqual(await words(), ['dropped: The kettle is red.'], `${closes}, ${goesOn}`);
      // Said anew after the merge, it is the last word again.
      await save(store, draft('Anew', [{ id: 'fact:kettle', text: 'The kettle is green.', who: 'builder', status: 'holds' }], step(5)), { changes: true });
      assert.deepEqual(await words(), ['holds: The kettle is green.']);
    }
  }
});
