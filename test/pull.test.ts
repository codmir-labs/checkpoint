import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fetchFrom, log, merge, pull, push, readEvents, rebuildEvents, removeRemote, resolveRef, save, show, startBranch, unread, verify } from '../src/index.ts';
import { cli, draft, refusal, task } from './help.ts';
import { smallServer, type SmallServer } from './small-server.ts';
import { endAt, key, longStore, own, quick, saveMany, storeAt, tip } from './two-computers.ts';

/** From now on the first two that ask for the list get their answer when both have asked, and so before one of them pushes. */
function bothAsk(server: SmallServer): void {
  let [asked, go] = [0, (): void => {}];
  const both = new Promise<void>((resolve) => (go = resolve));
  server.trouble = ({ path, method }) => {
    if (method !== 'GET' || !path.startsWith('?') || asked === 2) return null;
    if (++asked === 2) go();
    return { do: 'late', until: both };
  };
}

test('two computers push to one line at the same moment: none is lost, and the second one hears what to do', async () => {
  const server = await smallServer(key);
  const [a, b] = [await storeAt(server), await storeAt(server)];
  await saveMany(a, 1, 'root');
  await push(a, quick);
  await pull(b, quick);
  await saveMany(a, 3, 'a');
  await saveMany(b, 3, 'b');
  const before = server.pushes().length;
  bothAsk(server);
  const [one, two] = await Promise.all([push(a, quick), push(b, quick)]);
  // Each has sent what it has, so the server and not the list kept the second one from it.
  assert.equal(server.pushes().length - before, 2);
  assert.deepEqual([one.result, two.result].toSorted(), ['behind', 'sent']);
  const [late, first] = one.result === 'behind' ? [a, b] : [b, a];
  const heard = await cli(['push', '--store', late.dir]);
  assert.deepEqual(heard, { code: 1, out: '', err: 'The server has something newer on main: `checkpoint pull home` comes first.\n' });
  const pulled = await cli(['pull', '--store', late.dir]);
  assert.deepEqual([pulled.code, pulled.out, pulled.err], [1, '', 'Both sides went on: 3 checkpoints of main came from home, and 3 are only here. `checkpoint merge home:main` brings them together.\n']);
  assert.equal((await cli(['merge', 'home:main', '--store', late.dir])).code, 0);
  assert.equal((await push(late, quick)).checkpoints, 4);
  assert.equal((await pull(first, quick)).result, 'moved');
  assert.equal(await tip(first), await tip(late));
  assert.equal(own(server).all.size, 8);
});

test('one computer that pushes twice at the same moment is not told to pull', async () => {
  const server = await smallServer(key);
  const { store } = await longStore(server, 120);
  bothAsk(server);
  const both = await Promise.all([push(store, quick), push(store, quick)]);
  assert.ok(both.every(({ result }) => result === 'sent'), JSON.stringify(both));
  assert.equal(endAt(server), await tip(store));
});


test('pull moves the own branch only when nothing is lost, and says what is so', async () => {
  const server = await smallServer(key);
  const [a, b] = [await storeAt(server), await storeAt(server)];
  const at = ['--store', b.dir];
  assert.deepEqual(await cli(['pull', ...at]), { code: 0, out: 'home has no line main yet.\n', err: '' });
  assert.deepEqual(await cli(['fetch', ...at]), { code: 0, out: 'home has no checkpoint yet.\n', err: '' });
  const [, second] = await saveMany(a, 2);
  await push(a, quick);
  assert.deepEqual(await cli(['fetch', ...at]), { code: 0, out: `2 checkpoints came from home.\n${second!.slice(0, 10)}  home:main\n`, err: '' });
  // A fetch moves no branch.
  assert.equal(await tip(b), undefined);
  assert.equal((await cli(['branch', ...at])).out, '');
  assert.match((await cli(['log', 'home:main', ...at])).out, /step 2/);
  assert.deepEqual(await cli(['pull', 'home', ...at]), { code: 0, out: `2 new checkpoints on main. It stands at ${second!.slice(0, 10)} now.\n`, err: '' });
  assert.equal((await cli(['pull', ...at])).out, 'main is as home has it.\n');
  await saveMany(b, 1, 'more');
  assert.equal((await cli(['pull', ...at])).out, 'There is nothing new for main. home lacks 1 checkpoint of it: `checkpoint push home` sends it.\n');
  const data = JSON.parse((await cli(['pull', '--json', ...at])).out);
  assert.deepEqual([data.result, data.only_here, data.other, data.fetched.checkpoints], ['ahead', 1, 'home:main', 0]);
  assert.deepEqual((await cli(['pull', '--branch', 'a:b', ...at])).code, 1);
});

