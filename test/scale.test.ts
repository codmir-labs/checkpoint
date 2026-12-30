import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Entry } from '../src/index.ts';
import { cli, newStore, SLOWER } from './help.ts';
import { writeMany } from './many.ts';

const COUNT = 10_000;

test('10,000 checkpoints: graph in under two seconds, log in under one, brief in under half of one', async (t) => {
  const store = await newStore();
  await writeMany(store, COUNT);
  const timed = async (args: string[]): Promise<{ out: string; code: number | null; ms: number }> => {
    const start = performance.now();
    const { out, code } = await cli([...args, '--store', store.dir]);
    const ms = Math.round(performance.now() - start);
    t.diagnostic(`${args.join(' ')}: ${ms} ms`);
    return { out, code, ms };
  };

  const graph = await timed(['graph', '--json']);
  const entries = JSON.parse(graph.out) as Entry[];
  assert.equal(entries.length, COUNT);
  assert.ok(graph.ms < 2000 * SLOWER, `graph took ${graph.ms} ms`);
  assert.deepEqual(Object.keys(entries[0]!).toSorted(), ['branch', 'counts', 'happened', 'id', 'offset', 'parents', 'recorded', 'title']);
  assert.ok(entries.every((entry, index) => index === 0 || entry.recorded <= entries[index - 1]!.recorded));
  assert.ok(entries.some((entry) => entry.parents.length === 2));

  const log = await timed(['log']);
  assert.equal(log.out.trim().split('\n').length, COUNT);
  assert.ok(log.ms < 1000 * SLOWER, `log took ${log.ms} ms`);

  await timed(['log', '--graph']);
  assert.match((await timed(['blame', 'task:step-9010'])).out, /brought[\s\S]*closed/);
  assert.match((await timed(['find', 'step 9010'])).out, /task:step-9010 \[done\]/);
  // The best of three, because something else on the computer can hold one of them up.
  const briefs = [await timed(['brief']), await timed(['brief']), await timed(['brief'])];
  assert.match(briefs[0]!.out, /## Finished or ended last\n\n- \[task:step-9969\]/);
  assert.ok(Math.min(...briefs.map(({ ms }) => ms)) < 500 * SLOWER, `brief took ${briefs.map(({ ms }) => ms).join(', ')} ms`);
  // These two look at every byte. They read the same store and do not disturb each other.
  const [rebuilt, verified] = await Promise.all([timed(['events', '--rebuild']), timed(['verify'])]);
  assert.match(rebuilt.out, new RegExp(`Built ${COUNT} events`));
  assert.match(verified.out, new RegExp(`The store is whole: ${COUNT.toLocaleString('en-US')} checkpoints`));
});
