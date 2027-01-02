import assert from 'node:assert/strict';
import { appendFileSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { brief, followEvents, merge, readEvents, rebuildEvents, save, startBranch, takeBack, verify, type CheckpointEvent, type Store } from '../src/index.ts';
import { at, cli, draft, newStore, refusal, task } from './help.ts';

async function day(): Promise<Store> {
  const store = await newStore();
  await save(store, draft('First', Array.from({ length: 7 }, (_, n) => task(`${n}`, `Do ${'much '.repeat(60)}`)), { happened: { from: at(0), to: at(9) }, recorded: at(10) }));
  await startBranch(store, 'side');
  await save(store, draft('Side', [{ id: 'task:0', status: 'done' }]), { changes: true, branch: 'side' });
  await merge(store, 'side');
  await takeBack(store, 'task:1', { reason: 'It was wrong.' });
  await brief(store, { for: 'reviewer' });
  return store;
}

test('each thing that happens is one line in the form of CloudEvents', async () => {
  const store = await day();
  const events = readEvents(store);
  assert.deepEqual(events.map((event) => event.type), ['checkpoint.saved', 'branch.started', 'checkpoint.saved', 'checkpoint.merged', 'checkpoint.saved', 'memory.taken_back', 'handover.made']);
  assert.equal(new Set(events.map((event) => event.id)).size, events.length);
  for (const event of events) {
    assert.deepEqual([event.specversion, event.datacontenttype, event.source], ['1.0', 'application/json', `urn:uuid:${store.id}`]);
    assert.ok(event.data.lines.length <= 5 && event.data.lines.every((line) => [...line].length <= 100));
    for (const key of ['checkpoint', 'branch', 'happened', 'recorded', 'counts'] as const) assert.notEqual(event.data[key], undefined, key);
    // One checkpoint can take back thousands of items, and its title can be long. The event before these has it.
    assert.equal('title' in event.data, event.type !== 'memory.taken_back');
  }
  assert.deepEqual([events[0]!.data.happened, events[0]!.data.recorded, events[0]!.time], [{ from: at(0), to: at(9) }, at(10), at(10)]);
  assert.deepEqual(events[0]!.data.counts, { new: 7, changed: 0, closed: 0, taken_back: 0 });
  assert.deepEqual([events[5]!.data.item, events[5]!.data.lines[1]], ['task:1', 'reason: It was wrong.']);
  // Nothing in it says on which computer it was.
  assert.equal(readFileSync(join(store.dir, 'events.jsonl'), 'utf8').includes(store.dir), false);
});

test('after half a line the next event stands on a line of its own', async () => {
  const store = await newStore();
  await save(store, draft('First', [task('a')]));
  appendFileSync(join(store.dir, 'events.jsonl'), '{"specversion":"1.0","id":"ha');
  const { id } = await save(store, draft('Second', [task('b')]));
  assert.deepEqual([readEvents(store).length, readEvents(store).at(-1)!.data.checkpoint], [2, id]);
  assert.equal((await verify(store)).without_event, 0);
  await save(store, draft('Third', [task('c')]));
  assert.ok(!readFileSync(join(store.dir, 'events.jsonl'), 'utf8').includes('\n\n'));
});

test('--since gives only what came later', async () => {
  const store = await day();
  const events = readEvents(store);
  const { out } = await cli(['events', '--since', events[3]!.id, '--store', store.dir]);
  assert.deepEqual(out.trim().split('\n').map((line) => JSON.parse(line).id), events.slice(4).map((event) => event.id));
  assert.equal((await refusal(() => readEvents(store, 'nothing'))).code, 'NOT_FOUND');
});

test('--follow --since begins behind that event, and refuses one that is not there', async () => {
  const store = await day();
  const events = readEvents(store);
  const next = await followEvents(store, { since: events[3]!.id, signal: AbortSignal.timeout(5000) }).next();
  assert.equal(next.value?.id, events[4]!.id);
  const { code, message } = await refusal(followEvents(store, { since: 'nothing', signal: AbortSignal.timeout(5000) }).next());
  assert.deepEqual([code, message], ['NOT_FOUND', 'There is no event with this id.']);
});

test('the file can be built anew from the history, with the same ids', async () => {
  const store = await day();
  const file = join(store.dir, 'events.jsonl');
  const before = readEvents(store);
  const byId = (events: CheckpointEvent[]): CheckpointEvent[] => events.toSorted((a, b) => (a.id < b.id ? -1 : 1));
  // A program died while it wrote, and one event is missing.
  writeFileSync(file, readFileSync(file, 'utf8').split('\n').filter((line) => !line.includes(':merged"')).join('\n'));
  appendFileSync(file, '{"specversion":"1.0","id":"ha');
  assert.equal((await verify(store)).without_event, 1);
  assert.equal(await rebuildEvents(store), before.length);
  assert.deepEqual(byId(readEvents(store)), byId(before));
  rmSync(file);
  assert.equal(await rebuildEvents(store), before.filter((event) => !['branch.started', 'handover.made'].includes(event.type)).length);
});

test('--follow gives new events as they come, also after the file was built anew', async () => {
  const store = await newStore();
  await save(store, draft('One'));
  const stop = new AbortController();
  const seen: string[] = [];
  const reading = (async () => {
    for await (const event of followEvents(store, { signal: stop.signal, everyMs: 10 })) {
      seen.push(event.data.title!);
      if (seen.length === 4) stop.abort();
    }
  })();
  const until = async (count: number): Promise<void> => {
    for (let n = 0; seen.length < count && n < 500; n++) await new Promise((resolve) => setTimeout(resolve, 10));
  };
  await until(1);
  await save(store, draft('Two'));
  await until(2);
  await rebuildEvents(store);
  await save(store, draft('Three'));
  await until(3);
  await save(store, draft('Four'));
  await until(4);
  stop.abort();
  await reading;
  assert.deepEqual(seen, ['One', 'Two', 'Three', 'Four']);
});

test('a rule that is younger than an item keeps it out of the events', async () => {
  const store = await newStore();
  await save(store, draft('For the Blue Heron', [{ id: 'fact:client', text: 'We work for the Blue Heron.', who: 'builder' }], { lines: ['The Blue Heron pays.', 'It goes on.'] }));
  writeFileSync(join(store.dir, 'rules.json'), JSON.stringify({ rules: [{ name: 'client', words: ['Blue Heron'] }] }));
  await takeBack(store, 'fact:client', { reason: 'It is private.' });
  const taken = ['A line was left out.', 'reason: It is private.'];
  assert.deepEqual(readEvents(store).slice(1).map(({ data }) => data.lines), [taken.slice(0, 1), taken]);
  await rebuildEvents(store);
  assert.deepEqual(readEvents(store).map(({ data }) => [data.title, data.lines]), [['Untitled', ['A line was left out.', 'It goes on.']], ['Take back fact:client', taken.slice(0, 1)], [undefined, taken]]);
});
