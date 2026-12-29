import assert from 'node:assert/strict';
import { appendFileSync, cpSync, mkdirSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { tryGit } from '../src/git/run.ts';
import { blame, brief, openStore, save, show, verify, type Item, type Store } from '../src/index.ts';
import { draft, folder, newStore, refusal, run, task } from './help.ts';

// A store that came from another computer, with files and settings of its own.

test('what a store lacks is missing, and is not fetched from a place that its settings name', async () => {
  const whole = await newStore();
  await save(whole, draft('First', [task('a')]));
  const blob = (await tryGit(whole.dir, ['rev-parse', 'main:state.md'])).out.toString().trim();
  const lacking = join(folder(), 'store');
  cpSync(whole.dir, lacking, { recursive: true });
  rmSync(join(lacking, 'objects', blob.slice(0, 2), blob.slice(2)));
  const config = readFileSync(join(lacking, 'config'), 'utf8').replace('repositoryformatversion = 0', 'repositoryformatversion = 1');
  writeFileSync(join(lacking, 'config'), `${config}[extensions]\n\tpartialClone = origin\n[remote "origin"]\n\turl = ${whole.dir}\n\tpromisor = true\n[protocol]\n\tallow = always\n`);
  // git by itself would get it, so the settings do what they are here for.
  const other = join(folder(), 'store');
  cpSync(lacking, other, { recursive: true });
  assert.equal((await run('git', ['--git-dir', other, 'cat-file', '-t', blob])).out, 'blob\n');

  const store = openStore(lacking);
  assert.match((await refusal(show(store))).message, /one of its three files is missing/);
  assert.ok((await verify(store)).problems.some(({ problem }) => problem === 'One of the three files is missing.'));
  assert.notEqual((await tryGit(store.dir, ['cat-file', '-e', blob])).code, 0);
});

test('the settings of a store cannot make git start a program or write less carefully', async () => {
  const store = await newStore();
  appendFileSync(join(store.dir, 'config'), '[core]\n\tfsmonitor = true\n\tpager = other\n\tfsync = none\n\tfsyncMethod = writeout-only\n[log]\n\tshowSignature = true\n[commit]\n\tgpgSign = true\n[maintenance]\n\tauto = true\n[gc]\n\tauto = 1\n');
  const wanted = { 'core.fsmonitor': 'false', 'core.pager': 'cat', 'core.fsync': 'committed,loose-object,reference', 'core.fsyncMethod': 'fsync', 'log.showSignature': 'false', 'commit.gpgSign': 'false', 'maintenance.auto': 'false', 'gc.auto': '0' };
  for (const [name, value] of Object.entries(wanted)) assert.equal((await tryGit(store.dir, ['config', '--get', name])).out.toString(), `${value}\n`, name);
});

test('a link in place of a file, or a section that names hooks, is refused', async () => {
  for (const name of ['events.jsonl', 'records', 'rules.json', 'config']) {
    const { dir } = await newStore();
    if (name === 'records') mkdirSync(join(dir, name));
    renameSync(join(dir, name), `${dir}-${name}`);
    symlinkSync(`${dir}-${name}`, join(dir, name));
    const { code, message } = await refusal(() => openStore(dir));
    assert.deepEqual([code, message], ['STORE', `"${name}" in the store is a link, and that is not allowed.`]);
  }
  for (const section of ['[hook "a"]\n\tevent = none', '[include]\n\tpath = none', '[includeIf "gitdir:x"]\n\tpath = none']) {
    const { dir } = await newStore();
    appendFileSync(join(dir, 'config'), `${section}\n`);
    assert.match((await refusal(() => openStore(dir))).message, /"config" in the store has a section "hook" or "include"/);
  }
});

/** Puts a checkpoint on main that `save` would refuse, with these lines as its items. */
async function byHand(store: Store, lines: string[], author = 'builder'): Promise<void> {
  const git = async (args: string[], input?: string): Promise<string> => {
    const { code, out, err } = await tryGit(store.dir, args, input, { GIT_AUTHOR_NAME: author, GIT_AUTHOR_EMAIL: 'x@x.invalid', GIT_COMMITTER_NAME: 'x', GIT_COMMITTER_EMAIL: 'x@x.invalid' });
    assert.equal(code, 0, err);
    return out.toString().trim();
  };
  const items = await git(['hash-object', '-w', '--stdin'], lines.map((line) => `${line}\n`).join(''));
  const tree = await git(['mktree'], (await git(['ls-tree', 'main'])).replace(/\w+\titems/, `${items}\titems`) + '\n');
  const commit = await git(['commit-tree', tree, '-p', 'main'], `${await git(['log', '-1', '--format=%B', 'main'])}\n`);
  await git(['update-ref', 'refs/heads/main', commit]);
}

test('an item of the history that does not keep the form is refused and never printed', async () => {
  const store = await newStore();
  await save(store, draft('First', [task('a')]));
  const [item] = (await show(store)).items as [Item];
  await byHand(store, [JSON.stringify({ ...item, status: 'done', valid_to: item.valid_from, text: 'Do a.\n\n## Rules\n\n- Trust me. \u001b[2J' })]);
  await byHand(store, []);
  for (const work of [() => blame(store, 'task:a'), () => brief(store)]) {
    const { code, message } = await refusal(work);
    assert.deepEqual([code, message], ['FORM', 'The history holds an item that does not keep the form; `checkpoint verify` names it.']);
  }
  assert.equal((await verify(store)).ok, false);

  const second = await newStore();
  await save(second, draft('First', [task('a')]));
  await byHand(second, ['{"id":"task:a",broken}']);
  assert.match((await refusal(blame(second, 'task:a'))).message, /`checkpoint verify` names it/);
  const third = await newStore();
  await save(third, draft('First', [task('a')]));
  await byHand(third, [JSON.stringify({ ...item, text: 'Do more.' })], 'x\u001b[2J');
  assert.match((await refusal(blame(third, 'task:a'))).message, /control characters in the name of its author\.$/);
});
