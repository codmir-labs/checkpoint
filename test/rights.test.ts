import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, readdirSync, realpathSync, renameSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { save, type Store } from '../src/index.ts';
import { before, cli, cliFile, draft, newStore, notOurs, run, task, type Ran } from './help.ts';

// What is said about a store whose folder is not closed to the other accounts of the computer.

const none = { skip: process.platform === 'win32' };
async function opened(mode = 0o755): Promise<Store> {
  const made = await newStore();
  // The commands name the real path, and on a Mac the folder for temporary files is a link.
  const store = { ...made, dir: realpathSync(made.dir) };
  await save(store, draft('First', [task('a')]));
  chmodSync(store.dir, mode);
  return store;
}
const input = (name: string): string => JSON.stringify(draft(name, [task(name)]));
const open = (dir: string): string => `The folder of this store is open to other accounts of this computer. This closes it: chmod -R go= ${dir}\nIf that is on purpose, this keeps "save" from saying it: touch ${dir}/open-on-purpose\n`;
const WHOLE = '1 checkpoint without a seal.\nThe store is whole: 1 checkpoint.\n';

test('verify says that a store is open, and the command that it names closes it', none, async () => {
  for (const mode of [0o755, 0o750, 0o701, 0o777]) {
    const { dir } = await opened(mode);
    for (const name of ['objects', 'refs']) chmodSync(join(dir, name), 0o777);
    const { code, out, err } = await cli(['verify', '--store', dir]);
    // The store is whole, so it is no fault.
    assert.deepEqual([code, out, err], [0, `${open(dir)}${WHOLE}`, '']);
    assert.equal(JSON.parse((await cli(['verify', '--json', '--store', dir])).out).open_to_others, true);
    await run('sh', ['-c', /: (chmod .*)/.exec(out)![1]!]);
    // Also the folders in it, in which somebody can stand.
    for (const name of ['', 'objects', 'refs']) assert.equal(statSync(join(dir, name)).mode & 0o077, 0, name);
    assert.equal((await cli(['verify', '--store', dir])).out, WHOLE);
    assert.equal(JSON.parse((await cli(['verify', '--json', '--store', dir])).out).open_to_others, false);
  }
});

test('a path with a blank stays one word in the commands', none, async () => {
  const { dir } = await opened();
  const other = `${dir} of Ingrid's`;
  renameSync(dir, other);
  const { out } = await cli(['verify', '--store', other]);
  for (const [, command] of out.matchAll(/: ((?:chmod|touch) .*)/g)) assert.equal((await run('sh', ['-c', command!])).err, '');
  assert.deepEqual([statSync(other).mode & 0o777, existsSync(join(other, 'open-on-purpose'))], [0o700, true]);
});

test('save says it once a day beside its answer, and with --json only in it', none, async () => {
  const { dir } = await opened();
  const go = (name: string, ...flags: string[]): Promise<Ran> => cli(['save', '--changes', '--store', dir, ...flags], { input: input(name) });
  const json = await go('one', '--json');
  assert.deepEqual([json.code, json.err, JSON.parse(json.out).open_to_others], [0, '', true]);
  // Of several at once only one says it.
  const all = await Promise.all(['two', 'three', 'four', 'five'].map((name) => go(name)));
  assert.deepEqual(all.map(({ code, err }) => `${code} ${err}`).toSorted(), ['0 ', '0 ', '0 ', `0 ${open(dir)}`]);
  for (const { out } of all) assert.match(out, /^Saved /);
  // On the next day it says so again, and keeps no row of old marks.
  const marks = (): string[] => readdirSync(dir).filter((name) => name.startsWith('open.said.'));
  const [mark] = marks();
  renameSync(join(dir, mark!), join(dir, 'open.said.2026-01-05'));
  assert.equal((await go('six')).err, open(dir));
  assert.deepEqual(marks().length, 1);
  // No other command says anything.
  for (const command of ['brief', 'log', 'due']) assert.equal((await cli([command, '--store', dir])).err, '', command);
});

const ON_PURPOSE = 'Other accounts of this computer can open this store. The file "open-on-purpose" in it says that this is on purpose.\n';

test('a closed store hears nothing of it, and of one that is open on purpose only verify says so', none, async () => {
  for (const mode of [0o700, 0o755]) {
    const { dir } = await opened(mode);
    if (mode === 0o755) writeFileSync(join(dir, 'open-on-purpose'), '');
    assert.equal((await cli(['save', '--changes', '--store', dir], { input: input('two') })).err, '');
    assert.equal('open_to_others' in JSON.parse((await cli(['save', '--changes', '--json', '--store', dir], { input: input('three') })).out), false);
    assert.equal((await cli(['verify', '--store', dir])).out, `${mode === 0o755 ? ON_PURPOSE : ''}3 checkpoints without a seal.\nThe store is whole: 3 checkpoints.\n`);
    assert.equal(JSON.parse((await cli(['verify', '--json', '--store', dir])).out).open_to_others, mode === 0o755);
    assert.deepEqual(readdirSync(dir).filter((name) => name.startsWith('open.said')), []);
  }
});

test('a mark that cannot be written is no fault of the save', none, async () => {
  const { dir } = await opened();
  mkdirSync(join(dir, `open.said.${new Date().toISOString().slice(0, 10)}`));
  const { code, err } = await cli(['save', '--changes', '--store', dir], { input: input('two') });
  assert.deepEqual([code, err], [0, '']);
});

