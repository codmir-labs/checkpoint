import assert from 'node:assert/strict';
import { test } from 'node:test';
import { planRequests, sideName, type Step } from '../src/remote/plan.ts';

test('the example of the page is cut as the page says', async () => {
  const history: Step[] = [['b', 'a'], ['c', 'b'], ['s1', 'a'], ['s2', 's1'], ['s3', 's2'], ['s4', 's3'], ['m', 'c', 's4']].map(([id, ...parents]) => ({ id: id!, parents }));
  const wanted = { line: 'main', from: 'a', to: 'm', lacking: history, size: () => 1, most: { count: 3, bytes: 99 }, after: async () => false, endOf: () => null };
  assert.deepEqual((await planRequests(wanted)).requests, [
    { line: 'main', from: 'a', to: 'c', ids: ['b', 'c'] },
    { line: 'main.side-s4', from: null, to: 's3', ids: ['s1', 's2', 's3'] },
    { line: 'main.side-s4', from: 's3', to: 's4', ids: ['s4'] },
    { line: 'main', from: 'c', to: 'm', ids: ['m'] },
  ]);
  // A side line that was begun goes on, and one that somebody else has under this name is left alone.
  const begun = await planRequests({ ...wanted, from: 'c', lacking: history.slice(4), after: async (id, end) => id === end, endOf: (line) => (line === 'main.side-s4' ? 's2' : null) });
  assert.deepEqual(begun.requests, [{ line: 'main', from: 'c', to: 'm', ids: ['s3', 's4', 'm'] }]);
  const strange = await planRequests({ ...wanted, endOf: (line) => (line === 'main.side-s4' ? 'z' : null) });
  assert.equal(strange.requests[1]!.line, 'main.side-s4-2');
  // One that is too large stops what comes after it, and nothing before it.
  const stuckAt = async (large: string) => planRequests({ ...wanted, size: (id) => (id === large ? 100 : 1) });
  assert.deepEqual(await stuckAt('b'), { requests: [], stuck: 'b' });
  assert.deepEqual(await stuckAt('c'), { requests: [{ line: 'main', from: 'a', to: 'b', ids: ['b'] }], stuck: 'c' });
  assert.deepEqual((await stuckAt('s3')).requests, [{ line: 'main', from: 'a', to: 'c', ids: ['b', 'c'] }, { line: 'main.side-s4', from: null, to: 's2', ids: ['s1', 's2'] }]);
  assert.deepEqual((await stuckAt('m')).requests.map(({ to }) => to), ['c', 's3', 's4']);
  assert.equal(sideName('x'.repeat(100), 'e2195c3164b8'), 'side-e2195c3164');
});

test('each random history goes over by the rules of the page, whatever its merges and the size of a request', async () => {
  let [number, sides, stops] = [7, 0, 0];
  const next = (most: number): number => (number = (number * 48271) % 2147483647) % most;
  for (let round = 0; round < 2000; round++) {
    const history: Step[] = [{ id: 'n0', parents: [] }];
    for (let n = 1; n < 30; n++) {
      const parents = new Set([`n${Math.max(0, n - 1 - next(3))}`]);
      if (next(3) === 0) parents.add(`n${next(n)}`);
      history.push({ id: `n${n}`, parents: [...parents] });
    }
    const parentsOf = new Map(history.map(({ id, parents }) => [id, parents]));
    const upTo = (id: string, found = new Set<string>()): Set<string> => (found.has(id) ? found : (found.add(id), parentsOf.get(id)!.forEach((parent) => upTo(parent, found)), found));
    const all = upTo('n29');
    const from = next(2) === 0 ? null : [...all][next(all.size)]!;
    const there = from === null ? new Set<string>() : upTo(from);
    const lines = new Map<string, string>(from === null ? [] : [['main', from]]);
    const count = 1 + next(6);
    // In some rounds one of them is too large for every request.
    const large = next(4) === 0 ? `n${next(30)}` : null;
    const { requests, stuck } = await planRequests({
      line: 'main', from, to: 'n29', size: (id) => (id === large ? 100 : 1), most: { count, bytes: 99 },
      lacking: history.filter(({ id }) => all.has(id) && !there.has(id)),
      after: async (id, end) => upTo(id).has(end), endOf: () => null,
    });
    for (const { line, from: old, to, ids } of requests) {
      assert.equal(old, lines.get(line) ?? null);
      if (old !== null) assert.ok(upTo(to).has(old), 'the new end comes after the old one');
      assert.ok(ids.length <= count);
      for (const id of ids) {
        assert.ok(!there.has(id), 'nothing goes twice');
        assert.ok(parentsOf.get(id)!.every((parent) => there.has(parent)), 'a parent goes first');
        there.add(id);
      }
      assert.ok(there.has(to));
      assert.ok(ids.every((id) => upTo(to).has(id)), 'the new end leads back to all of them');
      lines.set(line, to);
      if (line !== 'main') sides++;
    }
    if (large !== null && all.has(large) && (from === null || !upTo(from).has(large))) {
      stops++;
      assert.equal(stuck, large);
      assert.ok(!there.has(large) && parentsOf.get(large)!.every((parent) => there.has(parent)), 'everything before it is there');
      continue;
    }
    assert.deepEqual([stuck, lines.get('main'), [...all].every((id) => there.has(id))], [null, 'n29', true]);
  }
  assert.ok(stops > 100, `${stops} rounds with one that is too large`);
  assert.ok(sides > 1000, `many of them need a line of their own, and not only ${sides}`);
});