test('a name of a server cannot be one of a branch, and reads like one', async () => {
  const server = await smallServer(key);
  const [a, b] = [await storeAt(server), await storeAt(server)];
  const [first, second] = await saveMany(a, 2);
  await startBranch(a, 'mail/plain');
  const [mail] = await saveMany(a, 1, 'mail', 'mail/plain');
  await push(a, quick);
  await push(a, { ...quick, branch: 'mail/plain' });
  await push(a, { ...quick, shared: true });
  // Two computers can bring the lines "mail" and "mail/plain" to one server. A store could not have both.
  own(server).lines.set('mail', { end: first!, moved: '' });
  await fetchFrom(b, quick);
  await fetchFrom(b, { ...quick, shared: true });
  for (const [name, id] of [['home:main', second], ['home:main~1', first], ['home:mail/plain', mail], ['home:mail', first], ['home:shared:main', second]]) assert.equal(await resolveRef(b, name!), id, name);
  for (const name of ['home:main', 'home:shared:main']) assert.equal((await refusal(startBranch(b, name, { from: 'home:main' }))).code, 'FORM');
  assert.equal((await refusal(resolveRef(b, 'home:other'))).message, 'Nothing is known here of home:other. `checkpoint fetch home` brings what the server has.');
  assert.equal((await refusal(resolveRef(b, 'home:shared:mail'))).message, 'Nothing is known here of home:shared:mail. `checkpoint fetch home --shared` brings what the server has.');
  // A branch of the server becomes one here, by its name or with pull.
  assert.equal((await startBranch(b, 'post', { from: 'home:mail/plain' })).id, mail);
  assert.equal((await pull(b, { ...quick, branch: 'mail/plain' })).result, 'moved');
  assert.equal(await tip(b, 'mail/plain'), mail);
  await removeRemote(b, 'home');
  assert.equal((await refusal(resolveRef(b, 'home:main'))).code, 'NOT_FOUND');
  assert.equal((await verify(b)).ok, true);
});

test('both sides changed one item: the merge with the name of the server says so and settles it', async () => {
  const server = await smallServer(key);
  const [a, b] = [await storeAt(server), await storeAt(server)];
  await save(a, draft('Root', [task('tea', 'Buy tea.')]), { changes: true });
  await push(a, quick);
  await pull(b, quick);
  await save(a, draft('A', [task('tea', 'Buy green tea.')]), { changes: true });
  await save(b, draft('B', [task('tea', 'Buy black tea.')]), { changes: true });
  await push(a, quick);
  assert.equal((await pull(b, quick)).result, 'apart');
  assert.equal((await merge(b, 'home:main')).result, 'conflicts');
  assert.equal((await cli(['merge', 'home:main', '--take', 'theirs:task:tea', '--store', b.dir])).code, 0);
  const { items, envelope, state } = await show(b);
  assert.deepEqual([items[0]!.text, envelope.title], ['Buy green tea.', 'Merge what others saved on main']);
  assert.match(state, /^B\.[^]*From the branch main:\n\nA\./);
  assert.equal((await push(b, quick)).result, 'sent');
  assert.equal((await pull(a, quick)).result, 'moved');
});

