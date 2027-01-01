import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, readlinkSync, realpathSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { delimiter, dirname, join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as wait } from 'node:timers/promises';
import { initStore, openStore, save, verify } from '../src/index.ts';
import { checkGit } from '../src/git/run.ts';
import { before, cli, cliFile, draft, folder, notOurs, refusal, run, task } from './help.ts';

const NAMES = ['.gitignore', 'HEAD', 'config', 'events.jsonl', 'objects', 'objects/info', 'objects/pack', 'refs', 'refs/heads', 'refs/tags', 'rules.json', 'store.json'];
const HEAD = 'ref: refs/heads/main\n';
const RULES = '{\n  "rules": []\n}\n';
const THERE = 'There is a store already.';
const FULL = 'The folder for the store is not empty.';
/** The lock of versions up to 0.1.3. */
const lock = (more: object = {}): string => JSON.stringify({ id: '11111111-1111-4111-8111-111111111111', host: '0123456789abcdef', pid: process.pid, start: '1-0123456789abcdef', empty: true, ...more });
const NEW_LOCK = 'init.lock.new.0123456789abcdef.7.1-0123456789abcdef.33333333-3333-4333-8333-333333333333';
const OWN = 'init.new.22222222-2222-4222-8222-222222222222';

type Files = Record<string, string>;
/** A name that ends with "/" is a folder, and "->" begins a link. */
function left(files: Files): string {
  const dir = folder();
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(name.endsWith('/') ? join(dir, name) : dirname(join(dir, name)), { recursive: true });
    if (text.startsWith('->')) symlinkSync(text.slice(2), join(dir, name));
    else if (!name.endsWith('/')) writeFileSync(join(dir, name), text);
  }
  return dir;
}
const names = (dir: string): string[] => (readdirSync(dir, { recursive: true }) as string[]).toSorted();
const look = (dir: string): unknown[] => names(dir).map((name) => {
  const about = lstatSync(join(dir, name));
  return [name, about.mode, about.mtimeMs, about.isFile() ? readFileSync(join(dir, name), 'utf8') : about.isSymbolicLink() ? readlinkSync(join(dir, name)) : ''];
});

const NO_LINKS = "fs.linkSync = () => no('EPERM')";

test('a new store holds what git makes and our files, and nothing else', async () => {
  const [dir, plain] = [join(folder(), 'store'), folder()];
  const store = await initStore(dir);
  assert.deepEqual(names(dir), NAMES);
  await run('git', ['init', '--quiet', '--bare', '--template=', '--initial-branch=main', plain]);
  assert.deepEqual(names(plain), NAMES.filter((name) => !/^(?:\.gitignore|events\.jsonl|rules\.json|store\.json)$/.test(name)));
  for (const name of ['HEAD', 'config']) assert.equal(readFileSync(join(dir, name), 'utf8'), readFileSync(join(plain, name), 'utf8'));
  assert.deepEqual(['.gitignore', 'rules.json', 'events.jsonl', 'store.json'].map((name) => readFileSync(join(dir, name), 'utf8')), ['*\n', RULES, '', `{"format":"checkpoint-store/0.1","id":"${store.id}"}\n`]);
  if (process.platform !== 'win32') assert.deepEqual([statSync(join(dir, 'rules.json')).mode & 0o777, statSync(join(dir, 'HEAD')).mode], [0o600, statSync(join(plain, 'HEAD')).mode]);
});

test('a new store belongs to one account, whatever the system lets others read', { skip: process.platform === 'win32' }, async () => {
  for (const umask of ['000', '022']) {
    const dir = folder();
    // One folder that is not there yet, and one that somebody made before.
    mkdirSync(join(dir, 'made'));
    chmodSync(join(dir, 'made'), 0o777);
    for (const name of ['new/store', 'made']) {
      const ran = await run('sh', ['-c', `umask ${umask}; exec "$0" "$@"`, process.execPath, cliFile, 'init', name], { cwd: dir });
      assert.equal(ran.code, 0, ran.err);
      assert.equal(statSync(join(dir, name)).mode & 0o777, 0o700, `${name} with ${umask}`);
      for (const inside of ['objects', 'objects/pack', 'refs/heads']) assert.equal(statSync(join(dir, name, inside)).mode & 0o777, 0o700, `${name}/${inside} with ${umask}`);
    }
    // Only the store is closed, not the folder that had to be made for it.
    assert.equal(statSync(join(dir, 'new')).mode & 0o777, 0o777 & ~parseInt(umask, 8));
    await save(openStore(join(dir, 'made')), draft('Somebody opened it to others'));
    chmodSync(join(dir, 'made'), 0o770);
    await save(openStore(join(dir, 'made')), draft('It stays as it was opened'));
    assert.equal(statSync(join(dir, 'made')).mode & 0o777, 0o770);
  }
});

