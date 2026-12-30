import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { addRemote, fetchFrom, pull, push, readEvents, rebuildEvents, removeRemote, resolveRef, startBranch, verify, type Store } from '../src/index.ts';
import { addMissing } from '../src/events.ts';
import { tryGit } from '../src/git/run.ts';
import { openDoor } from '../src/remote/ask.ts';
import { endsNow, fileOfLine, lineOfFile, writeEnd } from '../src/remote/ends.ts';
import { remember } from '../src/remote/remember.ts';
import { findRemote } from '../src/remote/servers.ts';
import { inTurn } from '../src/turn.ts';
import { folder, refusal } from './help.ts';
import { keyFile, smallServer, type SmallServer } from './small-server.ts';
import { key, longStore, own, quick, saveMany, storeAt } from './two-computers.ts';

const end = async (store: Store, line = 'main'): Promise<string | undefined> => (await endsNow(store, 'home', 'own')).get(line);

/** A server with five checkpoints on main, and a store that has fetched them. */
async function scene(): Promise<{ server: SmallServer; store: Store; ids: string[] }> {
  const server = await smallServer(key);
  const { store: writer, ids } = await longStore(server, 5);
  await push(writer, quick);
  const store = await storeAt(server);
  await fetchFrom(store, quick);
  return { server, store, ids };
}
/** The next list is the one that the server gave when main ended there. */
function late(server: SmallServer, old: string): void {
  let first = true;
  server.trouble = ({ path }) => {
    if (!first || !path.startsWith('?')) return null;
    first = false;
    return { do: 'change', body: (list) => ({ ...list, lines: [{ ...list.lines[0], end: old }] }) };
  };
}

test('a late answer does not move a remembered end back', async () => {
  const { server, store, ids } = await scene();
  late(server, ids[2]!);
  const found = await fetchFrom(store, quick);
  assert.deepEqual(found.lines, [{ line: 'main', end: ids[4], state: 'same' }]);
  assert.equal(await end(store), ids[4]);
  late(server, ids[2]!);
  assert.equal((await pull(store, quick)).checkpoint, ids[4]);
  // The same for the look with which a push begins.
  const more = await saveMany(store, 1);
  late(server, ids[2]!);
  assert.equal((await push(store, quick)).result, 'sent');
  assert.equal(await end(store), more[0]);
});

test('a line that went back at the server is believed when the server says it twice', async () => {
  const { server, store, ids } = await scene();
  own(server).lines.set('main', { end: ids[2]!, moved: '2026-03-02T16:00:00Z' });
  const asked = server.seen.length;
  assert.deepEqual((await fetchFrom(store, quick)).lines, [{ line: 'main', end: ids[2], state: 'moved' }]);
  assert.equal(server.seen.length - asked, 2);
  assert.equal(await end(store), ids[2]);
});

test('an end that another program wrote after the last look is not overwritten by an older one', async () => {
  const { store, ids } = await scene();
  const remote = findRemote(store);
  const door = openDoor(remote, 'own', quick.limits);
  await tryGit(store.dir, ['update-ref', '-d', 'refs/remotes/home/own/main']);
  let slow: Promise<unknown> = Promise.resolve();
  // It looks while nothing is remembered, and gets its turn when the other one is done.
  await inTurn(store, async () => {
    slow = remember(store, door, remote, 'own', [{ line: 'main', end: ids[1]! }]);
    await new Promise((resolve) => setTimeout(resolve, 300));
    writeEnd(store, { remote: 'home', whose: 'own', line: 'main' }, ids[4]!);
  });
  await slow;
  assert.equal(await end(store), ids[4]);
});

test('a server that is taken away during a fetch or a push leaves nothing behind', async () => {
  const server = await smallServer(key);
  const { store: writer } = await longStore(server, 5);
  await push(writer, quick);
  for (const [again, does] of [[false, fetchFrom], [true, fetchFrom], [false, push]] as const) {
    const store = await storeAt(server);
    await saveMany(store, does === push ? 1 : 0, 'mine', 'main');
    if (does === push) own(server, 'shared').lines.clear();
    const events = readEvents(store).length;
    let removed: Promise<void> | null = null;
    server.trouble = ({ path, method }) => {
      if (removed === null && (path.includes('/files') || method === 'POST')) {
        removed = removeRemote(store, 'home').then(() => void (again && addRemote(store, 'home', 'https://checkpoints.example/other', keyFile(folder(), key))));
        // The answer comes when the server is gone.
        return { do: 'late', until: removed };
      }
      return null;
    };
    const { code, message } = await refusal(does(store, { ...quick, shared: does === push }));
    assert.deepEqual([code, message], ['REMOTE', 'The server "home" was taken away in the meantime, so nothing of it is remembered.']);
    assert.equal((await tryGit(store.dir, ['for-each-ref', 'refs/remotes/'])).out.toString(), '');
    assert.equal(existsSync(join(store.dir, 'refs/remotes/home')), false);
    assert.equal(readEvents(store).length, events);
    assert.equal((await verify(store)).ok, true);
  }
});

