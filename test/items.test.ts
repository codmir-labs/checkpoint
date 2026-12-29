import assert from 'node:assert/strict';
import { test } from 'node:test';
import { blame, brief, merge, readEvents, rebuildEvents, save, show, startBranch, takeBack, verify, type DraftItem, type Item, type Status, type Store } from '../src/index.ts';
import { at, cli, draft, newStore, refusal, task } from './help.ts';

const by = (name: string): object => ({ agent: { name } });
const find = async (store: Store, id: string, ref = 'main'): Promise<Item> => (await show(store, ref)).items.find((item) => item.id === id)!;
const rule = (more: Partial<DraftItem> = {}): DraftItem => ({ id: 'rule:ask', text: 'Ask first.', who: 'Ingrid', quote: 'Ask me first.', sure: 'said', ...more });

test('a decision, fact, rule or lesson holds, whatever word for it a draft uses', async () => {
  const store = await newStore();
  const words: (Status | undefined)[] = [undefined, 'open', 'done', 'holds'];
  const items = ['decision', 'fact', 'rule', 'lesson'].flatMap((kind) => words.map((status, n) => ({ id: `${kind}:${n}`, text: 'So it is.', who: 'Ingrid', ...(status && { status }) })));
  await save(store, draft('First', items));
  assert.deepEqual(new Set((await show(store)).items.map((item) => item.status)), new Set(['holds']));
  // Said once more about an item that is known, it is no change.
  assert.deepEqual((await save(store, draft('Second', [{ id: 'fact:0', status: 'done' }]), { changes: true })).counts, { new: 0, changed: 0, closed: 0, taken_back: 0 });
  assert.equal((await verify(store)).ok, true);
});

test('a goal, task or question does not hold: the draft is refused with a clear sentence', async () => {
  const store = await newStore();
  for (const kind of ['goal', 'task', 'question']) {
    const { code, message } = await refusal(save(store, draft('First', [{ id: `${kind}:a`, text: 'Do a.', who: 'Ingrid', status: 'holds' }])));
    assert.equal(code, 'FORM');
    assert.equal(message, `draft.items[0] says "holds", but it is a ${kind}: that is "open" or "done". Only a decision, fact, rule or lesson holds.`);
  }
  await save(store, draft('First', [task('a')]));
  assert.equal((await find(store, 'task:a')).status, 'open');
});