test('a store that cannot be closed is made, and init says that others can open it', { skip: process.platform === 'win32' }, async () => {
  const cases: [steps: string, mode: number, says: RegExp][] = [
    // The folder is somebody else's, or the disk takes the call and knows no rights.
    ["fs.chmodSync = () => no('EPERM')", 0o777, /its folder could not be closed to them\./],
    ['fs.chmodSync = () => {}', 0o777, /its folder could not be closed to them\./],
    // Somebody with all rights closes it, and its owner can open it again at any time. All in it is the owner's too, as on a disk without rights.
    [notOurs('() => true'), 0o700, /its folder belongs to one of them\./],
  ];
  for (const [steps, mode, says] of cases) {
    for (const flags of [[], ['--json']]) {
      // With a piece that an init left: where all belongs to the owner of the folder, that one is no stranger.
      const dir = left({ 'rules.json': RULES });
      chmodSync(dir, 0o777);
      const { code, out, err } = await run(process.execPath, [...before(steps), cliFile, 'init', dir, ...flags]);
      assert.deepEqual([code, statSync(dir).mode & 0o777], [0, mode]);
      assert.match(err, /^Other accounts on this computer can open this store: [^\n]+\n$/);
      assert.match(err, says);
      if (flags.length > 0) assert.equal((JSON.parse(out) as { open_to_others: boolean }).open_to_others, true);
      assert.equal((await verify(openStore(dir))).ok, true);
    }
  }
  const closed = await cli(['init', join(folder(), 'store'), '--json']);
  assert.equal((JSON.parse(closed.out) as { open_to_others: boolean }).open_to_others, false);
  assert.equal((await cli(['init', join(folder(), 'store')])).err, '');
});

test('a new folder is closed from its first moment on, and one that was there before the last look into it', { skip: process.platform === 'win32' }, async () => {
  // Writes down the rights of the store each time when something is made in it or looked up.
  const watch = "const seen = []; for (const name of ['readdirSync', 'mkdirSync', 'linkSync', 'writeFileSync']) { const real = fs[name]; fs[name] = (...how) => { const gives = real(...how); if (fs.existsSync(process.env.DIR)) seen.push(name + ' ' + (fs.statSync(process.env.DIR).mode & 0o777).toString(8)); return gives; }; } process.on('exit', () => console.log(seen.join('\\n')))";
  for (const there of [false, true]) {
    const dir = join(folder(), 'store');
    if (there) mkdirSync(dir);
    if (there) chmodSync(dir, 0o777);
    const { code, out } = await run('sh', ['-c', 'umask 000; exec "$0" "$@"', process.execPath, ...before(watch), cliFile, 'init', dir], { env: { DIR: dir } });
    assert.equal(code, 0);
    const seen = out.trim().split('\n').slice(1);
    // The folder was there and open: one look, which can only refuse.
    assert.deepEqual(seen.filter((line) => !line.endsWith(' 700')), there ? ['readdirSync 777'] : []);
    assert.ok(seen.indexOf('readdirSync 700') > seen.indexOf('readdirSync 777'));
  }
});

test('a piece of another account is no piece of a store', { skip: process.platform === 'win32' }, async () => {
  const pieces = { 'rules.json': RULES, 'events.jsonl': '', 'objects/pack/': '', 'refs/heads/': '', [`${OWN}/HEAD`]: HEAD };
  for (const theirs of ['rules.json', 'events.jsonl', 'objects', 'objects/pack', 'refs', 'refs/heads', OWN]) {
    for (const mode of [0o777, 0o700]) {
      const dir = left(pieces);
      chmodSync(dir, mode);
      const ran = await run(process.execPath, [...before(notOurs(`(path) => path.endsWith(${JSON.stringify(`/${theirs}`)})`)), cliFile, 'init', dir]);
      assert.deepEqual([ran.code, ran.err], [1, 'The store cannot be made here: something in this folder belongs to another account, which could read along. Take a new folder.\n'], theirs);
      assert.deepEqual([statSync(dir).mode & 0o777, existsSync(join(dir, 'store.json'))], [mode, false]);
    }
  }
});

