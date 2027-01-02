import assert from 'node:assert/strict';
import fs, { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as wait } from 'node:timers/promises';
import { addRemote, branches, brief, fetchFrom, initStore, push, readEvents, rebuildEvents, removeRemote, save, seen, startBranch, verify, type Store } from '../src/index.ts';
import { clearHalfFiles } from '../src/git/pack.ts';
import { inTurn } from '../src/turn.ts';
import { at, draft, folder, newStore, refusal, run, task } from './help.ts';
import { keyFile, smallServer } from './small-server.ts';
import { endAt, key, quick, saveMany, storeAt } from './two-computers.ts';

// What a command says and leaves when the disk takes one of its writes and not the next one.

type Write = 'writeFileSync' | 'appendFileSync' | 'mkdirSync' | 'renameSync' | 'copyFileSync' | 'writeSync' | 'utimesSync' | 'rmSync';

/** From the first write of this kind on whose place fits, or behind so many of them, all of `later` fail as well. So a disk gets full, or becomes one that is only read. */
async function failing<T>(first: Write, place: RegExp, later: Write[], work: () => T | Promise<T>, code = 'ENOSPC', behind = 0): Promise<T> {
  const all = [...new Set([first, ...later])];
  const real = Object.fromEntries(all.map((name) => [name, fs[name]]));
  let begun = false;
  for (const name of all) {
    (fs as any)[name] = (...args: unknown[]) => {
      // A rename goes to its second name, and a write into an open file has a number in the place of one.
      const to = String(args[name === 'renameSync' || name === 'copyFileSync' ? 1 : 0]);
      if (name === first && place.test(to) && behind-- <= 0) begun = true;
      if (begun && (name !== 'rmSync' || existsSync(to))) {
        // What fits is written, and then it ends.
        if (name === 'writeFileSync') (real[name] as typeof writeFileSync)(to, String(args[1]).slice(0, 5), args[2] as object);
        throw Object.assign(new Error('made up'), { code });
      }
      return (real[name] as (...all: unknown[]) => unknown)(...args);
    };
  }
  syncBuiltinESMExports();
  try {
    return await work();
  } finally {
    Object.assign(fs, real);
    syncBuiltinESMExports();
  }
}

async function one(): Promise<Store> {
  const store = await newStore();
  await save(store, draft('First', [task('a')]));
  return store;
}
const names = (store: Store): string[] => readdirSync(store.dir).toSorted();
/** Takes the turn of a command that could not give it back, or the next one waits some seconds for it. */
const free = (store: Store): void => rmSync(join(store.dir, 'events.writing'), { force: true });
const events = (store: Store): string => readFileSync(join(store.dir, 'events.jsonl'), 'utf8');

test('a branch whose event cannot be written is there, and that is said', async () => {
  const store = await one();
  const id = (await branches(store))[0]!.id;
  const message = `The branch side is started at ${id.slice(0, 10)}, and you can save on it. Only its event could not be written, and \`checkpoint events --rebuild\` does not add that one.`;
  assert.deepEqual(await refusal(failing('appendFileSync', /events\.jsonl$/, [], () => startBranch(store, 'side'))), { code: 'STORE', message });
  assert.deepEqual((await branches(store)).map(({ name }) => name), ['main', 'side']);
  await save(store, draft('Second', [task('b')]), { changes: true, branch: 'side' });
  await rebuildEvents(store);
  assert.deepEqual(readEvents(store).map(({ type }) => type), ['checkpoint.saved', 'checkpoint.saved']);
});

test('a brief for somebody whose event cannot be written says how to get it without one', async () => {
  const store = await one();
  const message = 'The event of this handover could not be written into the store, so there is no brief. Without --for it needs no event.';
  assert.deepEqual(await refusal(failing('appendFileSync', /events\.jsonl$/, [], () => brief(store, { for: 'reviewer' }), 'EROFS')), { code: 'STORE', message });
  assert.match((await failing('appendFileSync', /events\.jsonl$/, [], () => brief(store))).text, /Do a\./);
});

