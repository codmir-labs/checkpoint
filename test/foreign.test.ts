import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs, { appendFileSync, cpSync, existsSync, lutimesSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, symlinkSync, truncateSync, utimesSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { devNull } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { tryGit } from '../src/git/run.ts';
import { blame, brief, find, openStore, save, show, verify, type Item, type Store } from '../src/index.ts';
import { cliFile, draft, folder, newStore, refusal, run, task } from './help.ts';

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
  appendFileSync(join(store.dir, 'config'), '[core]\n\tfsmonitor = true\n\tpager = other\n\tfsync = none\n\tfsyncMethod = writeout-only\n\tattributesFile = other\n[log]\n\tshowSignature = true\n[commit]\n\tgpgSign = true\n[maintenance]\n\tauto = true\n[gc]\n\tauto = 1\n[core]\n\tpackedRefsTimeout = -1\n\twarnAmbiguousRefs = true\n[i18n]\n\tcommitEncoding = latin1\n');
  const wanted = { 'core.fsmonitor': 'false', 'core.pager': 'cat', 'core.fsync': 'committed,loose-object,reference', 'core.fsyncMethod': 'fsync', 'core.attributesFile': devNull, 'log.showSignature': 'false', 'commit.gpgSign': 'false', 'maintenance.auto': 'false', 'gc.auto': '0', 'core.packedRefsTimeout': '1000', 'core.warnAmbiguousRefs': 'false', 'i18n.commitEncoding': 'UTF-8' };
  for (const [name, value] of Object.entries(wanted)) assert.equal((await tryGit(store.dir, ['config', '--get', name])).out.toString(), `${value}\n`, name);
  await save(store, draft('Größe', [task('a')]));
  assert.equal((await verify(store)).ok, true);
});

test('a link in place of a piece, or a section that names hooks, is refused', async () => {
  const whole = await newStore();
  await save(whole, draft('First', [task('a')]), { record: [{ n: 1, time: '2026-03-02T09:52:10Z', kind: 'asked', text: 'Take 3.90.' }] });
  const part = readdirSync(join(whole.dir, 'objects')).find((name) => name.length === 2)!;
  const files = ['store.json', 'events.jsonl', 'rules.json', 'HEAD', 'config', 'packed-refs', 'reader.json', 'config.worktree', 'shallow', 'index', '.gitattributes'];
  const folders = ['info', 'worktrees', 'records', 'salts', 'servers', 'objects', `objects/${part}`, 'objects/info', 'objects/pack', 'refs', 'refs/heads', 'refs/tags', 'refs/remotes', 'logs'];
  for (const name of [...files, ...folders]) {
    const dir = join(folder(), 'store');
    cpSync(whole.dir, dir, { recursive: true });
    const other = `${dir}-other`;
    if (existsSync(join(dir, name))) renameSync(join(dir, name), other);
    else if (files.includes(name)) writeFileSync(other, '');
    else mkdirSync(other);
    symlinkSync(other, join(dir, name));
    const { code, message } = await refusal(() => openStore(dir));
    assert.deepEqual([code, message], ['STORE', `"${name}" in the store is a link, and that is not allowed.`]);
  }
  // git makes folders for the parts of a name, and a link in there would lead the writing out as well.
  for (const name of ['refs/heads/mail', 'refs/heads/shop/mail', 'refs/remotes/home/own', 'logs/refs', 'objects/info/alternates', 'objects/pack/a.pack', 'salts/a', 'servers/home.json']) {
    const dir = join(folder(), 'store');
    cpSync(whole.dir, dir, { recursive: true });
    mkdirSync(dirname(join(dir, name)), { recursive: true });
    symlinkSync(folder(), join(dir, name));
    assert.equal((await refusal(() => openStore(dir))).message, `"${name}" in the store is a link, and that is not allowed.`);
  }
  // A link to the whole store is a way to it, and a link that is no piece of it stays what it is.
  symlinkSync(whole.dir, `${whole.dir}-link`);
  symlinkSync(join(folder(), 'draft.json'), join(whole.dir, 'draft-mine.json'));
  assert.equal((await save(openStore(`${whole.dir}-link`), draft('Second', [task('b')]), { changes: true })).title, 'Second');
  // git follows these files like a link.
  for (const name of ['commondir', 'objects/info/alternates']) {
    writeFileSync(join(whole.dir, name), '../other\n');
    assert.equal((await refusal(() => openStore(whole.dir))).message, `"${name}" in the store leads git to another folder, and that is not allowed.`);
    rmSync(join(whole.dir, name));
  }
  for (const [section, name] of [['[hook "a"]\n\tevent = none', 'hook'], ['[include]\n\tpath = none', 'include'], ['[includeIf "gitdir:x"]\n\tpath = none', 'includeif'], ['[fsck]\n\tskipList = draft.json', 'fsck'], ['[FSCK "a"]\n\tb = c', 'fsck'], ['[mailmap] file = draft.json', 'mailmap']] as const) {
    const { dir } = await newStore();
    appendFileSync(join(dir, 'config'), `${section}\n`);
    assert.equal((await refusal(() => openStore(dir))).message, `"config" in the store has a section "${name}", and that is not allowed.`);
  }
  // With `worktreeConfig` git reads this one too.
  const { dir } = await newStore();
  writeFileSync(join(dir, 'config.worktree'), '[fsck]\n\tskipList = draft.json\n');
  assert.equal((await refusal(() => openStore(dir))).message, '"config.worktree" in the store has a section "fsck", and that is not allowed.');
});