test('a server is forgotten also when git has packed its references', async () => {
  const { store, ids } = await scene();
  await pull(store, quick);
  await startBranch(store, 'mail');
  await tryGit(store.dir, ['pack-refs', '--all']);
  assert.match(readFileSync(join(store.dir, 'packed-refs'), 'utf8'), /refs\/remotes\/home\/own\/main/);
  assert.equal(await resolveRef(store, 'home:main'), ids[4]);
  await removeRemote(store, 'home');
  assert.doesNotMatch(readFileSync(join(store.dir, 'packed-refs'), 'utf8'), /remotes/);
  assert.equal(existsSync(join(store.dir, 'refs/remotes/home')), false);
  assert.match((await refusal(resolveRef(store, 'home:main'))).message, /^Nothing is known here of home:main/);
  // The branches stay.
  assert.deepEqual([await resolveRef(store, 'main'), await resolveRef(store, 'mail')], [ids[4], ids[4]]);
});

test('two lines that differ only in capitals have two names on every disk', async () => {
  const server = await smallServer(key);
  const { store: writer, ids } = await longStore(server, 3);
  await push(writer, quick);
  const lines = { Main: ids[1]!, MAIN: ids[0]!, 'mail/Main': ids[1]!, 'Mail/main': ids[2]! };
  for (const [name, id] of Object.entries(lines)) own(server).lines.set(name, { end: id, moved: '2026-03-02T16:00:00Z' });
  const store = await storeAt(server);
  await fetchFrom(store, quick);
  // On a disk that does not tell capitals apart, two names that are the same in small letters are one file.
  const files = readdirSync(join(store.dir, 'refs/remotes/home/own'));
  assert.equal(new Set(files.map((file) => file.toLowerCase())).size, 5);
  assert.deepEqual(await endsNow(store, 'home', 'own'), new Map(Object.entries({ ...lines, main: ids[2]! }).toSorted(([a], [b]) => (fileOfLine(a) < fileOfLine(b) ? -1 : 1))));
  for (const [name, id] of Object.entries({ ...lines, main: ids[2]! })) {
    assert.equal(await resolveRef(store, `home:${name}`), id);
    assert.equal(lineOfFile(fileOfLine(name)), name);
  }
  assert.equal(fileOfLine('main'), 'main');
  assert.ok(fileOfLine('A'.repeat(100)).length < 255);
  // Asked again, nothing has moved.
  assert.ok((await fetchFrom(store, quick)).lines.every(({ state }) => state === 'same'));
});

test('two that remember the same at the same moment write each event once', async () => {
  const { store, ids } = await scene();
  writeFileSync(join(store.dir, 'events.jsonl'), '');
  await tryGit(store.dir, ['update-ref', '-d', 'refs/remotes/home/own/main']);
  const remote = findRemote(store);
  let both: Promise<unknown> = Promise.resolve();
  // Both have looked what is missing before the first one gets its turn.
  await inTurn(store, async () => {
    both = Promise.all([1, 2].map(() => remember(store, openDoor(remote, 'own', quick.limits), remote, 'own', [{ line: 'main', end: ids[4]! }])));
    await new Promise((resolve) => setTimeout(resolve, 300));
  });
  await both;
  assert.deepEqual(readEvents(store).map(({ id }) => id), ids.map((id) => `${id}:saved`));
});

test('events that are built anew do not lose what a fetch wrote in the meantime', async () => {
  const { store, ids } = await scene();
  const events = readEvents(store);
  assert.equal(events.length, 5);
  // As it was before the fetch: the checkpoints are here, and neither an event nor an end.
  writeFileSync(join(store.dir, 'events.jsonl'), '');
  await tryGit(store.dir, ['update-ref', '-d', 'refs/remotes/home/own/main']);
  let building: Promise<number> = Promise.resolve(0);
  await inTurn(store, async () => {
    // It goes through the history while the fetch has the turn, and does not see what comes with it.
    building = rebuildEvents(store);
    await new Promise((resolve) => setTimeout(resolve, 300));
    addMissing(store, events);
    writeEnd(store, { remote: 'home', whose: 'own', line: 'main' }, ids[4]!);
  });
  assert.equal(await building, 5);
  assert.deepEqual(readEvents(store).map(({ id }) => id).toSorted(), events.map(({ id }) => id).toSorted());
});