test('events that cannot be built anew stay as they were, and nothing is left beside them', async () => {
  const store = await one();
  const [files, before] = [names(store), events(store)];
  const message = 'The events could not be built anew, and "events.jsonl" is as it was. Look at the rights of the store and at the room on the disk.';
  for (const first of ['writeFileSync', 'renameSync'] as const) {
    assert.deepEqual(await refusal(failing(first, /events\.jsonl/, [], () => rebuildEvents(store))), { code: 'STORE', message });
    assert.deepEqual([names(store), events(store)], [files, before]);
  }
  // Also when another one took the turn over, which says more.
  const write = fs.writeFileSync;
  fs.writeFileSync = ((...args: Parameters<typeof write>) => {
    write(...args);
    if (/events\.jsonl\./.test(String(args[0]))) write(join(store.dir, 'events.writing'), 'another one');
  }) as typeof write;
  syncBuiltinESMExports();
  try {
    assert.equal((await refusal(rebuildEvents(store))).code, 'BUSY');
  } finally {
    fs.writeFileSync = write;
    syncBuiltinESMExports();
  }
  assert.deepEqual(names(store), [...files, 'events.writing'].toSorted());
});

test('a server that cannot be written down is named so at each step', async () => {
  const store = await one();
  const file = keyFile(folder(), key);
  const add = () => addRemote(store, 'home', 'https://example.com/shop', file);
  const wanted = { code: 'STORE', message: 'The server could not be written into the store.' };
  assert.deepEqual(await refusal(failing('mkdirSync', /servers$/, [], add)), wanted);
  assert.deepEqual(await refusal(failing('writeSync', /./, ['rmSync'], add, 'EROFS')), wanted);
  rmSync(join(store.dir, 'servers'), { recursive: true });
  writeFileSync(join(store.dir, 'servers'), '');
  assert.deepEqual(await refusal(add), wanted);
});

test('when what was begun cannot be taken away either, the first reason is the one to hear', async () => {
  const store = await one();
  const go = (first: Write, place: RegExp, work: () => unknown, behind = 0): Promise<{ code: string; message: string }> => refusal(failing(first, place, ['writeFileSync', 'renameSync', 'rmSync', 'utimesSync'], work, 'EROFS', behind));
  const readOnly = 'The store cannot be written to. Look at the rights of its folder and at the room on the disk.';
  assert.equal((await go('renameSync', /reader\.json$/, () => seen(store))).message, 'reader.json could not be written into the store, so nothing was changed.');
  const record = [{ n: 1, time: at(1), kind: 'said', text: 'We begin.' }];
  assert.equal((await go('copyFileSync', /records/, () => save(store, draft('Second'), { changes: true, record }))).message, 'The record could not be written into the store, so nothing was saved.');
  // The lock: while it is made, while a dead one is taken over, and while it is held.
  assert.equal((await go('writeFileSync', /events\.writing$/, () => inTurn(store, async () => {}), 1)).message, readOnly);
  assert.equal((await go('renameSync', /events\.writing$/, () => inTurn(store, async () => {}, 200))).message, readOnly);
  free(store);
  const held = async (still: () => void): Promise<void> => {
    await wait(100);
    still();
  };
  assert.equal((await go('utimesSync', /events\.writing$/, () => inTurn(store, held, 200))).message, readOnly);
  assert.equal((await verify(store)).ok, true);
});

test('what a checkpoint lacks is said, and the one thing does not take the other with it', async () => {
  const record = [{ n: 1, time: at(1), kind: 'said', text: 'We begin.' }];
  const first = draft('First', [task('a')], { recorded: at(2) });
  const how = { record, seal: false };
  const { id } = await save(await newStore(), first, how);
  // Somebody saves the same draft in the same second: their record lies there, and the branch is moved here.
  const same = async (): Promise<Store> => {
    const store = await newStore();
    mkdirSync(join(store.dir, 'records'));
    writeFileSync(join(store.dir, 'records', `${id}.jsonl`), '');
    return store;
  };
  const saved = `The checkpoint ${id} is saved, but `;
  const noEvent = 'its event could not be written. `checkpoint events --rebuild` adds it.';
  const store = await same();
  assert.deepEqual(await refusal(failing('renameSync', /records/, [], () => save(store, first, how), 'EIO')), { code: 'STORE', message: `${saved}its record could not be kept.` });
  assert.deepEqual(readEvents(store).map(({ type }) => type), ['checkpoint.saved']);
  const other = await same();
  assert.deepEqual(await refusal(failing('renameSync', /records/, ['appendFileSync'], () => save(other, first, how), 'EIO')), { code: 'STORE', message: `${saved}its record could not be kept. Also ${noEvent}` });
  await rebuildEvents(other);
  assert.deepEqual(readEvents(other).map(({ type }) => type), ['checkpoint.saved']);
});

