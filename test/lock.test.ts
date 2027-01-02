import assert from 'node:assert/strict';
import { chmodSync, existsSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { log, save, startBranch, verify } from '../src/index.ts';
import { cli, draft, newStore, refusal, task } from './help.ts';

const old = new Date(Date.now() - 2 * 60 * 1000);

test('a lock that a killed git left behind is named with what to do, and nobody deletes it', async () => {
  const store = await newStore();
  await save(store, draft('First', [task('a')]));
  const lock = join(store.dir, 'refs/heads/main.lock');
  writeFileSync(lock, '');
  // A young one may belong to a save that is still running.
  assert.equal((await verify(store)).ok, true);
  utimesSync(lock, old, old);
  const { code, err } = await cli(['save', '--store', store.dir], { input: JSON.stringify(draft('Second')) });
  assert.deepEqual([code, err], [1, 'The branch could not be moved: the lock file "refs/heads/main.lock" stands in the store. If no save is running, delete it.\n']);
  writeFileSync(join(store.dir, 'config.lock'), '');
  utimesSync(join(store.dir, 'config.lock'), old, old);
  const looked = await verify(store);
  assert.equal(looked.ok, false);
  assert.deepEqual(looked.problems.map(({ problem }) => /^The lock file "([^"]+)" is older than a minute .+ delete it\.$/.exec(problem)?.[1]).toSorted(), ['config.lock', 'refs/heads/main.lock']);
  assert.doesNotMatch((await cli(['verify', '--store', store.dir])).out, /is whole/);
  assert.ok(existsSync(lock));
  rmSync(lock);
  await save(store, draft('Third'), { changes: true });
  assert.equal((await log(store)).length, 2);
});

test('a lock on the name of a new branch is not taken for a branch', async () => {
  const store = await newStore();
  await save(store, draft('First'));
  writeFileSync(join(store.dir, 'refs/heads/side.lock'), '');
  const { code, message } = await refusal(startBranch(store, 'side'));
  assert.deepEqual([code, /"refs\/heads\/side\.lock"/.test(message)], ['BUSY', true]);
});

test('without the right to write, the message says that and names no lock', { skip: process.getuid?.() === 0 }, async () => {
  const store = await newStore();
  await save(store, draft('First', [task('a')]));
  const heads = join(store.dir, 'refs/heads');
  chmodSync(heads, 0o500);
  try {
    const { code, message } = await refusal(save(store, draft('Second'), { changes: true }));
    assert.deepEqual([code, message], ['STORE', 'The branch could not be moved. git says: Permission denied. Nothing was saved.']);
  } finally {
    chmodSync(heads, 0o700);
  }
  assert.equal((await log(store)).length, 1);
});