test('the folder or a piece of another account is named, and only its own owner keeps a store quiet', none, async () => {
  const { dir } = await opened(0o700);
  const as = (which: string): Promise<Ran> => run(process.execPath, [...before(notOurs(which)), cliFile, 'verify', '--store', dir]);
  const all = await as('() => true');
  assert.equal(all.code, 0);
  assert.match(all.out, /^The folder of this store belongs to another account of this computer, which can read all of it\. Only a store in a folder of your own is closed to it\.\n/);
  assert.doesNotMatch(all.out, /chmod/);
  const one = readdirSync(join(dir, 'objects')).find((name) => name.length === 2)!;
  const deep = `objects/${one}/${readdirSync(join(dir, 'objects', one))[0]}`;
  for (const name of ['events.jsonl', 'objects', `objects/${one}`, deep, 'refs/heads/main', 'objects/pack']) assert.ok((await as(`(path) => path.endsWith('/${name}')`)).out.startsWith(`"${name}" in the store belongs to another account of this computer, which can read along there. `), name);
  await run('sh', ['-c', /store: (\(umask .*\))$/m.exec((await as("(path) => path.endsWith('/objects')")).out)![1]!]);
  assert.deepEqual([statSync(`${dir}-new`).mode & 0o777, (await cli(['verify', '--store', `${dir}-new`])).out], [0o700, WHOLE]);
  // What the administrator left is no hand of somebody who could not read it before.
  const root = `const lstat = fs.lstatSync; fs.lstatSync = (path, more) => { const about = lstat(path, more); if (about && String(path).endsWith('/main')) about.uid = 0; return about; }`;
  assert.equal((await run(process.execPath, [...before(root), cliFile, 'verify', '--store', dir])).out, WHOLE);
  // Over a link the copy is one of the store and not a second link.
  const link = `${dir}-link`;
  symlinkSync(dir, link);
  const over = await run(process.execPath, [...before(notOurs("(path) => path.endsWith('/objects')")), cliFile, 'verify', '--store', link]);
  assert.ok(over.out.includes(`cp -R ${dir} ${dir}-new; chmod -R go= ${dir}-new)`), over.out);
  // Where others can write, one of them could try to keep it quiet.
  chmodSync(dir, 0o777);
  writeFileSync(join(dir, 'open-on-purpose'), '');
  const { out } = await as("(path) => path.endsWith('/open-on-purpose')");
  assert.ok(out.startsWith(`${open(dir)}"open-on-purpose" in the store belongs to another account`) && out.endsWith(WHOLE), out);
  // Also when it gives the name to an empty file of the owner, `verify` says both.
  const both = await as("(path) => path.endsWith('/objects')");
  assert.ok(both.out.startsWith(`${ON_PURPOSE}"objects" in the store belongs to another account`), both.out);
  // Or to one that is not empty.
  writeFileSync(join(dir, 'open-on-purpose'), '*\n');
  assert.equal((await cli(['verify', '--store', dir])).out, `${open(dir)}${WHOLE}`);
  // A mark of the day that somebody else made does not stand for having heard it.
  const mark = `open.said.${new Date().toISOString().slice(0, 10)}`;
  writeFileSync(join(dir, mark), '');
  const saved = await run(process.execPath, [...before(notOurs("(path) => path.includes('/open.said.')")), cliFile, 'save', '--changes', '--store', dir], { input: input('two') });
  assert.deepEqual([saved.code, saved.err], [0, open(dir)]);
});

test('verify names the piece of another account also when it keeps the store from being opened', none, async () => {
  const { dir } = await opened();
  symlinkSync('/nowhere', join(dir, 'objects', 'pack', 'a.pack'));
  const go = (which: string): Promise<Ran> => run(process.execPath, [...before(notOurs(which)), cliFile, 'verify', '--store', dir]);
  const link = '"objects/pack/a.pack" in the store is a link, and that is not allowed.\n';
  const ours = await go('() => false');
  assert.ok(ours.code === 1 && ours.err.endsWith(link) && !ours.err.includes('another account'), ours.err);
  const theirs = await go("(path) => path.endsWith('/a.pack')");
  assert.ok(theirs.code === 1 && theirs.err.startsWith('"objects/pack/a.pack" in the store belongs to another account of this computer, which can read along there.\n') && theirs.err.endsWith(link), theirs.err);
  // Also when the store opens and then a file in it cannot be read.
  const other = await opened();
  const closed = `const read = fs.readFileSync; fs.readFileSync = (path, ...how) => { if (String(path).endsWith('/rules.json')) throw Object.assign(new Error('no'), { code: 'EACCES' }); return read(path, ...how); }`;
  const late = await run(process.execPath, [...before(`${notOurs("(path) => path.endsWith('/rules.json')")}; ${closed}`), cliFile, 'verify', '--store', other.dir]);
  assert.ok(late.code === 1 && late.out.includes('"rules.json" in the store belongs to another account') && late.out.includes('rules.json cannot be read, so nothing is written.\n'), late.out);
  // And a folder in which nobody may look keeps the reason.
  const shut = `const lstat = fs.lstatSync; fs.lstatSync = (path, more) => { if (String(path).endsWith('/heads/main')) throw Object.assign(new Error('no'), { code: 'EACCES' }); return lstat(path, more); }`;
  const dark = await run(process.execPath, [...before(shut), cliFile, 'verify', '--store', dir]);
  assert.ok(dark.code === 1 && !dark.err.includes('inside checkpoint'), dark.err);
  // Where there is no store, nothing of others is looked for.
  const none = await run(process.execPath, [...before(notOurs('() => true')), cliFile, 'verify', '--store', join(dir, 'objects')]);
  assert.ok(none.code === 1 && !none.err.includes('another account'), none.err);
});