test('a disk with a fault has its sentence in init, from the system and from git', async () => {
  const wanted = { code: 'STORE', message: 'The store cannot be made here: the disk has a fault.' };
  for (const [write, place] of [['mkdirSync', /init\.new/], ['writeFileSync', /rules\.json$/], ['mkdirSync', /refs.heads$/]] as const) {
    const dir = folder();
    assert.deepEqual(await refusal(failing(write, place, [], () => initStore(dir), 'EIO')), wanted);
    await initStore(dir);
  }
  if (process.platform === 'win32') return;
  const git = (await run('sh', ['-c', 'command -v git'])).out.trim();
  const [bin, path, dir] = [folder(), process.env['PATH'], folder()];
  writeFileSync(join(bin, 'git'), `#!/bin/sh\ncase " $* " in *" init "*) echo 'fatal: cannot mkdir refs: Input/output error' >&2; exit 128;; esac\nexec '${git}' "$@"\n`, { mode: 0o755 });
  process.env['PATH'] = `${bin}:${path}`;
  try {
    assert.deepEqual(await refusal(initStore(dir)), wanted);
  } finally {
    process.env['PATH'] = path;
  }
});

test('the end of a line and a server that cannot be taken out have their sentence on such a disk too', async () => {
  const server = await smallServer(key);
  const writer = await storeAt(server);
  await saveMany(writer, 2);
  await push(writer, quick);
  const store = await storeAt(server);
  const wanted = { code: 'STORE', message: 'What the server has could not be written into the store.' };
  assert.deepEqual(await refusal(failing('renameSync', /remotes/, ['rmSync'], () => fetchFrom(store, quick), 'EROFS')), wanted);
  free(store);
  await fetchFrom(store, quick);
  assert.deepEqual(await refusal(failing('rmSync', /remotes/, [], () => removeRemote(store, 'home'), 'EROFS')), { code: 'STORE', message: 'What the store remembers of the server could not be taken out, so the server is still there.' });
  free(store);
  await removeRemote(store, 'home');
});

test('a push that arrived says so, also when the store cannot be written to', async () => {
  const server = await smallServer(key);
  const store = await storeAt(server);
  const ids = await saveMany(store, 2);
  const message = '2 checkpoints of this push arrived at the server "home". But this store cannot remember that. The store cannot be written to. Look at the rights of its folder and at the room on the disk.';
  assert.deepEqual(await refusal(failing('writeFileSync', /events\.writing$/, [], () => push(store, quick), 'EROFS')), { code: 'STORE', message });
  assert.equal(endAt(server), ids[1]);
  free(store);
  assert.equal((await push(store, quick)).result, 'nothing to send');
});

test('what git had written of a file on a full disk is taken away, and with another fault it stays', { skip: process.platform === 'win32' }, async () => {
  const server = await smallServer(key);
  const writer = await storeAt(server);
  await saveMany(writer, 2);
  await push(writer, quick);
  const store = await storeAt(server);
  const git = (await run('sh', ['-c', 'command -v git'])).out.trim();
  const bin = folder();
  const path = process.env['PATH'];
  const left = (): string[] => readdirSync(join(store.dir, 'objects'), { recursive: true }).map(String).filter((name) => name.includes('tmp_'));
  const works: [string, string, () => Promise<unknown>][] = [
    ['hash-object', 'ab', () => save(store, draft('First', [task('a')]))],
    ['index-pack', 'pack', () => fetchFrom(store, quick)],
  ];
  process.env['PATH'] = `${bin}:${path}`;
  try {
    for (const [what, place, work] of works) {
      for (const [says, stays] of [['No space left on device', false], ['Disk quota exceeded', false], ['Input/output error', true]] as const) {
        mkdirSync(join(store.dir, 'objects', place), { recursive: true });
        writeFileSync(join(bin, 'git'), `#!/bin/sh\ncase " $* " in *" ${what} "*) cat >/dev/null; echo half > "$GIT_DIR/objects/${place}/tmp_$$"; echo 'fatal: write error: ${says}' >&2; exit 128;; esac\nexec '${git}' "$@"\n`, { mode: 0o755 });
        assert.equal((await refusal(work())).message, `git ${what} failed: fatal: write error: ${says}${what === 'hash-object' ? '. Nothing was saved.' : ''}`);
        assert.equal(left().length > 0, stays, `${what}: ${says}`);
      }
      for (const name of left()) rmSync(join(store.dir, 'objects', name));
    }
    // In a store from somebody else a folder can be a link, and what lies behind it is not ours.
    const other = folder();
    writeFileSync(join(other, 'tmp_mine'), 'mine');
    symlinkSync(other, join(store.dir, 'objects', 'fe'), 'junction');
    clearHalfFiles(store);
    assert.deepEqual(readdirSync(other), ['tmp_mine']);
  } finally {
    process.env['PATH'] = path;
  }
});
