import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { countWords } from '../src/form/check.ts';
import { mergeBases } from '../src/git/refs.ts';
import { blame, log, merge, save, show, startBranch, verify, type DraftItem, type Item, type Store } from '../src/index.ts';
import { cli, draft, newStore, refusal, task } from './help.ts';

/** A store whose branch `side` starts at a first checkpoint, with changes on both sides. */
async function split(first: DraftItem[], ours: DraftItem[], theirs: DraftItem[]): Promise<Store> {
  const store = await newStore();
  await save(store, draft('First', first));
  await startBranch(store, 'side');
  if (ours.length > 0) await save(store, draft('Ours', ours), { changes: true });
  if (theirs.length > 0) await save(store, draft('Theirs', theirs), { changes: true, branch: 'side' });
  return store;
}
const texts = async (store: Store, ref = 'main'): Promise<Record<string, string>> =>
  Object.fromEntries((await show(store, ref)).items.map((item: Item) => [item.id, `${item.status}: ${item.text}`]));
const conflictIds = (merged: Awaited<ReturnType<typeof merge>>): string[] => (merged.result === 'conflicts' ? merged.conflicts.map((conflict) => conflict.id) : []);

test('what only one side changed is taken, from either side', async () => {
  const store = await split([task('a'), task('b'), task('c')], [task('a', 'Ours a.'), task('mine')], [task('b', 'Their b.'), task('yours')]);
  const merged = await merge(store, 'side');
  assert.equal(merged.result, 'merged');
  assert.deepEqual(await texts(store), {
    'task:a': 'open: Ours a.',
    'task:b': 'open: Their b.',
    'task:c': 'open: Do c.',
    'task:mine': 'open: Do mine.',
    'task:yours': 'open: Do yours.',
  });
  const [newest] = await log(store);
  assert.equal(newest!.title, 'Merge side into main');
  assert.equal(newest!.parents.length, 2);
  assert.equal((await verify(store)).ok, true);
  // The merge only took it over. The one who changed it is on the other branch.
  assert.equal((await blame(store, 'task:b')).at(-1)!.title, 'Theirs');
});

test('changed on both sides to the same is taken', async () => {
  const valid_from = '2026-01-05';
  const store = await split([task('a')], [task('a', 'Same.'), task('n', 'New.', { valid_from })], [task('a', 'Same.'), task('n', 'New.', { valid_from })]);
  assert.equal((await merge(store, 'side')).result, 'merged');
  assert.deepEqual(await texts(store), { 'task:a': 'open: Same.', 'task:n': 'open: New.' });
});

test('both sides finished the same task or brought the same one at another time: no conflict', async () => {
  const at = (day: number): object => ({ happened: { from: `2026-01-0${day}T09:00:00Z`, to: `2026-01-0${day}T10:00:00Z` } });
  const store = await newStore();
  const rule = { id: 'rule:r', text: 'Ask first.', who: 'Ingrid' };
  await save(store, draft('First', [task('a'), rule], at(1)));
  await startBranch(store, 'side');
  await save(store, draft('Ours', [{ id: 'task:a', status: 'done' }, task('n')], at(2)), { changes: true });
  await save(store, draft('Theirs', [{ id: 'task:a', status: 'done' }, task('n')], at(3)), { changes: true, branch: 'side' });
  assert.equal((await merge(store, 'side')).result, 'merged');
  assert.deepEqual(Object.keys(await texts(store)), ['rule:r', 'task:n']);
  // Until when a rule holds is a statement, so here the two contradict each other.
  await save(store, draft('Ours', [{ id: 'rule:r', valid_to: '2026-05-01' }]), { changes: true });
  await save(store, draft('Theirs', [{ id: 'rule:r', valid_to: '2026-06-01' }]), { changes: true, branch: 'side' });
  assert.deepEqual(conflictIds(await merge(store, 'side')), ['rule:r']);
});

