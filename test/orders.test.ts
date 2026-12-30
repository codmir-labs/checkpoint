import assert from 'node:assert/strict';
import { test } from 'node:test';
import { everyOrder, type Files } from './orders.ts';

const lock = (more: object = {}): string => JSON.stringify({ id: '11111111-1111-4111-8111-111111111111', host: '0123456789abcdef', pid: 7, start: '1-0123456789abcdef', empty: true, ...more });
const HEAD = 'ref: refs/heads/main\n';
const RULES = '{\n  "rules": []\n}\n';

const starts: Record<string, Files | null> = {
  'no folder': null,
  'an init of today was killed in the middle': { 'rules.json': RULES, 'objects/info/': '', 'init.new.22222222-2222-4222-8222-222222222222/HEAD': HEAD },
  '0.1.3 was killed while it wrote store.json': { 'init.lock': lock(), HEAD, config: '[core]\n\tbare = true\n', 'objects/pack/': '', 'refs/heads/': '', 'rules.json': '', '.gitignore': '', 'events.jsonl': '', 'store.json': '' },
  // git makes a lock with this name in a made store too, for a moment.
  '0.1.3 was killed together with its git': { 'init.lock': lock(), 'HEAD.lock': '', 'refs/': '' },
  'the same, and git was trying out links': { 'init.lock': lock(), tAb3dE9: '->testing' },
  '0.1.2 was killed while it wrote its lock, and 0.1.3 while it took it over': { 'init.lock': '{"id":"11', 'init.lock.cut': lock({ empty: false }) },
};

// Every start takes some seconds, so `npm test` takes the first one, with hard links and without, and `npm run test:orders` all of them.
// `ORDERS=2/5` takes the second of five parts, so that several can run side by side.
const all = Object.entries(starts).flatMap(([what, files]) => [true, false].map((links) => ({ what: `${what}${links ? '' : ', without hard links'}`, files, links })));
const [part, parts] = (process.env['ORDERS'] ?? '').split('/').map(Number);
for (const [index, { what, files, links }] of all.entries()) {
  if (part && parts ? index % parts !== part - 1 : index > 1) continue;
  test(`every order of two, each killed at each step: ${what}`, async (context) => {
    const { states, thirdFound, thirdMade } = await everyOrder({ files, links });
    context.diagnostic(`${states} states`);
    // Both kinds of end are really there.
    assert.ok(thirdFound > 0 && thirdMade > 0);
  });
}