test('the settings of a store lead git into no other folder', async () => {
  const withLine = async (line: string): Promise<string> => {
    const { dir } = await newStore();
    appendFileSync(join(dir, 'config'), `${line}\n`);
    return dir;
  };
  for (const line of ['[extensions]\n\trefStorage = files:///other', '[extensions] refstorage = "files://../other"', '[extensions]\n\trefStorage = files\\\n://other', '[core]\n\tworktree = ..', '[core] WorkTree="/other"', '[x "#"][extensions] refStorage = files:///other', '[x ";"][core] worktree = ..', '[x "\u{2028}#"][core] worktree = ..', '[extensions]\n\trefStorage = reftable']) {
    const dir = await withLine(line);
    assert.equal((await refusal(() => openStore(dir))).message, '"config" in the store leads git to another folder, and that is not allowed.', line);
  }
  for (const line of ['[extensions]\n\trefStorage = files', '[extensions]\n\trefStorage = "files" ; as always', '# refStorage = files:///other', '[extensions]\n\tworktreeConfig = true', '[core]\n\tbare = false', '# no [include] here', '\t; nor [fsck]', '#[core] worktree = ..']) openStore(await withLine(line));
});

test('a folder in the place of a file, and a file in the place of a folder, is named', async () => {
  const put = async (name: string): Promise<Store> => {
    const store = await newStore();
    await save(store, draft('First', [task('a')]));
    const isFolder = ['records', 'objects', 'refs'].includes(name);
    rmSync(join(store.dir, name), { recursive: true, force: true });
    if (isFolder) writeFileSync(join(store.dir, name), '');
    else mkdirSync(join(store.dir, name));
    return store;
  };
  for (const [name, message] of [['config', 'its file "config"'], ['objects', 'its folder "objects"'], ['refs', 'its folder "refs"']] as const) {
    const { dir } = await put(name);
    assert.equal((await refusal(() => openStore(dir))).message, `The store cannot be opened: ${message} cannot be read.`);
  }
  // git says that itself.
  const { dir } = await newStore();
  rmSync(join(dir, 'objects'), { recursive: true });
  openStore(dir);
  // With these the history is still there, so verify says it and goes on.
  const { checkpoints, problems } = await verify(openStore((await put('rules.json')).dir));
  assert.deepEqual([checkpoints, problems], [1, [{ checkpoint: null, problem: 'rules.json cannot be read, so nothing is written.' }]]);
  for (const [name, kind] of [['events.jsonl', 'file'], ['records', 'folder']] as const) {
    const { checkpoints, problems, without_event } = await verify(openStore((await put(name)).dir));
    assert.deepEqual([checkpoints, without_event, problems], [1, 0, [{ checkpoint: null, problem: `"${name}" in the store cannot be read. Look at its rights, and whether it is a ${kind}.` }]]);
  }
});