test('only save says that an item is superseded', async () => {
  const store = await newStore();
  await save(store, draft('First', [rule(), task('a')]));
  for (const id of ['rule:ask', 'task:a']) {
    const { code, message } = await refusal(save(store, draft('Second', [{ id, status: 'superseded', reason: 'By rule:new.' }]), { changes: true }));
    assert.deepEqual([code, /only `save` sets that/.test(message)], ['FORM', true]);
  }
  await save(store, draft('Second', [{ id: 'rule:new', text: 'Ask twice.', who: 'Ingrid', supersedes: ['rule:ask', 'task:a'] }], by('helper')), { changes: true });
  for (const id of ['rule:ask', 'task:a']) {
    const { status, reason, valid_to, changed_by } = await find(store, id);
    // The reason comes from save. Nobody changed the words.
    assert.deepEqual([status, reason, valid_to !== null, changed_by], ['superseded', 'By rule:new.', true, null]);
  }
  assert.match(readEvents(store).at(-1)!.data.lines[0]!, /^superseded: /);
  assert.match((await brief(store)).text, /## Finished or ended last\n\n- \[rule:ask\] Ask first\. Superseded\. Why: By rule:new\./);
  // Who copies the list of the parent and adds to it repeats what stands there and sets nothing.
  await save(store, draft('Third', [...(await show(store)).items, task('b')]));
  assert.deepEqual((await show(store)).items.map((item) => item.id), ['rule:new', 'task:b']);
  assert.equal((await verify(store)).ok, true);
});

test('changed_by names the one who gave somebody else\'s item other words', async () => {
  const store = await newStore();
  const change = async (name: string, item: DraftItem): Promise<string | null> => {
    await save(store, draft('Next', [item], by(name)), { changes: true });
    return (await find(store, item.id)).changed_by;
  };
  assert.equal(await change('builder', rule({ changed_by: 'nobody' })), null);
  assert.equal(await change('builder', { id: 'rule:ask', sure: 'inferred', source: ['turn-3'] }), null);
  assert.equal(await change('builder', { id: 'rule:ask', text: 'Ask first.' }), null);
  assert.equal(await change('builder', { id: 'rule:ask', text: 'Ask before each mail.' }), 'builder');
  // It stays when somebody changes something else, and a draft cannot wipe it off.
  assert.equal(await change('helper', { id: 'rule:ask', sure: 'said', changed_by: null }), 'builder');
  assert.equal(await change('helper', { id: 'rule:ask', reason: 'Mails cannot be called back.' }), 'helper');
  assert.equal(await change('builder', { id: 'rule:ask', quote: null }), 'builder');
  // Who changes their own words is not named.
  assert.equal(await change('Ingrid', { id: 'rule:ask', text: 'Ask me before each mail.' }), null);
  assert.equal(await change('builder', task('a')), null);
  assert.equal(await change('builder', task('a', 'Do a well.')), null);
  assert.equal(await change('helper', task('a', 'Do a better.')), 'helper');
  assert.equal(await change('helper', { id: 'task:a', who: 'helper' }), null);

  await takeBack(store, 'rule:ask', { reason: 'It was a joke.', agent: { name: 'builder' } });
  assert.equal((await find(store, 'rule:ask')).changed_by, 'builder');
  const { out } = await cli(['blame', 'rule:ask', '--store', store.dir]);
  assert.match(out, /Ask before each mail\.\n {4}Ingrid \(words last changed by builder\), said/);
  assert.equal((await blame(store, 'rule:ask')).at(-1)!.item.changed_by, 'builder');
  assert.equal((await verify(store)).ok, true);
});

test('a brief does not put the words of an agent into the mouth of a person', async () => {
  const store = await newStore();
  await save(store, draft('First', [rule()]));
  assert.doesNotMatch((await brief(store)).text, /Words last changed/);
  await save(store, draft('Second', [{ id: 'rule:ask', text: 'Never write to anybody.' }]), { changes: true });
  assert.match((await brief(store)).text, /- \[rule:ask\] Never write to anybody\. .*Ingrid, .*Words last changed by builder, not by Ingrid\.\n/);
});

test('a merge keeps who changed the words, and the same new words from two agents are no conflict', async () => {
  const store = await newStore();
  await save(store, draft('First', [rule(), rule({ id: 'rule:b' })]));
  await startBranch(store, 'side');
  const both = { id: 'rule:ask', text: 'Always ask.' };
  await save(store, draft('Ours', [both, { id: 'rule:b', text: 'Ours.' }], by('builder')), { changes: true });
  await save(store, draft('Theirs', [both, { id: 'rule:b', text: 'Theirs.' }], by('helper')), { changes: true, branch: 'side' });
  const merged = await merge(store, 'side');
  assert.deepEqual(merged.result === 'conflicts' && merged.conflicts.map(({ id }) => id), ['rule:b']);
  // What a resolver writes is the word of the one who merges.
  await merge(store, 'side', { ...by('merger'), resolve: ({ ours }) => ({ ...ours!, text: 'Both.', changed_by: null }) });
  assert.deepEqual([(await find(store, 'rule:ask')).changed_by, (await find(store, 'rule:b')).changed_by], ['builder', 'merger']);
  assert.equal((await verify(store)).ok, true);
});

test('the lines of the envelope are shown and go into the event, and without them the event works out its own', async () => {
  const store = await newStore();
  const lines = ['The page\nis done.', `Next comes the mail${'.'.repeat(130)}`];
  await save(store, draft('First', [task('a')], { lines }));
  const kept = ['The page is done.', lines[1]!];
  assert.deepEqual((await show(store)).envelope.lines, kept);
  assert.match((await cli(['show', '--store', store.dir])).out, /^First\n {2}The page is done\.\n {2}Next comes the mail/);
  await save(store, draft('Second', [{ id: 'task:a', status: 'done' }]), { changes: true });
  const said = (): string[][] => readEvents(store).map((event) => event.data.lines);
  assert.deepEqual(said(), [kept, ['done: Do a.']]);
  await rebuildEvents(store);
  assert.deepEqual(said(), [kept, ['done: Do a.']]);
  assert.deepEqual((await show(store)).envelope.lines, []);
});

test('a quote stays with the one who said it, whoever repeats it', async () => {
  const store = await newStore();
  await save(store, draft('First', [rule()]));
  await save(store, draft('Second', [{ id: 'rule:ask', who: 'Osman' }]), { changes: true });
  assert.equal((await find(store, 'rule:ask')).who, 'Ingrid');
  await save(store, draft('Third', [rule({ who: 'builder', text: 'Ask before each mail.' })]));
  const { who, quote, changed_by } = await find(store, 'rule:ask');
  assert.deepEqual([who, quote, changed_by], ['Ingrid', 'Ask me first.', 'builder']);
  // Other words can come from somebody else.
  await save(store, draft('Fourth', [{ id: 'rule:ask', who: 'Osman', quote: 'Ask me too.' }]), { changes: true });
  assert.equal((await find(store, 'rule:ask')).who, 'Osman');
});

test('whoever gives an item again that was taken back is told that it stays so', async () => {
  const store = await newStore();
  const colours = ['red', 'blue'].map((name) => ({ id: `decision:${name}`, text: `Use ${name}.`, who: 'Ingrid' }));
  await save(store, draft('First', [...colours, task('a')]));
  await takeBack(store, 'decision:red', { reason: 'It was a joke.' });
  const again = async (title: string, items: DraftItem[], ...args: string[]): Promise<string> => (await cli(['save', '--store', store.dir, ...args], { input: JSON.stringify(draft(title, items)) })).out.split('\n').slice(1).join('\n');
  const told = '1 item was taken back earlier and stays so: decision:red. Give it other words to bring it back.\n';
  // While it still stands in the parent, when it is gone from there, and also when it is said on purpose.
  assert.equal(await again('Second', [...colours, task('a')]), told);
  assert.equal(await again('Third', [{ ...colours[0]!, status: 'holds', reason: 'I like it.' }], '--changes'), told);
  await takeBack(store, 'decision:blue', { reason: 'It was a joke too.' });
  assert.equal(await again('Fourth', [...colours, task('a')]), '2 items were taken back earlier and stay so: decision:red, decision:blue. Give them other words to bring them back.\n');
  assert.deepEqual((await save(store, draft('Fifth', colours), { changes: true })).still_taken_back, ['decision:red', 'decision:blue']);
  assert.deepEqual((await save(store, draft('Sixth', [{ ...colours[0]!, text: 'Use dark red.' }]), { changes: true })).still_taken_back, []);
  assert.deepEqual((await show(store)).items.map(({ id }) => id), ['decision:red', 'task:a']);
});

test('an old whole list does not undo a replacement, and with --changes the status brings the item back', async () => {
  // Right after the replacement it still stands in the parent, later it is gone from there.
  for (const later of [0, 1, 3]) {
    const store = await newStore();
    await save(store, draft('First', [{ id: 'decision:red', text: 'Use red.', who: 'Ingrid', reason: 'It is warm.' }, task('a'), task('b'), task('c')]));
    const copied = (await show(store)).items;
    const blue = { id: 'decision:blue', text: 'Use blue.', who: 'Osman', supersedes: ['decision:red', 'task:c'] };
    await save(store, draft('Second', [blue, { id: 'task:a', status: 'done' }, { id: 'task:b', status: 'dropped', reason: 'Nobody needs it.' }]), { changes: true });
    for (let n = 0; n < later; n++) await save(store, draft('On'), { changes: true });
    const { out } = await cli(['save', '--store', store.dir], { input: JSON.stringify(draft('Third', copied)) });
    assert.match(out, /\n2 items were replaced earlier and stay so: decision:red by decision:blue, task:c by decision:blue\. To bring them back, save them with --changes and "status": "holds" or "open"\.\n$/);
    // A list that names a task as open opens it again.
    const standing = async (): Promise<string[]> => (await show(store)).items.map(({ id, status }) => `${id} ${status}`);
    assert.deepEqual(await standing(), ['decision:blue holds', 'task:a open', 'task:b open'], String(later));
    // The same words without a status are no wish to have it back.
    const { still_superseded } = await save(store, draft('Fourth', [{ id: 'decision:red', text: 'Use red.', who: 'Ingrid' }]), { changes: true });
    assert.deepEqual(still_superseded, [{ id: 'decision:red', by: 'decision:blue' }]);
    assert.deepEqual((await save(store, draft('Fifth', [{ id: 'decision:red', status: 'holds' }]), { changes: true })).still_superseded, []);
    const { status, text, who, reason, valid_to } = await find(store, 'decision:red');
    assert.deepEqual([status, text, who, reason, valid_to], ['holds', 'Use red.', 'Ingrid', null, null]);
    assert.equal((await verify(store)).ok, true);
  }
});

test('what was taken back on a merged branch stays so, and what the own line says counts first', async () => {
  const store = await newStore();
  await save(store, draft('First', [task('a'), task('b')], { recorded: at(0) }));
  await startBranch(store, 'side');
  await save(store, draft('There', [rule(), { id: 'task:a', status: 'done' }], { recorded: at(4) }), { changes: true, branch: 'side' });
  const copied = [...(await show(store)).items, ...(await show(store, 'side')).items.filter(({ id }) => id === 'rule:ask')];
  await takeBack(store, 'rule:ask', { reason: 'It was a joke.', branch: 'side', now: new Date(at(5)) });
  await save(store, draft('Later there', [task('c')], { recorded: at(6) }), { changes: true, branch: 'side' });
  await takeBack(store, 'task:a', { reason: 'Nobody asked for it.', now: new Date(at(1)) });
  await save(store, draft('Later here', [task('d')], { recorded: at(2) }), { changes: true });
  await merge(store, 'side', { take: 'ours', now: new Date(at(7)) });
  // On the side the task was done, and that was later. Here it was taken back, and the merge kept that.
  assert.deepEqual((await save(store, draft('An old list', copied, { recorded: at(8) }))).still_taken_back.toSorted(), ['rule:ask', 'task:a']);
  assert.deepEqual((await show(store)).items.map(({ id }) => id), ['task:b', 'task:c', 'task:d']);
});

test('a list that was copied before an item was taken back does not bring it back, other words do', async () => {
  const store = await newStore();
  await save(store, draft('First', [rule(), task('a')]));
  const copied = (await show(store)).items;
  await takeBack(store, 'rule:ask', { reason: 'It was a joke.' });
  // What the forgotten item takes the place of stays as well.
  copied.find(({ id }) => id === 'rule:ask')!.supersedes = ['task:a'];
  await save(store, draft('Second', copied));
  assert.deepEqual((await show(store)).items.map(({ id, status }) => [id, status]), [['task:a', 'open']]);
  assert.equal((await blame(store, 'rule:ask')).at(-1)!.did, 'taken back');
  // By now it is gone from the newest checkpoint, and the list is still the old one.
  for (const title of ['Third', 'Fourth']) await save(store, draft(title, copied));
  assert.deepEqual((await show(store)).items.map(({ id }) => id), ['task:a']);
  await save(store, draft('Fifth', [rule({ quote: 'No, ask me first.' })]));
  assert.equal((await find(store, 'rule:ask')).status, 'holds');

  const other = await newStore();
  await save(other, draft('First', [rule()]));
  await takeBack(other, 'rule:ask', { reason: 'It was a joke.' });
  await save(other, draft('Second', [rule({ text: 'Ask first, really.', status: 'holds' })]));
  assert.deepEqual([(await find(other, 'rule:ask')).status, (await find(other, 'rule:ask')).reason], ['holds', null]);
});

test('new words get the date of the new checkpoint, and a rewording beside the same quote keeps that of the quote', async () => {
  const store = await newStore();
  const quoted = rule({ id: 'decision:payment', text: 'Linden does the payment.', quote: 'Use Linden.' });
  await save(store, draft('First', [quoted, task('a'), { id: 'fact:size', text: 'The page has 40 lines.', who: 'builder' }], { recorded: at(0) }));
  let minute = 0;
  const since = async (item: DraftItem): Promise<string> => {
    await save(store, draft('Next', [item], { recorded: at(++minute) }), { changes: true });
    return (await find(store, item.id)).valid_from;
  };
  const id = 'decision:payment';
  assert.equal(await since({ id, text: 'Linden takes the money.' }), at(0));
  assert.equal(await since({ id, text: 'Linden takes all the money.', quote: 'Use Linden.' }), at(0));
  assert.equal(await since({ id, reason: 'It is cheap.', sure: 'inferred' }), at(0));
  assert.equal(await since({ id, text: 'Rowan does the payment, before it was Linden.', who: 'Osman', quote: 'We leave Linden, let Rowan do it.' }), at(4));
  assert.match((await brief(store)).text, new RegExp(`Osman, ${at(4).slice(0, 10)}: "We leave Linden`));
  assert.equal(await since({ id, quote: 'Use Rowan, please.', valid_from: at(2) }), at(2));
  assert.equal(await since({ id, text: 'Rowan it is.', quote: null }), at(6));
  assert.equal(await since({ id: 'fact:size', text: 'The page has 50 lines.' }), at(7));
  assert.equal(await since({ id: 'fact:size', text: 'The page has 50 lines.', source: ['turn-3'] }), at(7));
  assert.equal(await since({ id: 'task:a', status: 'done', text: 'It was done early.', valid_to: at(3) }), at(0));
  assert.equal((await verify(store)).ok, true);
});