test('what comes into an open folder before it is closed is looked at too', { skip: process.platform === 'win32' }, async () => {
  const dir = folder();
  chmodSync(dir, 0o777);
  // Somebody is faster than the closing.
  const ran = await run(process.execPath, [...before("const { chmodSync: change } = fs; fs.chmodSync = (path, mode) => { fs.symlinkSync('/elsewhere', `${path}/objects`); fs.chmodSync = change; change(path, mode); }"), cliFile, 'init', dir]);
  assert.deepEqual([ran.code, ran.err], [1, `${FULL}\n`]);
});

test('the folders that a killed init left are closed, also when the one around them was closed by hand', { skip: process.platform === 'win32' }, async () => {
  for (const around of [0o777, 0o700]) {
    const dir = left({ 'rules.json': RULES, 'objects/pack/': '', 'refs/heads/': '' });
    for (const name of ['objects', 'objects/pack', 'refs', 'refs/heads']) chmodSync(join(dir, name), 0o777);
    chmodSync(dir, around);
    await initStore(dir);
    for (const name of ['', 'objects', 'objects/pack', 'refs', 'refs/heads']) assert.equal(statSync(join(dir, name)).mode & 0o777, 0o700, name);
  }
});

test('a folder that no init makes is refused, and the files that are taken over are closed', { skip: process.platform === 'win32' }, async () => {
  // Somebody else can move folders of ours here, and stand in them: then no account tells it.
  for (const name of ['objects/ab/', 'objects/a.pack', 'objects/pack/more/', 'refs/heads/mail/', 'refs/remotes/']) {
    const dir = left({ 'rules.json': RULES, [name]: '' });
    assert.equal((await refusal(initStore(dir))).message, FULL, name);
  }
  // And a second name of such a file can lie outside.
  for (const around of [0o777, 0o700]) {
    const dir = left({ 'rules.json': RULES, 'events.jsonl': '', '.gitignore': '*\n' });
    for (const name of ['rules.json', 'events.jsonl', '.gitignore']) chmodSync(join(dir, name), 0o666);
    chmodSync(dir, around);
    await save(await initStore(dir), draft('First'));
    for (const name of ['rules.json', 'events.jsonl', '.gitignore']) assert.equal(statSync(join(dir, name)).mode & 0o777, 0o600, name);
  }
});

test('a link to nowhere in the place of the store is in the way', { skip: process.platform === 'win32' }, async () => {
  const dir = folder();
  symlinkSync('nowhere', join(dir, 'store'));
  assert.equal((await refusal(initStore(join(dir, 'store')))).message, 'The store cannot be made here: a file is in the way of the folder.');
  // One that leads to a folder is a way to it, and the folder is closed.
  mkdirSync(join(dir, 'real'), { mode: 0o755 });
  symlinkSync('real', join(dir, 'link'));
  await save(await initStore(join(dir, 'link')), draft('First'));
  assert.equal(statSync(join(dir, 'real')).mode & 0o777, 0o700);
});

test('a folder into which its owner cannot look keeps no other one open', { skip: process.platform === 'win32' }, async () => {
  const dir = left({ 'init.lock': lock(), 'rules.json': '', 'objects/': '', 'refs/': '' });
  chmodSync(dir, 0o700);
  chmodSync(join(dir, 'objects'), 0o600);
  chmodSync(join(dir, 'refs'), 0o755);
  // The administrator can look into it, and for the test it is as for everybody else.
  const ran = await run(process.execPath, [...before("const { lstatSync: lstat } = fs; fs.lstatSync = (path, how) => (/objects.info$/.test(path) && !(fs.statSync(path.slice(0, -5)).mode & 0o100) ? no('EACCES') : lstat(path, how))"), cliFile, 'init', dir]);
  assert.deepEqual([ran.code, ran.err], [0, '']);
  for (const name of ['', 'objects', 'refs']) assert.equal(statSync(join(dir, name)).mode & 0o777, 0o700, name);
});

test('an init that is refused leaves the rights of the folder as they are', { skip: process.platform === 'win32' }, async () => {
  const dir = left({ 'notes.txt': 'Mine.\n' });
  chmodSync(dir, 0o755);
  assert.equal((await refusal(initStore(dir))).code, 'EXISTS');
  assert.equal(statSync(dir).mode & 0o777, 0o755);
});

