import assert from 'node:assert/strict';
import { test } from 'node:test';

// A few rounds of `test/at-once.mjs`, which says what happens in one.
const harness = new URL('../../test/at-once.mjs', import.meta.url).href;

for (const how of ['fetch', 'save', 'rebuild']) {
  test(`a fetch beside ${how} writes each event once and leaves none out`, async () => {
    const { atOnce } = (await import(harness)) as { atOnce(how: string, rounds: number): Promise<object> };
    assert.deepEqual(await atOnce(how, 6), { rounds: 6, twice: 0, missing: 0 });
  });
}
