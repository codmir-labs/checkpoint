import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs, { existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as wait } from 'node:timers/promises';
import { addMissing, type CheckpointEvent } from '../src/events.ts';
import { CheckpointError, fetchFrom, push, readEvents, verify, type Store } from '../src/index.ts';
import { packNow } from '../src/git/pack.ts';
import { git } from '../src/git/run.ts';
import { inTurn } from '../src/turn.ts';
import { cli, folder, newStore, refusal } from './help.ts';
import { smallServer } from './small-server.ts';
import { key, longStore, quick, storeAt } from './two-computers.ts';

const fileOf = (store: Store): string => join(store.dir, 'events.writing');

/** Reads a number, waits and writes the next one. Two at once would lose one. */
const addOne = (file: string) => async (still: () => void): Promise<void> => {
  const number = Number(existsSync(file) ? readFileSync(file, 'utf8') : 0);
  await wait(20);
  still();
  writeFileSync(file, String(number + 1));
};

/** How long a dead one is waited for here. A computer that holds up this whole process for a moment, as a busy one does, must not make a living one look dead. */
const SOON = 2000;

test('only one has the turn, also when several take over a dead one at the same moment', async () => {
  const store = await newStore();
  const file = join(folder(), 'number');
  writeFileSync(fileOf(store), 'dead');
  await Promise.all(Array.from({ length: 8 }, () => inTurn(store, addOne(file), SOON)));
  assert.equal(readFileSync(file, 'utf8'), '8');
  assert.equal(existsSync(fileOf(store)), false);
});

test('a turn that takes long and goes on is not taken over, and one that stood still writes nothing more', async () => {
  const store = await newStore();
  const order: string[] = [];
  let next: Promise<void> | undefined;
  await inTurn(store, async (still) => {
    next = inTurn(store, async () => void order.push('next'), SOON);
    for (const begin = performance.now(); performance.now() - begin < SOON * 1.5; still()) await wait(100);
    order.push('long');
  }, SOON);
  await next;
  assert.deepEqual(order, ['long', 'next']);
  const stood = inTurn(store, async (still) => {
    // It says nothing until another one has been there in its place.
    await inTurn(store, async () => void order.push('in its place'), SOON);
    still();
    order.push('never');
  }, SOON);
  assert.equal((await refusal(stood)).code, 'BUSY');
  assert.deepEqual(order, ['long', 'next', 'in its place']);
});

test('a fetch that was killed while it had the turn stops nobody for long, and verify finds no fault', async () => {
  const server = await smallServer(key);
  const { store: writer } = await longStore(server, 3);
  await push(writer, quick);
  const store = await storeAt(server);
  const holder = spawn(process.execPath, ['--input-type=module', '-e', `
    const { inTurn } = await import(${JSON.stringify(new URL('../src/turn.js', import.meta.url).href)});
    setInterval(() => {}, 1000);
    await inTurn({ dir: ${JSON.stringify(store.dir)}, id: '' }, () => { console.log('has it'); return new Promise(() => {}); });
  `], { stdio: ['ignore', 'pipe', 'inherit'] });
  await once(holder.stdout, 'data');
  holder.kill('SIGKILL');
  await once(holder, 'exit');
  assert.ok(existsSync(fileOf(store)));
  assert.equal((await verify(store)).ok, true);
  const begin = performance.now();
  assert.equal((await cli(['fetch', '--store', store.dir])).code, 0);
  assert.ok(performance.now() - begin < 12_000);
  assert.equal(readEvents(store).length, 3);
  assert.equal(existsSync(fileOf(store)), false);
});

test('what stands in place of the file from another computer is not opened', async () => {
  const store = await newStore();
  const outside = join(folder(), 'theirs');
  writeFileSync(outside, 'mine');
  symlinkSync(outside, fileOf(store));
  await inTurn(store, async (still) => still(), 200);
  assert.equal(readFileSync(outside, 'utf8'), 'mine');
  mkdirSync(fileOf(store));
  assert.equal((await refusal(inTurn(store, async () => {}, 200))).code, 'STORE');
  rmSync(fileOf(store), { recursive: true });
  assert.equal((await fetchFrom(await storeAt(await smallServer(key)), quick)).checkpoints, 0);
});

test('on a disk that takes nothing any more the first reason is said, and a fault of git names the work', async () => {
  const store = await newStore();
  const real = fs.rmSync;
  try {
    fs.rmSync = () => {
      throw Object.assign(new Error('made up'), { code: 'EROFS' });
    };
    syncBuiltinESMExports();
    assert.deepEqual(await refusal(inTurn(store, () => Promise.reject(new CheckpointError('STORE', 'Full.')))), { code: 'STORE', message: 'Full.' });
    assert.equal(existsSync(fileOf(store)), true);
    // What was saved is saved, so packing says nothing of its own.
    await packNow(store);
  } finally {
    fs.rmSync = real;
    syncBuiltinESMExports();
  }
  const append = fs.appendFileSync;
  try {
    fs.appendFileSync = () => {
      throw Object.assign(new Error('made up'), { code: 'EROFS' });
    };
    syncBuiltinESMExports();
    assert.match((await refusal(() => addMissing(store, [{ id: 'a' } as CheckpointEvent]))).message, /^The events could not be written into the store\. /);
  } finally {
    fs.appendFileSync = append;
    syncBuiltinESMExports();
  }
  assert.match((await refusal(git(store.dir, ['-c', 'core.fsync=none', 'index-pack', '--stdin'], 'no pack'))).message, /^git index-pack failed: /);
});