test('what a killed init left holds nobody up, and nothing of it stays', async () => {
  const states: Record<string, Files> = {
    'its own folder': { [`${OWN}/HEAD.lock`]: 'ref', [`${OWN}/objects/`]: '' },
    'its own folder, while git tried out what the disk can do': { [`${OWN}/tAb3dE9`]: '', [`${OWN}/\u00e4`]: '' },
    'the same on a disk that keeps ä as two signs': { [`${OWN}/a\u0308`]: '' },
    '0.1.3: killed while git tried out the ä': { 'init.lock': lock(), HEAD, '\u00e4': '' },
    'some pieces': { 'rules.json': RULES, '.gitignore': '*\n', 'objects/info/': '', HEAD, [`${OWN}/config`]: '' },
    'all but store.json': { 'rules.json': RULES, '.gitignore': '*\n', 'events.jsonl': '', 'objects/info/': '', 'refs/tags/': '', HEAD, config: '[core]\n\tbare = true\n' },
    '0.1.3: a lock, also when its maker lives by its number': { 'init.lock': lock({ empty: false }) },
    '0.1.3: a lock that names nobody': { 'init.lock': '' },
    '0.1.3: a lock that was cut': { 'init.lock': lock().slice(0, 30), [NEW_LOCK]: '\0\0\0' },
    '0.1.3: pieces, and two that took over': { 'init.lock': lock(), 'init.lock.cut': lock(), 'init.lock.11111111-1111-4111-8111-111111111111': lock(), [NEW_LOCK]: '', HEAD, 'rules.json': '', 'refs/heads/': '' },
    '0.1.3: killed between the opening and the writing of store.json': { 'init.lock': lock(), HEAD, config: '[core]\n', 'objects/pack/': '', 'refs/heads/': '', '.gitignore': '*\n', 'rules.json': RULES, 'events.jsonl': '', 'store.json': '' },
    '0.1.3: the same, and the lock is gone': { HEAD, 'rules.json': RULES, 'store.json': '' },
    '0.1.3: killed together with its git': { 'init.lock': lock(), HEAD, 'HEAD.lock': 'ref: ', 'config.lock': '[core]\n\tba', 'refs/': '', tAb3dE9: '', ...(process.platform === 'win32' ? {} : { tXy7zQ1: '->testing' }) },
  };
  for (const [what, files] of Object.entries(states)) {
    const dir = left(files);
    const { code, err } = await cli(['init', dir]);
    assert.deepEqual([code, err, names(dir)], [0, '', NAMES], what);
    assert.deepEqual([readFileSync(join(dir, 'HEAD'), 'utf8'), readFileSync(join(dir, 'rules.json'), 'utf8')], [HEAD, RULES], what);
    assert.match(readFileSync(join(dir, 'config'), 'utf8'), /repositoryformatversion = 0\n[^]*bare = true/, what);
    await save(openStore(dir), draft('First', [task('a')]));
    assert.equal((await verify(openStore(dir))).ok, true, what);
  }
});

test('a folder with anything else in it is refused, and nothing in it is touched', async () => {
  const ours = { 'init.lock': lock(), 'rules.json': RULES, HEAD };
  const states: Files[] = [
    { 'notes.txt': 'Mine.\n' },
    { ...ours, 'notes.txt': 'Mine.\n' },
    { ...ours, config: '[core]\n\tbare = true\n[user]\n\tname = me\n' },
    { ...ours, 'config/app.json': '{}' },
    { ...ours, HEAD: 'ref: refs/heads/trunk\n' },
    { ...ours, '.gitignore': 'build/\n' },
    { ...ours, 'rules.json': '{}' },
    { ...ours, 'events.jsonl': '{}\n' },
    { ...ours, 'objects/vase.txt': 'Mine.\n' },
    { ...ours, 'refs/heads/main': `${'0'.repeat(40)}\n` },
    { ...ours, 'hooks/': '' },
    { ...ours, tAb3dE9: 'Mine.\n' },
    { ...ours, [OWN]: 'Mine.\n' },
    { ...ours, 'init.new.notes/': '' },
    // A folder with the name of ours in which somebody put something.
    { [`${OWN}/notes.txt`]: 'Mine.\n' },
    { ...ours, [`${OWN}/HEAD`]: HEAD, [`${OWN}/notes.txt`]: 'Mine.\n' },
    // One file that begins like a piece of ours.
    { '.gitignore': '' },
    { '.gitignore': '*' },
    { 'rules.json': '' },
    { 'events.jsonl': '' },
    // Names like those of the old lock.
    { 'init.lock': 'Mine.\n' },
    { 'init.lock': '{"id":"Mine."}\n' },
    { 'init.lock.notes': '' },
    { 'init.lock.cut': 'Mine.\n' },
    { 'init.lock/': '' },
    // The empty repository of somebody else has the same files as ours.
    { HEAD, config: '[core]\n\tbare = true\n', 'objects/info/': '', 'refs/heads/': '' },
    { HEAD, 'refs/heads/': '', 'init.lock': '' },
    { HEAD, 'init.lock': lock({ empty: false }) },
    { tAb3dE9: '' },
    { '\u00e4': '' },
    { ...ours, '\u00e4': 'Mine.\n' },
  ];
  if (process.platform !== 'win32') states.push({ ...ours, 'config.lock': '->/elsewhere' }, { ...ours, objects: '->/elsewhere' }, { ...ours, tAb3dE9: '->/elsewhere' });
  for (const files of states) {
    const dir = left(files);
    const was = look(dir);
    const { mtimeMs } = statSync(dir);
    const { code, message } = await refusal(initStore(dir));
    assert.deepEqual([code, message, look(dir), statSync(dir).mtimeMs], ['EXISTS', FULL, was, mtimeMs], JSON.stringify(files));
  }
});

