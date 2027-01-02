import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { addRemote, fetchFrom, pull, push, readEvents, rebuildEvents, removeRemote, resolveRef, startBranch, verify, type Store } from '../src/index.ts';
import { addMissing } from '../src/events.ts';
import { comesAfter, goOn } from '../src/git/refs.ts';
import { gitText, tryGit } from '../src/git/run.ts';
import { openDoor } from '../src/remote/ask.ts';
import { endsNow, fileOfLine, lineOfFile, writeEnd } from '../src/remote/ends.ts';
import { remember } from '../src/remote/remember.ts';
import { findRemote } from '../src/remote/servers.ts';
import { behindTheTurn, cliFile, folder, newStore, refusal, run } from './help.ts';
import { keyFile, smallServer, type SmallServer } from './small-server.ts';
import { key, longStore, makeChain, own, putOnLine, quick, remake, saveMany, storeAt } from './two-computers.ts';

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
  // It looks while nothing is remembered, and gets its turn when the other one is done.
  await behindTheTurn(store, [() => remember(store, door, remote, 'own', [{ line: 'main', end: ids[1]! }])], () => void writeEnd(store, { remote: 'home', whose: 'own', line: 'main' }, ids[4]!));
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

test('whether lines go on is found in one look, and is the same as git says for each', async () => {
  const store = await newStore();
  // Roots, long rows and merges of up to three, always the same ones.
  let seed = 7;
  const any = (most: number): number => (seed = (seed * 48_271) % 2_147_483_647) % most;
  const nodes = Array.from({ length: 80 }, (_, n) => (n === 0 || any(12) === 0 ? [] : [...new Set([n - 1 - any(Math.min(n, 3)), ...(any(3) === 0 ? [any(n), any(n)] : [])])]));
  const tree = '4b825dc642cb6eb9a060e54bf8d69288fbee4904';
  await tryGit(store.dir, ['hash-object', '-t', 'tree', '-w', '--stdin'], '');
  const ids: string[] = [];
  for (const [n, parents] of nodes.entries()) {
    const head = `tree ${tree}\n${parents.map((one) => `parent ${ids[one]}\n`).join('')}author a <a@a> ${n} +0000\ncommitter a <a@a> ${n} +0000\n\n${n}\n`;
    ids.push(await gitText(store.dir, ['hash-object', '-t', 'commit', '-w', '--stdin'], head));
  }
  const pairs = Array.from({ length: 150 }, () => ({ end: ids[any(80)]!, old: ids[any(80)]! }));
  pairs.push({ end: ids[3]!, old: ids[3]! });
  const each = await Promise.all(pairs.map(({ end, old }) => comesAfter(store, end, old)));
  assert.ok(each.filter(Boolean).length > 30 && each.filter((one) => !one).length > 30);
  assert.deepEqual(await goOn(store, pairs), each);
  assert.deepEqual([await goOn(store, []), await goOn(store, pairs.slice(0, 1))], [[], each.slice(0, 1)]);
});

test('a fetch on which many known lines go on starts git as often as with few', { skip: process.platform === 'win32' }, async () => {
  const place = folder();
  const real = (await run('sh', ['-c', 'command -v git'])).out.trim();
  writeFileSync(join(place, 'git'), `#!/bin/sh\necho x >> '${place}/calls'\nexec '${real}' "$@"\n`, { mode: 0o755 });
  const callsWith = async (count: number, each = false): Promise<number> => {
    const server = await smallServer(key);
    const chain = makeChain(2);
    putOnLine(server, 'main', chain);
    const ends = Array.from({ length: count }, (_, n) => (each ? remake(chain[1]!, { 'state.md': `Line ${n}.\n` }) : chain[1]!));
    for (let n = 0; n < count; n++) own(server).lines.set(`l${n}`, { end: chain[0]!.id, moved: '' });
    const store = await storeAt(server);
    await fetchFrom(store, quick);
    ends.forEach((one, n) => putOnLine(server, `l${n}`, [one]));
    writeFileSync(join(place, 'calls'), '');
    const { out } = await run(process.execPath, [cliFile, 'fetch', '--json', '--store', store.dir], { env: { PATH: `${place}:${process.env['PATH']}` } });
    assert.equal(JSON.parse(out).lines.filter(({ state }: { state: string }) => state === 'moved').length, count);
    return readFileSync(join(place, 'calls'), 'utf8').length / 2;
  };
  assert.equal(await callsWith(40), await callsWith(2));
  // Where each one brings a checkpoint, git reads what was there before once for each six, with one look at the sizes.
  const [few, more] = [await callsWith(6, true), await callsWith(42, true)];
  assert.ok(more - few <= 2 * 6, `${few} ${more}`);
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
  // Both have looked what is missing before the first one gets its turn.
  const one = (): Promise<unknown> => remember(store, openDoor(remote, 'own', quick.limits), remote, 'own', [{ line: 'main', end: ids[4]! }]);
  await behindTheTurn(store, [one, one]);
  assert.deepEqual(readEvents(store).map(({ id }) => id), ids.map((id) => `${id}:saved`));
});

test('events that are built anew do not lose what a fetch wrote in the meantime', async () => {
  const { store, ids } = await scene();
  const events = readEvents(store);
  assert.equal(events.length, 5);
  // As it was before the fetch: the checkpoints are here, and neither an event nor an end.
  writeFileSync(join(store.dir, 'events.jsonl'), '');
  await tryGit(store.dir, ['update-ref', '-d', 'refs/remotes/home/own/main']);
  // It has gone through the history while the fetch has the turn, and did not see what comes with it.
  const [built] = await behindTheTurn(store, [() => rebuildEvents(store)], () => {
    addMissing(store, events);
    writeEnd(store, { remote: 'home', whose: 'own', line: 'main' }, ids[4]!);
  });
  assert.equal(built, 5);
  assert.deepEqual(readEvents(store).map(({ id }) => id).toSorted(), events.map(({ id }) => id).toSorted());
});