test('a folder that this account may not look into is named', async () => {
  const { dir } = await newStore();
  const [real, list] = [fs.lstatSync, fs.readdirSync];
  // Whoever is root may look into all.
  const lookWith = (lstatSync: unknown) => Object.assign(fs, { lstatSync });
  lookWith((path: string, how: object) => {
    if (path.endsWith('grafts')) throw Object.assign(new Error('no'), { code: 'EACCES' });
    return real(path, how);
  });
  syncBuiltinESMExports();
  try {
    assert.equal((await refusal(() => openStore(dir))).message, 'The store cannot be opened: its folder "info" cannot be read.');
    lookWith(real);
    fs.readdirSync = ((path: string, how: object) => {
      if (path === dir) throw Object.assign(new Error('no'), { code: 'EACCES' });
      return list(path, how);
    }) as typeof list;
    syncBuiltinESMExports();
    assert.equal((await refusal(() => openStore(dir))).message, 'The store cannot be opened: its folder cannot be read.');
  } finally {
    lookWith(real);
    fs.readdirSync = list;
    syncBuiltinESMExports();
  }
});

test('a lock that is a link to itself is named like any other', { skip: process.platform === 'win32' }, async () => {
  const store = await newStore();
  symlinkSync('config.lock', join(store.dir, 'config.lock'));
  assert.equal((await verify(store)).ok, true);
  const old = new Date(Date.now() - 5 * 60_000);
  lutimesSync(join(store.dir, 'config.lock'), old, old);
  assert.match((await verify(store)).problems.map(({ problem }) => problem).join(), /^The lock file "config\.lock" is older than a minute/);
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
  // The name that git has is never shown, so it can hold what it wants.
  assert.deepEqual((await blame(third, 'task:a')).map(({ did, agent }) => [did, agent]), [['brought', 'builder'], ['changed', 'builder']]);
  assert.equal((await verify(third)).ok, false);
});

test('a named pipe in the place of a file of the store keeps nobody waiting', { skip: process.platform === 'win32' }, async () => {
  const pieces = ['store.json', 'rules.json', 'events.jsonl', 'reader.json', 'packed-refs', 'config', 'HEAD', 'shallow', 'index', 'info/grafts', 'info/attributes', '.gitattributes', '.mailmap', `sharedindex.${'a'.repeat(40)}`, 'b'.repeat(40)];
  const below = ['objects/info/commit-graph', 'objects/pack/multi-pack-index', `objects/ab/${'c'.repeat(38)}`, 'logs/refs/heads/main', 'refs/heads/mail', 'worktrees/a/gitdir'];
  await Promise.all([...pieces, ...below].map(async (name) => {
    const { dir } = await newStore();
    rmSync(join(dir, name), { force: true });
    mkdirSync(dirname(join(dir, name)), { recursive: true });
    assert.equal((await run('mkfifo', [join(dir, name)])).code, 0);
    // With an end, so that a red test does not go on for ever.
    const { status, stderr } = spawnSync(process.execPath, [cliFile, 'verify', '--store', dir], { encoding: 'utf8', timeout: 10_000 });
    assert.deepEqual([name, status, stderr], [name, 1, `"${name}" in the store is no ordinary file, and that is not allowed.\n`]);
  }));
});

test('a salt that is a named pipe stops nothing, because nobody opens it', { skip: process.platform === 'win32' }, async () => {
  const store = await newStore();
  const { id } = await save(store, draft('First', [task('a')]));
  mkdirSync(join(store.dir, 'salts'));
  assert.equal((await run('mkfifo', [join(store.dir, 'salts', id)])).code, 0);
  const { status, stdout } = spawnSync(process.execPath, [cliFile, 'verify', '--store', store.dir], { encoding: 'utf8', timeout: 10_000 });
  assert.deepEqual([status, /The store is whole: 1 checkpoint\./.test(stdout)], [0, true]);
});

test('a record that is too long to be read is named', async () => {
  const store = await newStore();
  const { id } = await save(store, draft('First', [task('a')]), { record: [{ n: 1, time: '2026-03-02T09:52:10Z', kind: 'asked', text: 'Take 3.90.' }] });
  // It takes no room on the disk.
  truncateSync(join(store.dir, 'records', `${id}.jsonl`), 3 * 1024 ** 3);
  const message = `"records/${id}.jsonl" is 3072 MB long, and no more than 512 MB are read.`;
  assert.deepEqual(await refusal(show(store)), { code: 'STORE', message });
  assert.deepEqual((await verify(store)).problems, [{ checkpoint: id, problem: message }]);
});