test('a named pipe under one of our names keeps nobody waiting', { skip: process.platform === 'win32' }, () => {
  for (const [name, says] of [['rules.json', FULL], ['store.json', THERE]] as const) {
    const dir = folder();
    assert.equal(spawnSync('mkfifo', [join(dir, name)]).status, 0);
    const { status, stderr } = spawnSync(process.execPath, [cliFile, 'init', dir], { encoding: 'utf8', timeout: 10_000 });
    assert.deepEqual([name, status, stderr, readdirSync(dir)], [name, 1, `${says}\n`, [name]]);
  }
});

test('where a store.json lies there is a store, also a broken one, and it stays as it is', async () => {
  for (const files of [{ 'store.json': '{"for' }, { 'store.json': '', 'notes.txt': 'Mine.\n' }, { 'store.json': '', HEAD, 'rules.json': RULES, 'objects/aa/bb': 'A checkpoint.' }, { 'store.json/': '' }] as Files[]) {
    const dir = left(files);
    const was = look(dir);
    assert.deepEqual(await refusal(initStore(dir)), { code: 'EXISTS', message: THERE });
    assert.deepEqual(look(dir), was);
  }
});

test('without the right to write and with a file in the way, the sentence says so', async () => {
  const place = folder();
  writeFileSync(join(place, 'file'), '');
  for (const path of ['file', 'file/store']) assert.deepEqual(await refusal(initStore(join(place, path))), { code: 'STORE', message: 'The store cannot be made here: a file is in the way of the folder.' });
  if (process.getuid?.() === 0 || process.platform === 'win32') return;
  for (const files of [{}, { 'notes.txt': 'Mine.\n' }] as Files[]) {
    const dir = left(files);
    chmodSync(dir, 0o500);
    for (const path of [dir, join(dir, 'store')]) assert.deepEqual(await refusal(initStore(path)), { code: 'STORE', message: 'The store cannot be made here: there is no right to write in this folder.' });
    chmodSync(dir, 0o700);
    assert.deepEqual(names(dir), Object.keys(files));
  }
});