test('the same new words at another time are no conflict, and another date for the old words is one', async () => {
  const on = (day: number): object => ({ recorded: `2026-01-0${day}T09:00:00Z` });
  const store = await newStore();
  await save(store, draft('First', [task('a'), task('b')], on(1)));
  await startBranch(store, 'side');
  await save(store, draft('Ours', [task('a', 'Do a well.')], on(2)), { changes: true });
  await save(store, draft('Theirs', [task('a', 'Do a well.')], on(3)), { changes: true, branch: 'side' });
  assert.equal((await merge(store, 'side', { now: new Date('2026-01-04T09:00:00Z') })).result, 'merged');
  assert.equal((await show(store)).items[0]!.valid_from, '2026-01-02T09:00:00Z');
  await save(store, draft('Ours', [{ id: 'task:b', valid_from: '2026-05-01' }], on(5)), { changes: true });
  await save(store, draft('Theirs', [{ id: 'task:b', valid_from: '2026-06-01' }], on(5)), { changes: true, branch: 'side' });
  assert.deepEqual(conflictIds(await merge(store, 'side')), ['task:b']);
});

test('changed differently: nothing is written and both texts are named', async () => {
  const store = await split([task('a')], [task('a', 'Ours.')], [task('a', 'Theirs.')]);
  const before = await log(store);
  const merged = await merge(store, 'side');
  assert.equal(merged.result, 'conflicts');
  assert.deepEqual(merged.result === 'conflicts' && merged.conflicts.map(({ id, base, ours, theirs }) => [id, base?.text, ours?.text, theirs?.text]), [['task:a', 'Do a.', 'Ours.', 'Theirs.']]);
  assert.deepEqual(await log(store), before);
  const { code, err } = await cli(['merge', 'side', '--store', store.dir]);
  assert.equal(code, 1);
  assert.match(err, /Nothing was written[\s\S]*task:a\n +ours: +\[open\] Ours\.\n +theirs: \[open\] Theirs\./);
});

test('--take ours, --take theirs and --both settle conflicts', async () => {
  const make = (): Promise<Store> => split([task('a')], [task('a', 'Ours.')], [task('a', 'Theirs.')]);
  const ours = await make();
  await merge(ours, 'side', { take: 'ours' });
  assert.deepEqual(await texts(ours), { 'task:a': 'open: Ours.' });
  const theirs = await make();
  await merge(theirs, 'side', { take: 'theirs' });
  assert.deepEqual(await texts(theirs), { 'task:a': 'open: Theirs.' });
  const both = await make();
  assert.equal((await cli(['merge', 'side', '--both', '--store', both.dir])).code, 0);
  assert.deepEqual(await texts(both), { 'task:a': 'open: Ours.', 'task:a~side': 'open: Theirs.' });
  assert.deepEqual((await show(both)).items[1]!.contradicts, ['task:a']);
  assert.equal((await verify(both)).ok, true);
  assert.equal((await cli(['merge', 'side', '--both', '--take', 'ours', '--store', both.dir])).code, 2);
  const lines = async (store: Store): Promise<string[]> => (await show(store)).envelope.lines;
  assert.deepEqual([await lines(ours), await lines(theirs), await lines(both)], [['Settled as main has it: task:a.'], ['Settled as side has it: task:a.'], []]);
});

test('the line of a merge that settled much keeps its length, and the filter reads it', async () => {
  const names = Array.from({ length: 30 }, (_, index) => `matter-${index}`);
  const many = await split(names.map((name) => task(name)), names.map((name) => task(name, 'Ours.')), names.map((name) => task(name, 'Theirs.')));
  await merge(many, 'side', { take: 'ours' });
  const [line, ...more] = (await show(many)).envelope.lines;
  assert.match(line!, /^Settled as main has it: (?:task:matter-\d+, )+task:matter-\d+ and \d+ more\.$/);
  assert.ok(line!.length <= 150 && line!.length > 130, line);
  assert.equal(line!.match(/matter/g)!.length + Number(/and (\d+) more/.exec(line!)![1]), 30);
  assert.deepEqual([more, (await verify(many)).ok], [[], true]);
  // A rule that is younger than the item.
  const ruled = await split([task('heron')], [task('heron', 'Ours.')], [task('heron', 'Theirs.')]);
  writeFileSync(join(ruled.dir, 'rules.json'), '{"rules":[{"name":"client","words":["heron"]}]}');
  await merge(ruled, 'side', { take: 'ours' });
  assert.doesNotMatch(JSON.stringify((await show(ruled)).envelope), /heron/);
});

