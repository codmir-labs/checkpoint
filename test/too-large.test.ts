import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import { addRemote, push, save, verify, type DraftItem } from '../src/index.ts';
import { cli, draft, folder, newStore, refusal } from './help.ts';
import { keyFile, smallServer } from './small-server.ts';
import { endAt, key, own, quick, saveMany, storeAt, tip } from './two-computers.ts';

const words = 'It lies in the back room and has to be counted once more. ';
/** Tasks of about two thousand letters each, so that some thousands of them are more than 4 MB. */
const tasks = (from: number, to: number, status: 'open' | 'done' = 'open'): DraftItem[] =>
  Array.from({ length: to - from }, (_, n) => ({ id: `task:part-${from + n}`, text: `Count part ${from + n}. ${words.repeat(7)}`.trim(), quote: words.repeat(17).trim(), who: 'builder', status }));

test('a checkpoint of more than 4 MB is named when it is written and when it stops a push, and the way around it works', async () => {
  const server = await smallServer(key);
  const store = await storeAt(server);
  const at = ['--store', store.dir];
  const first = await save(store, draft('Most parts', tasks(0, 2000)));
  const input = JSON.stringify(draft('All parts', tasks(2000, 3200)));
  const saved = await cli(['save', '--changes', ...at], { input });
  const id = (await tip(store))!.slice(0, 10);
  const way = `This way goes on: \`checkpoint branch small ${id}~1\` starts a branch before it. Save there with \`--changes --branch small\`, and end the items that nobody needs any more. Then \`checkpoint push --branch small\`.`;
  const [, size] = /\nIt takes (\d\.\d MB), and a server takes at most 4 MB at once, so `checkpoint push` can send neither it nor what comes after it\. (.+)\n$/.exec(saved.out) ?? [];
  assert.ok(size !== undefined && saved.out.endsWith(`${way}\n`), saved.out);
  await saveMany(store, 1, 'after');

  const pushed = await cli(['push', ...at]);
  assert.equal(pushed.code, 1);
  assert.equal(pushed.err, `The checkpoint ${id} "All parts" takes ${size}, and the server takes at most 4 MB at once. So it stays here, with all that comes after it. Everything before it is on the server. ${way}\n`);
  assert.deepEqual([endAt(server), own(server).all.size], [first.id, 1]);
  // Again it is the same, and nothing goes twice.
  assert.equal((await cli(['push', ...at])).err, pushed.err);
  assert.equal(server.pushes().length, 1);

  // The commands as they stand in the sentence.
  const [branch, flags, send] = [...pushed.err.matchAll(/`(?:checkpoint )?([^`]+)`/g)].map(([, command]) => command!.split(' '));
  assert.equal((await cli([...branch!, ...at])).code, 0);
  const less = await cli(['save', ...flags!, ...at], { input: JSON.stringify(draft('Only what is needed', tasks(0, 1500, 'done'))) });
  assert.deepEqual([less.code, less.out.includes('It takes')], [0, false]);
  assert.equal((await cli([...send!, ...at])).code, 0);
  assert.equal(endAt(server, 'small'), await tip(store, 'small'));
  assert.equal((await verify(store)).ok, true);
});

test('when the first one of all is too large, a new store is the way', async () => {
  const server = await smallServer(key);
  server.most.bytes = 30_000;
  const store = await storeAt(server);
  await save(store, draft('Too much', tasks(0, 40)));
  const { message } = await refusal(push(store, quick));
  assert.match(message, /^The checkpoint [0-9a-f]{10} "Too much" takes \d+ KB, and the server takes at most 30 KB at once\. So it stays here, with all that comes after it\. This way goes on: `checkpoint init <folder>` makes a new store\./);
  assert.equal(own(server).all.size, 0);
  const next = join(folder(), 'new');
  assert.equal((await cli(['init', next])).code, 0);
  assert.equal((await cli(['remote', 'add', 'home', server.address, '--key-file', keyFile(folder(), key), '--store', next])).code, 0);
  assert.equal((await cli(['save', '--store', next], { input: JSON.stringify(draft('Less', tasks(0, 3))) })).code, 0);
  assert.equal((await cli(['push', '--store', next])).code, 0);
  assert.equal(own(server).all.size, 1);
});

test('without a server nobody hears of its limit, and a broken file of a server stops no save', async () => {
  const input = JSON.stringify(draft('All parts', tasks(0, 2600)));
  const alone = await newStore();
  const quiet = await cli(['save', '--store', alone.dir], { input });
  assert.deepEqual([quiet.code, /server/.test(quiet.out)], [0, false]);
  const store = await storeAt(await smallServer(key));
  const { writeFileSync } = await import('node:fs');
  writeFileSync(join(store.dir, 'servers/home.json'), 'broken');
  const told = await cli(['save', '--json', '--store', store.dir], { input });
  assert.equal(told.code, 0);
  assert.equal(JSON.parse(told.out).too_large_to_push.most, 4 * 1024 * 1024);
  assert.ok(JSON.parse(told.out).too_large_to_push.bytes > 4 * 1024 * 1024);
  assert.throws(() => addRemote(store, 'home', 'https://checkpoints.example/a', keyFile(folder(), key)), /already/);
});