test('a disk that is full at any step leaves nothing that stops the next try', async () => {
  const full = "const { mkdirSync: mkdir, writeFileSync: write, linkSync: link } = fs; let steps = 0; const late = () => ++steps > Number(process.env.STEPS) && no('ENOSPC'); fs.mkdirSync = (path, how) => { if (!fs.existsSync(path)) late(); return mkdir(path, how); }; fs.writeFileSync = (path, text, how) => { try { late(); } catch (error) { write(path, '', how); throw error; } write(path, text, how); }; fs.linkSync = (from, to) => { late(); link(from, to); }";
  for (const links of ['', `; ${NO_LINKS}`]) {
    let steps = 0;
    for (; ; steps++) {
      const dir = folder();
      const ran = await run(process.execPath, [...before(full + links), cliFile, 'init', dir], { env: { STEPS: `${steps}` } });
      if (ran.code === 0) break;
      assert.deepEqual([ran.code, ran.err], [1, 'The store cannot be made here: the disk is full.\n']);
      assert.equal(existsSync(join(dir, 'store.json')), false);
      assert.equal((await cli(['init', dir])).code, 0);
      assert.deepEqual(names(dir), NAMES);
    }
    assert.ok(steps > 8);
  }
  // It takes folders, and no file at all.
  const dir = folder();
  const ran = await run(process.execPath, [...before("fs.writeFileSync = () => no('ENOSPC')"), cliFile, 'init', dir]);
  assert.deepEqual([ran.code, ran.err, names(dir)], [1, 'The store cannot be made here: the disk is full.\n', []]);
  if (process.platform === 'win32') return;
  // Or git is the one that finds out.
  const tools = folder();
  for (const words of ['could not write config file config: No space left on device', 'failed to write new configuration file config.lock']) {
    writeFileSync(join(tools, 'git'), `#!/bin/sh\necho "error: ${words}" >&2\nexit 128\n`);
    chmodSync(join(tools, 'git'), 0o755);
    const second = await run(process.execPath, [cliFile, 'init', dir], { env: { PATH: `${tools}${delimiter}${process.env['PATH']}` } });
    assert.deepEqual([second.code, second.err, names(dir)], [1, 'The store cannot be made here: the disk is full.\n', []], words);
  }
});

test('a git that is too old is named before anything else is done, by every command that needs one', { skip: process.platform === 'win32' }, async () => {
  const tools = folder();
  const git = (await run('sh', ['-c', 'command -v git'])).out.trim();
  const say = (version: string): void => {
    writeFileSync(join(tools, 'git'), `#!/bin/sh\nif [ "$1" = --version ]; then echo "git version ${version}"; exit; fi\necho "$@" >> "${tools}/calls"\nexec "${git}" "$@"\n`);
    chmodSync(join(tools, 'git'), 0o755);
  };
  const env = { PATH: `${tools}${delimiter}${process.env['PATH']}` };
  const store = (await initStore(join(folder(), 'store'))).dir;
  const draft = JSON.stringify({ envelope: { title: 'First', agent: { name: 'builder' } }, state: 'It stands.', items: [] });
  assert.equal((await cli(['save', '--store', store], { input: draft })).code, 0);
  // Nothing listens there, so whoever asks the server first says something else.
  const file = join(tools, 'key');
  writeFileSync(file, 'made-up', { mode: 0o600 });
  assert.equal((await cli(['remote', 'add', 'home', 'http://127.0.0.1:9/a', '--key-file', file, '--store', store])).code, 0);
  mkdirSync(join(store, 'refs/remotes/home/own'), { recursive: true });
  for (const [version, named] of [['2.43.0', '2.43.0'], ['2.39.3 (Apple Git-146)', '2.39.3'], ['2.44.0.windows.1', '2.44.0.windows.1'], ['1.99.1', '1.99.1']]) {
    say(version!);
    const says = { code: 1, out: '', err: `Checkpoint needs git 2.45 or newer, and git ${named} is here.\n` };
    const place = join(folder(), 'new');
    assert.deepEqual(await cli(['init', place], { env }), says);
    assert.equal(existsSync(place), false);
    for (const command of [['save'], ['log'], ['log', '--graph'], ['graph'], ['show'], ['diff', 'main', 'main'], ['brief'], ['find', 'first'], ['verify'], ['unread'], ['seen'], ['bitrate'], ['branch', 'mail'], ['merge', 'main'], ['events', '--rebuild'], ['push'], ['fetch'], ['pull'], ['remote', 'remove', 'home']]) {
      assert.deepEqual(await cli([...command, '--store', store], { env, input: draft }), says, command.join(' '));
    }
  }
  assert.equal(existsSync(join(tools, 'calls')), false);
  // Also before `remote remove` takes the first thing away.
  assert.equal(existsSync(join(store, 'refs/remotes/home')), true);
  for (const version of ['2.45.0', '2.100.1', '3.0.0', 'of a kind that nobody knows']) {
    say(version);
    assert.equal((await cli(['log', '--store', store], { env })).code, 0, version);
    assert.equal((await cli(['init', join(folder(), 'store')], { env })).code, 0, version);
  }
});

test('a program that goes on finds the git that somebody installed meanwhile', { skip: process.platform === 'win32' }, async () => {
  const [tools, path] = [folder(), process.env['PATH']];
  writeFileSync(join(tools, 'git'), '#!/bin/sh\necho "git version 2.30.0"\n');
  chmodSync(join(tools, 'git'), 0o755);
  process.env['PATH'] = `${tools}${delimiter}${path}`;
  try {
    assert.match((await refusal(checkGit())).message, /git 2\.30\.0 is here/);
    rmSync(join(tools, 'git'));
    await checkGit();
  } finally {
    process.env['PATH'] = path;
  }
});