test('a resolver settles one conflict at a time, and what it leaves open stops the merge', async () => {
  const store = await split([task('a'), task('b')], [task('a', 'Ours a.'), task('b', 'Ours b.')], [task('a', 'Their a.'), task('b', 'Their b.')]);
  assert.deepEqual(conflictIds(await merge(store, 'side', { resolve: ({ id }) => (id === 'task:a' ? 'theirs' : null) })), ['task:b']);
  const own = await refusal(merge(store, 'side', { resolve: ({ ours }) => ({ ...ours!, text: '' }) }));
  assert.equal(own.code, 'FORM');
  await merge(store, 'side', { resolve: ({ id, ours }) => (id === 'task:a' ? 'theirs' : { ...ours!, text: 'Both b.' }) });
  assert.deepEqual(await texts(store), { 'task:a': 'open: Their a.', 'task:b': 'open: Both b.' });
});

test('closed on one side: it stands closed in the merge, even when it is long gone from the other tip', async () => {
  const store = await split([task('a'), task('b')], [task('x')], [{ id: 'task:a', status: 'done' }]);
  await save(store, draft('Theirs later', [task('y')]), { changes: true, branch: 'side' });
  assert.equal((await texts(store, 'side'))['task:a'], undefined);
  const merged = await merge(store, 'side');
  assert.deepEqual(merged.result === 'merged' && merged.counts, { new: 1, changed: 0, closed: 1, taken_back: 0 });
  assert.equal((await texts(store))['task:a'], 'done: Do a.');
  await save(store, draft('After'), { changes: true });
  assert.deepEqual(Object.keys(await texts(store)), ['task:b', 'task:x', 'task:y']);
  assert.equal((await verify(store)).ok, true);
});

test('closed by ourselves: the merge does not bring it back', async () => {
  const store = await split([task('a'), task('b')], [{ id: 'task:a', status: 'done' }], [task('y')]);
  await save(store, draft('Ours later'), { changes: true });
  await merge(store, 'side');
  assert.deepEqual(Object.keys(await texts(store)), ['task:b', 'task:y']);
});

test('closed on one side and changed on the other is a conflict', async () => {
  const store = await split([task('a')], [{ id: 'task:a', status: 'done' }], [task('a', 'Do a twice.')]);
  await save(store, draft('Ours later'), { changes: true });
  const merged = await merge(store, 'side');
  assert.deepEqual(merged.result === 'conflicts' && merged.conflicts.map(({ ours, theirs }) => [ours?.status, theirs?.status]), [['done', 'open']]);
  await merge(store, 'side', { take: 'theirs' });
  assert.deepEqual(await texts(store), { 'task:a': 'open: Do a twice.' });
});

test('two common ancestors: they are merged first, and only what is really in dispute is a conflict', async () => {
  const store = await split([task('a'), task('b')], [task('a', 'Ours a.'), task('m')], [task('b', 'Their b.'), task('t')]);
  // The two merges cross: each takes in the tip that the other one had before.
  await startBranch(store, 'old-main');
  await merge(store, 'side', { into: 'main' });
  await merge(store, 'old-main', { into: 'side' });
  assert.equal((await mergeBases(store, 'main', 'side')).length, 2);
  await save(store, draft('Main goes on', [task('a', 'Newer a.')]), { changes: true });
  await save(store, draft('Side goes on', [task('t', 'Newer t.')]), { changes: true, branch: 'side' });
  assert.equal((await merge(store, 'side')).result, 'merged');
  assert.deepEqual(await texts(store), { 'task:a': 'open: Newer a.', 'task:b': 'open: Their b.', 'task:m': 'open: Do m.', 'task:t': 'open: Newer t.' });
  assert.equal((await verify(store)).ok, true);
});

