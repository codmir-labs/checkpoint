import assert from 'node:assert/strict';
import { test } from 'node:test';
import { log, merge, pull, push, show, type Store } from '../src/index.ts';
import { verified } from './help.ts';
import { smallServer } from './small-server.ts';
import { endAt, key, quick, saveMany, storeAt, tip } from './two-computers.ts';

const lineOf = (store: Store): Promise<string[]> => log(store).then((all) => all.map(({ title }) => title));

test('two computers with three checkpoints each: every order of push and pull keeps all of them', async () => {
  // Each one saves three times. Between the saves they push and pull in every order of four steps, twelve in all.
  const steps = ['a push', 'a pull', 'b push', 'b pull'] as const;
  const orders: (typeof steps)[number][][] = steps.flatMap((one) => steps.filter((two) => two !== one).flatMap((two) => steps.filter((three) => three !== one && three !== two).map((three) => [one, two, three, steps.find((four) => ![one, two, three].includes(four))!])));
  assert.equal(orders.length, 24);
  const play = async (order: (typeof steps)[number][], early: boolean): Promise<void> => {
    const server = await smallServer(key);
    const stores = { a: await storeAt(server), b: await storeAt(server) };
    await saveMany(stores.a, 1, 'root');
    await push(stores.a, quick);
    await pull(stores.b, quick);
    const what = `${order.join(', ')}${early ? ', in between' : ''}`;
    const go = async (step: string): Promise<void> => {
      const [name, does] = step.split(' ') as ['a' | 'b', string];
      const store = stores[name];
      if (does === 'push') return void assert.match((await push(store, quick)).result, /^(sent|behind|nothing to send)$/, what);
      const pulled = await pull(store, quick);
      if (pulled.result === 'apart') assert.equal((await merge(store, pulled.other)).result, 'merged', what);
    };
    for (const round of [1, 2, 3]) {
      for (const name of ['a', 'b'] as const) await saveMany(stores[name], 1, `${name}-${round}`);
      if (early) await go(order[round - 1]!);
    }
    for (const step of order) await go(step);
    // Whoever is told to pull does so, merges and pushes. Then both have everything.
    for (const step of ['a push', 'a pull', 'a push', 'b pull', 'b push', 'a pull']) await go(step);
    assert.equal(await tip(stores.a), await tip(stores.b), what);
    assert.equal(await tip(stores.a), endAt(server), what);
    const titles = await lineOf(stores.a);
    for (const name of ['a', 'b']) for (const round of [1, 2, 3]) assert.equal(titles.filter((title) => title === `${name}-${round} 1`).length, 1, what);
    const items = (await show(stores.b)).items.map(({ id }) => id);
    assert.deepEqual(items, ['task:a-1-1', 'task:a-2-1', 'task:a-3-1', 'task:b-1-1', 'task:b-2-1', 'task:b-3-1', 'task:root-1'], what);
    for (const store of [stores.a, stores.b]) assert.deepEqual(await verified(store), { ok: true, checkpoints: titles.length, problems: [], without_event: 0 }, what);
  };
  const waiting = orders.flatMap((order) => [{ order, early: false }, { order, early: true }]);
  await Promise.all(Array.from({ length: 4 }, async () => {
    for (let next = waiting.shift(); next; next = waiting.shift()) await play(next.order, next.early);
  }));
});