test('a store that no look has shown is not replaced', async () => {
  const dir = join(folder(), 'store');
  // As on a network drive: another one was faster, and only the server knows.
  const ran = await run(process.execPath, [...before("const { linkSync: link } = fs; fs.linkSync = (from, to) => { if (`${to}`.endsWith('store.json')) fs.writeFileSync(to, 'Theirs.'); link(from, to); }"), cliFile, 'init', dir]);
  assert.deepEqual([ran.code, ran.err, readFileSync(join(dir, 'store.json'), 'utf8')], [1, `${THERE}\n`, 'Theirs.']);
});

test('a git that outlives its init writes nothing into the next store', { skip: process.platform === 'win32' }, async () => {
  const [tools, dir] = [folder(), join(folder(), 'store')];
  const git = (await run('sh', ['-c', 'command -v git'])).out.trim();
  // It waits until the test lets it go, and says when it is through.
  writeFileSync(join(tools, 'git'), `#!/bin/sh\n[ "$1" = --version ] && exec "${git}" --version\necho > "${tools}/began"\nwhile [ ! -e "${tools}/go" ]; do sleep 0.02; done\n"${git}" "$@"\necho > "${tools}/done"\n`);
  chmodSync(join(tools, 'git'), 0o755);
  const until = async (name: string): Promise<void> => {
    while (!existsSync(join(tools, name))) await wait(10);
  };
  const child = spawn(process.execPath, [cliFile, 'init', dir], { env: { ...process.env, PATH: `${tools}${delimiter}${process.env['PATH']}` }, stdio: 'ignore' });
  await until('began');
  child.kill('SIGKILL');
  await initStore(dir);
  assert.deepEqual(names(dir), NAMES);
  const was = look(dir);
  writeFileSync(join(tools, 'go'), '');
  await until('done');
  assert.deepEqual(look(dir), was);
});

test('a file that a git puts into its moved folder behind the look goes too', { skip: process.platform === 'win32' }, async () => {
  const [tools, dir] = [folder(), join(folder(), 'store')];
  // It has begun when its folder is moved, and writes while that is taken away. Its way there is the folder it stands in: that one moves along.
  writeFileSync(join(tools, 'git'), `#!/bin/sh\n[ "$1" = --version ] && echo "git version 2.45.0" && exit\necho > "${tools}/began"\nwhile [ ! -e "${tools}/go" ]; do sleep 0.02; done\necho > tAb3dE9\necho > "${tools}/wrote"\n`);
  chmodSync(join(tools, 'git'), 0o755);
  const slow = run(process.execPath, [cliFile, 'init', dir], { env: { PATH: `${tools}${delimiter}${process.env['PATH']}` } });
  while (!existsSync(join(tools, 'began'))) await wait(10);
  // The steps of Node, with a pause between the look and the taking away.
  const pause = "const { rmSync: remove } = fs; const { TOOLS } = process.env; let first = true; fs.rmSync = (own, how) => { if (first) { first = false; const moved = `${own}/${fs.readdirSync(own).find((name) => name.startsWith('init.new.'))}`; for (const name of fs.readdirSync(moved)) remove(`${moved}/${name}`, { recursive: true }); fs.writeFileSync(`${TOOLS}/go`, ''); while (!fs.existsSync(`${TOOLS}/wrote`)); fs.rmdirSync(moved); } remove(own, how); }";
  const fast = await run(process.execPath, [...before(pause), cliFile, 'init', dir], { env: { TOOLS: tools } });
  assert.deepEqual([fast.code, fast.err, existsSync(join(tools, 'wrote'))], [0, '', true]);
  const late = await slow;
  assert.deepEqual([late.code, late.err], [1, `${THERE}\n`]);
  assert.deepEqual(names(dir), NAMES);
});

test('whoever is always too late stops after a while', async () => {
  // Its own folder is gone each time as soon as it was made.
  const ran = await run(process.execPath, [...before("const { mkdirSync: mkdir } = fs; fs.mkdirSync = (path, how) => (`${path}`.includes('init.new.') ? undefined : mkdir(path, how))"), cliFile, 'init', join(folder(), 'store')]);
  assert.deepEqual([ran.code, ran.err], [1, 'Many `checkpoint init` are at work in this folder at the same moment. Try it again.\n']);
});