test('two common ancestors that settled one matter differently leave a conflict', async () => {
  const store = await split([task('a')], [task('a', 'Ours.')], [task('a', 'Theirs.')]);
  await startBranch(store, 'old-main');
  await merge(store, 'side', { into: 'main', take: 'ours' });
  await merge(store, 'old-main', { into: 'side', take: 'ours' });
  assert.deepEqual(conflictIds(await merge(store, 'side')), ['task:a']);
});

test('the state after a merge: the side that changed, or both, or a new one', async () => {
  const one = await split([], [], [task('t')]);
  await merge(one, 'side');
  assert.match((await show(one)).state, /^Theirs\. /);
  const both = await split([], [task('o')], [task('t')]);
  await merge(both, 'side', { title: 'Together' });
  assert.match((await show(both)).state, /^Ours\. [\s\S]*From the branch side:\n\nTheirs\. /);
  const own = await split([], [task('o')], [task('t')]);
  await merge(own, 'side', { state: 'Written anew.' });
  assert.equal((await show(own)).state, 'Written anew.\n');
});

const sentences = (name: string, count: number): string => Array.from({ length: count }, (_, n) => `The part ${n} of ${name} stands and was looked at.`).join(' ');
/** A picture of about 430 words, as the prompt allows it. */
const picture = (name: string): string =>
  `## Where it stands\n\n${sentences(name, 30)}\n\n## Next\n\nNext of ${name} is the sending.\n\n## Waits for\n\nIngrid says what ${name} costs.\n\n## Watch out\n\nThe prices of ${name} are in cents.`;

test('three long pictures: each branch keeps its part and what waits, and the last line says what was cut', async () => {
  const store = await newStore();
  await save(store, draft('First', [], {}, 'The beginning.'));
  await startBranch(store, 'mail');
  await startBranch(store, 'cards');
  const ids: Record<string, string> = {};
  for (const branch of ['main', 'mail', 'cards']) ids[branch] = (await save(store, draft(`On ${branch}`, [task(branch)], { branch }, picture(branch)), { changes: true })).id;
  for (const branch of ['mail', 'cards']) assert.equal((await merge(store, branch)).result, 'merged');
  const { state } = await show(store);
  assert.ok(countWords(state) <= 600 && countWords(state) > 540, `${countWords(state)} words`);
  for (const branch of ['main', 'mail', 'cards']) {
    for (const kept of [`Next of ${branch} is the sending.`, `Ingrid says what ${branch} costs.`, `The prices of ${branch} are in cents.`, `The part 9 of ${branch} stands and was looked at.`]) assert.ok(state.includes(kept), kept);
    assert.ok(!state.includes(`The part 29 of ${branch}`));
  }
  assert.deepEqual(state.match(/^From the branch .*$/gm), ['From the branch mail:', 'From the branch cards:']);
  // The whole one stands where it was written, also when it was cut twice.
  const at = (branch: string, id: string): string => `${branch} (\`checkpoint show ${id.slice(0, 10)}\`)`;
  assert.ok(state.endsWith(`\nShortened to fit, whole in the history: ${at('main', ids['main']!)}, ${at('mail', ids['mail']!)}, ${at('cards', ids['cards']!)}.\n`), state.slice(-300));
  assert.equal((await verify(store)).ok, true);

  // A newer picture of a branch takes the place of the old one, and what fits is not cut.
  await save(store, draft('Mail again', [], { branch: 'mail' }, 'The mail is sent.'), { changes: true });
  await merge(store, 'mail');
  const again = (await show(store)).state;
  assert.ok(again.includes('From the branch mail:\n\nThe mail is sent.') && !again.includes('The part 0 of mail'));
  assert.match(again, /whole in the history: main \([^)]+\), cards \([^)]+\)\.\n$/);
});