/** Whoever is root may look into all, so these calls say no for the places that `shut` names. */
async function without<T>(calls: ('accessSync' | 'readdirSync' | 'lstatSync' | 'readFileSync')[], shut: (path: string) => boolean, work: () => Promise<T>, code = 'EACCES'): Promise<T> {
  const real = Object.fromEntries(calls.map((call) => [call, fs[call]]));
  for (const call of calls) {
    Object.assign(fs, { [call]: (path: unknown, ...how: never[]) => {
      if (shut(String(path))) throw Object.assign(new Error('no'), { code });
      return (real[call] as (...all: unknown[]) => unknown)(path, ...how);
    } });
  }
  syncBuiltinESMExports();
  try {
    return await work();
  } finally {
    Object.assign(fs, real);
    syncBuiltinESMExports();
  }
}

test('verify names each folder that nobody may look into, and goes on', async () => {
  const store = await newStore();
  const { id } = await save(store, draft('First', [task('a')]));
  for (const name of ['other', 'info/deep/er', 'z']) mkdirSync(join(store.dir, name), { recursive: true });
  const old = new Date(Date.now() - 2 * 60 * 1000);
  for (const name of ['other/hidden.lock', 'z/a.lock']) {
    writeFileSync(join(store.dir, name), '');
    utimesSync(join(store.dir, name), old, old);
  }
  mkdirSync(join(store.dir, 'records'));
  writeFileSync(join(store.dir, 'records/notes'), '');
  const shut = (path: string): boolean => /\/(?:other|deep)(?:\/|$)/.test(path);
  const closed = (name: string): string => `The folder "${name}" in the store cannot be read, so nobody can tell whether an old lock file lies in it. Look at its rights.`;
  // A folder can lack the right to list it, the right to go into it, or both.
  for (const calls of [['readdirSync'], ['accessSync', 'lstatSync'], ['readdirSync', 'accessSync', 'lstatSync']] as const) {
    const { ok, checkpoints, problems } = await without([...calls], shut, () => verify(store));
    assert.deepEqual([ok, checkpoints], [false, 1]);
    assert.deepEqual(problems.map(({ problem }) => problem).toSorted(), [closed('info/deep'), closed('other'), 'The file "records/notes" belongs to no checkpoint.', 'The lock file "z/a.lock" is older than a minute and can stop every save and every `seen`. If no program is using the store, delete it.'].toSorted());
  }
  // One that went while verify looked is no fault.
  rmSync(join(store.dir, 'records'), { recursive: true });
  rmSync(join(store.dir, 'z'), { recursive: true });
  assert.deepEqual((await without(['readdirSync'], shut, () => verify(store), 'ENOENT')).problems, []);
  // Nobody else looks into them.
  await without(['readdirSync', 'accessSync', 'lstatSync'], shut, async () => {
    await save(store, draft('Second', [task('b')]), { changes: true });
    assert.equal((await brief(store)).open.length, 2);
  });
  assert.notEqual((await show(store)).id, id);
});

test('records that nobody may look at are named by show and verify, and counted by find', async () => {
  const store = await newStore();
  const { id } = await save(store, draft('First', [task('a')]), { record: [{ n: 1, time: '2026-03-02T09:52:10Z', kind: 'asked', text: 'Take the shipping cost.' }] });
  const message = `"records/${id}.jsonl" in the store cannot be read. Look at its rights and at those of its folder.`;
  const inside = (path: string): boolean => path.includes('/records/');
  for (const call of ['lstatSync', 'readFileSync'] as const) {
    assert.deepEqual(await refusal(without([call], inside, () => show(store))), { code: 'STORE', message });
    // These have more to say than that one record.
    const { items, broken_records } = await without([call], inside, () => find(store, 'shipping'));
    assert.deepEqual([items.length, broken_records], [0, 1]);
  }
  // With the right to list the folder and not to go into it, one sentence says it for all.
  const { problems } = await without(['accessSync', 'lstatSync', 'readFileSync'], (path) => /\/records(?:\/|$)/.test(path), () => verify(store));
  assert.deepEqual(problems, [{ checkpoint: null, problem: '"records" in the store cannot be read. Look at its rights, and whether it is a folder.' }]);
});