test('an own folder in which somebody still writes is taken away a moment later', async () => {
  const dir = join(folder(), 'store');
  // As with the git of an `init` whose folder lies in ours by now.
  const ran = await run(process.execPath, [...before("const { rmSync: rm } = fs; let times = 0; fs.rmSync = (path, how) => (`${path}`.includes('init.new.') && times++ < 5 ? no('ENOTEMPTY') : rm(path, how))"), cliFile, 'init', dir]);
  assert.deepEqual([ran.code, ran.err, names(dir)], [0, '', NAMES]);
});

test('verify looks into no folder of an init that came too late', async () => {
  const store = await initStore(join(folder(), 'store'));
  mkdirSync(join(store.dir, OWN));
  writeFileSync(join(store.dir, OWN, 'config.lock'), '');
  const old = new Date(Date.now() - 120_000);
  utimesSync(join(store.dir, OWN, 'config.lock'), old, old);
  assert.equal((await verify(store)).ok, true);
});

test('a folder of its own that does not go at the first try goes at the next', async () => {
  const dir = join(folder(), 'store');
  // As when the git of another `init` writes a file there while the folder is taken away.
  const ran = await run(process.execPath, [...before("const { rmSync: remove } = fs; let tries = 0; fs.rmSync = (...given) => (tries++ === 0 ? no('ENOTEMPTY') : remove(...given))"), cliFile, 'init', dir]);
  assert.deepEqual([ran.code, ran.err], [0, '']);
  assert.deepEqual(readdirSync(dir).filter((name) => name.startsWith('init.')), []);
});

test('eight at once, with hard links and without, in a new folder and on what others left: one makes the store and uses it at once', async () => {
  const half = { 'init.lock': lock(), HEAD, 'rules.json': '', 'objects/pack/': '', 'store.json': '' };
  for (let round = 0; round < 6; round++) {
    for (const links of [true, false]) {
      for (const files of [null, half]) {
        const dir = files ? left(files) : join(folder(), 'store');
        if (files) chmodSync(dir, 0o755);
        const all = await Promise.all(Array.from({ length: 8 }, async () => {
          const ran = await run(process.execPath, [...(links ? [] : before(NO_LINKS)), cliFile, 'init', dir]);
          if (ran.code === 0) await save(openStore(dir), draft('First', [task('tea')]));
          return `${ran.code} ${ran.err}`;
        }));
        assert.deepEqual(all.toSorted(), ['0 ', ...Array.from({ length: 7 }, () => `1 ${THERE}\n`)]);
        assert.deepEqual([(await verify(openStore(dir))).checkpoints, readdirSync(dir).toSorted()], [1, NAMES.filter((name) => !name.includes('/'))]);
      }
    }
  }
});

test('init says when a folder above has a store, and makes the new one all the same', async () => {
  const top = realpathSync(folder());
  const below = join(top, 'packages/mail');
  mkdirSync(below, { recursive: true });
  const first = await cli(['init'], { cwd: top });
  assert.deepEqual(first, { code: 0, out: 'Made a store in .checkpoint.\n', err: '' });
  // A store with another name is used only by who names it.
  assert.deepEqual(await cli(['init', 'notes'], { cwd: below }), { code: 0, out: 'Made a store in notes.\n', err: '' });
  assert.deepEqual(await cli(['init'], { cwd: below }), {
    code: 0,
    out: `Made a store in .checkpoint.\nA folder above has a store too: ${join(top, '.checkpoint')}. In this folder and below it the commands now use the new one.\n`,
    err: '',
  });
  // As it says, the commands use the new one there.
  assert.equal((await cli(['save'], { cwd: below, input: JSON.stringify(draft('The mail is planned')) })).code, 0);
  assert.match((await cli(['log'], { cwd: below })).out, /The mail is planned/);
  assert.equal((await cli(['log'], { cwd: top })).out, 'There is no checkpoint yet.\n');
  // The nearest one counts, and with --json it stands in the answer.
  mkdirSync(join(below, 'texts'));
  const json = async (cwd: string): Promise<unknown> => (JSON.parse((await cli(['init', '--json'], { cwd })).out) as { store_above: unknown }).store_above;
  assert.deepEqual([await json(join(below, 'texts')), await json(realpathSync(folder()))], [join(below, '.checkpoint'), null]);
});