test('a short picture leaves its words to the long one, and one without sentences goes as a whole', async () => {
  const store = await newStore();
  await save(store, draft('First', [], {}, 'The beginning.'));
  await startBranch(store, 'side');
  await save(store, draft('Ours', [], {}, sentences('main', 58)), { changes: true });
  await save(store, draft('Theirs', [], { branch: 'side' }, `Short and whole.\n\n${'word '.repeat(300)}`), { changes: true });
  await merge(store, 'side');
  const { state } = await show(store);
  assert.ok(state.includes('The part 28 of main') && state.includes('From the branch side:\n\nShort and whole.\n\nShortened to fit'), state);
  assert.ok(!state.includes('word word') && countWords(state) <= 600);
});

test('--take with an id settles one item, and the rest goes another way', async () => {
  const names = ['a', 'b', 'c'];
  const make = (): Promise<Store> => split(names.map((name) => task(name)), names.map((name) => task(name, 'Ours.')), names.map((name) => task(name, 'Theirs.')));
  const store = await make();
  const { code, err } = await cli(['merge', 'side', '--take', 'theirs:task:b', '--store', store.dir]);
  assert.equal(code, 1);
  assert.match(err, /2 items were changed on both sides/);
  assert.doesNotMatch(err, /task:b/);
  const strange = await cli(['merge', 'side', '--take', 'theirs:task:x', '--take', 'ours', '--store', store.dir]);
  assert.deepEqual([strange.code, strange.err], [1, 'Nothing was written. In no conflict of this merge: task:x.\n']);
  for (const wrong of [['ours', 'theirs'], ['ours:task:a', 'theirs:task:a'], ['ours:'], ['all']]) assert.equal((await cli(['merge', 'side', ...wrong.flatMap((one) => ['--take', one]), '--store', store.dir])).code, 2, wrong.join());
  assert.equal((await log(store)).length, 2);
  assert.equal((await cli(['merge', 'side', '--take', 'theirs:task:b', '--take', 'ours', '--store', store.dir])).code, 0);
  assert.deepEqual(await texts(store), { 'task:a': 'open: Ours.', 'task:b': 'open: Theirs.', 'task:c': 'open: Ours.' });
  assert.deepEqual((await show(store)).envelope.lines, ['Settled as main has it: task:a, task:c.', 'Settled as side has it: task:b.']);
  const both = await make();
  await merge(both, 'side', { take: 'both', takeItems: { 'task:a': 'ours', 'task:c': 'theirs' } });
  assert.deepEqual(Object.keys(await texts(both)), ['task:a', 'task:b', 'task:b~side', 'task:c']);
});

test('nothing to merge, and nothing to merge into', async () => {
  const store = await split([task('a')], [task('b')], []);
  assert.equal((await merge(store, 'side')).result, 'nothing to merge');
  assert.equal((await refusal(merge(store, 'side', { into: 'nowhere' }))).code, 'NOT_FOUND');
  assert.equal((await refusal(merge(store, 'nowhere'))).code, 'NOT_FOUND');
});

test('both sides brought the same item and one closed it since: the merge does not lose that', async () => {
  for (const branch of ['main', 'side']) {
    const store = await split([], [task('a')], [task('a')]);
    await save(store, draft('It ends', [{ id: 'task:a', status: 'dropped', reason: 'Nobody needs it.' }]), { changes: true, branch });
    await save(store, draft('It goes on', [task('b')]), { changes: true, branch });
    const merged = await merge(store, 'side');
    const wanted = branch === 'main' ? ['dropped', 'open'] : ['open', 'dropped'];
    assert.deepEqual(merged.result === 'conflicts' && merged.conflicts.map(({ ours, theirs }) => [ours?.status, theirs?.status]), [wanted], branch);
    await merge(store, 'side', { take: branch === 'main' ? 'ours' : 'theirs' });
    assert.notEqual((await texts(store))['task:a'], 'open: Do a.');
  }
});