test('after a pull, a merge that only brings two computers together is none to read', async () => {
  const server = await smallServer(key);
  const [a, b] = [await storeAt(server), await storeAt(server)];
  await saveMany(a, 1, 'root');
  await push(a, quick);
  await pull(b, quick);
  await saveMany(a, 1, 'a');
  await push(a, quick);
  await saveMany(b, 1, 'b');
  assert.equal((await pull(b, quick)).result, 'apart');
  assert.equal((await merge(b, 'home:main')).result, 'merged');
  assert.equal((await show(b)).envelope.title, 'Merge what others saved on main');
  const { checkpoints, empty_merges, text } = await unread(b);
  assert.deepEqual([checkpoints.map(({ title }) => title).toSorted(), empty_merges], [['a 1', 'b 1', 'root 1'], 1]);
  assert.doesNotMatch(text, /what others saved/);
});

test('one that a person gave a title which looks almost the same is there to read', async () => {
  const server = await smallServer(key);
  const [a, b] = [await storeAt(server), await storeAt(server)];
  await saveMany(a, 1, 'root');
  await push(a, quick);
  await pull(b, quick);
  await saveMany(a, 1, 'a');
  await push(a, quick);
  await saveMany(b, 1, 'b');
  await pull(b, quick);
  await merge(b, 'home:main', { title: 'Merge what others saved on Monday' });
  const { checkpoints, empty_merges } = await unread(b);
  assert.deepEqual([checkpoints.map(({ title }) => title).includes('Merge what others saved on Monday'), empty_merges], [true, 0]);
});

test('a save between fetch and the move of the branch is not lost', async () => {
  const server = await smallServer(key);
  const [a, b] = [await storeAt(server), await storeAt(server)];
  await saveMany(a, 3);
  await push(a, quick);
  let ids: string[] = [];
  // The save comes while the checkpoints are on their way.
  server.trouble = ({ path }) => {
    if (path.includes('/files') && ids.length === 0) ids = ['on its way'], void saveMany(b, 1, 'mine').then((made) => (ids = made));
    return null;
  };
  const pulled = await pull(b, quick);
  while (ids[0] === 'on its way') await new Promise((resolve) => setTimeout(resolve, 5));
  assert.ok((await log(b)).some(({ id }) => id === ids[0]) || pulled.result === 'moved');
  server.trouble = () => null;
  if ((await pull(b, quick)).result === 'apart') assert.equal((await merge(b, 'home:main')).result, 'merged');
  assert.ok((await log(b)).some(({ id }) => id === ids[0]));
  assert.equal((await verify(b)).ok, true);
});

test('what comes in has its events here, and each one only once', async () => {
  const server = await smallServer(key);
  const [a, b] = [await storeAt(server), await storeAt(server)];
  const ids = await saveMany(a, 2);
  await push(a, quick);
  await fetchFrom(b, quick);
  await pull(b, quick);
  assert.deepEqual(readEvents(b).map(({ id }) => id), ids.map((id) => `${id}:saved`));
  assert.equal(await rebuildEvents(b), 2);
});

test('two computers that each began by themselves come together', async () => {
  const server = await smallServer(key);
  const [a, b] = [await storeAt(server), await storeAt(server)];
  await saveMany(a, 2, 'a');
  await saveMany(b, 2, 'b');
  await push(a, quick);
  assert.equal((await push(b, quick)).result, 'behind');
  assert.equal((await pull(b, quick)).result, 'apart');
  assert.equal((await cli(['merge', 'home:main', '--store', b.dir])).code, 0);
  assert.equal((await push(b, quick)).checkpoints, 3);
  assert.equal((await pull(a, quick)).result, 'moved');
  assert.deepEqual((await show(a)).items.map(({ id }) => id), ['task:a-1', 'task:a-2', 'task:b-1', 'task:b-2']);
  assert.deepEqual((await verify(a)).problems, []);
});
