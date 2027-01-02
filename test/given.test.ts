import assert from 'node:assert/strict';
import { execFile, spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { Script } from 'node:vm';
import { Dates } from '../src/dates.ts';
import { compileRules } from '../src/filter/rules.ts';
import { makeFilter } from '../src/filter/filter.ts';
import { gitText, tryGit } from '../src/git/run.ts';
import { blame, find, graph, drawnLog, log, openStore, readEvents, rebuildEvents, save, show, verify, type Store } from '../src/index.ts';
import { parseJson } from '../src/json.ts';
import { listCommits, remember } from '../src/walk.ts';
import { cliFile, draft, newStore, refusal, SLOWER, task } from './help.ts';

// A store that somebody else made, second part: what the repairs of 0.1.12 left.

async function small(): Promise<Store> {
  const store = await newStore();
  await save(store, draft('Größe', [task('a')]));
  await save(store, draft('Second', [task('b')]), { changes: true });
  return store;
}
const problems = async (store: Store): Promise<string[]> => (await verify(store)).problems.map(({ problem }) => problem);
/** With an end, so that a red test does not go on for ever. */
const command = (store: Store, args: string[], env: Record<string, string> = {}): { status: number | null; out: string } => {
  const { status, stdout, stderr } = spawnSync(process.execPath, [cliFile, ...args, '--store', store.dir], { encoding: 'utf8', timeout: 20_000, maxBuffer: 2 ** 28, env: { ...process.env, ...env } });
  return { status, out: stdout + stderr };
};

test('no program of the store runs in the place of git', { skip: process.platform === 'win32' }, async () => {
  const store = await small();
  const mark = join(store.dir, 'ran');
  for (const name of ['git', 'git-log']) writeFileSync(join(store.dir, name), `#!/bin/sh\necho ran > '${mark}'\n`, { mode: 0o755 });
  // A PATH that begins with an empty place comes from `PATH=$MORE:$PATH` where MORE is not set.
  for (const first of ['', '.', './']) {
    const { status, out } = command(store, ['log'], { PATH: `${first}${delimiter}${process.env['PATH']}` });
    assert.deepEqual([status, /Second/.test(out), existsSync(mark)], [0, true, false], first);
  }
  assert.match(command(store, ['log'], { PATH: '.' }).out, /^git could not be started/);
  // git itself looks there for what it starts.
  const [path, seen] = [process.env['PATH'], join(store.dir, 'seen')];
  const bin = join(store.dir, 'bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'git'), `#!/bin/sh\necho "$PATH" > '${seen}'\necho git version 2.99.0\n`, { mode: 0o755 });
  command(store, ['log'], { PATH: `.${delimiter}${bin}${delimiter}${path}` });
  assert.equal(readFileSync(seen, 'utf8').trim(), `${bin}${delimiter}${path}`);
});

test('the store does not choose the letters in which git gives a message', async () => {
  for (const name of ['ISO-8859-1', 'UTF-16']) {
    const store = await small();
    appendFileSync(join(store.dir, 'config'), `[i18n]\n\tlogOutputEncoding = ${name}\n`);
    assert.deepEqual([(await verify(store)).ok, (await blame(store, 'task:a'))[0]!.title], [true, 'Größe'], name);
  }
});

test('a list of all commits hides no commit that is gone, and verify looks at the list too', async () => {
  const store = await small();
  const first = await gitText(store.dir, ['rev-parse', 'main~1']);
  await gitText(store.dir, ['-c', 'core.commitGraph=true', 'commit-graph', 'write', '--reachable']);
  assert.equal((await verify(store)).ok, true);
  const list = join(store.dir, 'objects/info/commit-graph');
  const bytes = readFileSync(list);
  rmSync(list);
  writeFileSync(list, bytes.map((byte, at) => (at > bytes.length - 60 ? byte ^ 255 : byte)));
  assert.match((await problems(store)).join(), /^git fsck finds a fault/);
  rmSync(list);
  writeFileSync(list, bytes);
  rmSync(join(store.dir, 'objects', first.slice(0, 2), first.slice(2)));
  assert.equal((await refusal(log(store))).code, 'GIT');
});

test('a commit that would take all the memory is refused before git reads it', async () => {
  const store = await small();
  const tree = await gitText(store.dir, ['rev-parse', 'main^{tree}']);
  const who = 'x <x> 1767264000 +0000';
  const text = Buffer.alloc(650 * 1024 ** 2, 'a');
  text.write(`tree ${tree}\nauthor ${who}\ncommitter ${who}\n\n`);
  const { stdout } = spawnSync('git', ['-c', 'core.compression=1', 'hash-object', '-t', 'commit', '-w', '--stdin'], { cwd: store.dir, env: { ...process.env, GIT_DIR: store.dir }, input: text, encoding: 'utf8' });
  const id = stdout.trim();
  writeFileSync(join(store.dir, 'refs/heads/long'), `${id}\n`);
  assert.deepEqual(await refusal(log(store, { ref: 'long' })), { code: 'STORE', message: 'A text in this store is too long for git to be read. `checkpoint verify` names it.' });
  const { checkpoints, problems: found } = await verify(store);
  assert.deepEqual([checkpoints, found.map(({ checkpoint }) => checkpoint)], [2, [null, id]]);
  assert.match(found[1]!.problem, /^This commit is 650 MB long/);
});

test('a worktree that leads to another folder is refused, and one of the store is not', async () => {
  const store = await small();
  const place = join(store.dir, 'worktrees/other');
  mkdirSync(place, { recursive: true });
  writeFileSync(join(place, 'commondir'), '../..\n');
  openStore(store.dir);
  for (const way of ['/home/somebody/code/.git\n', '../../..\n', `../..${' '.repeat(20)}\n`]) {
    writeFileSync(join(place, 'commondir'), way);
    assert.equal((await refusal(() => openStore(store.dir))).message, '"worktrees/other/commondir" in the store leads git to another folder, and that is not allowed.');
  }
});

test('a pattern that tries too many ways ends the command and not the patience', async () => {
  const store = await newStore();
  await save(store, draft('A title of many plain words that go on', [task('a', 'Look at the many plain words in this shop here.')]));
  const put = (pattern: string): void => writeFileSync(join(store.dir, 'rules.json'), JSON.stringify({ rules: [{ name: 'client', words: ['Heron'] }, { name: 'more', patterns: [pattern] }] }));
  const says = 'rules.json cannot be used, so nothing is written: a pattern takes more than 3 seconds for one text. Look at rule number 2.';
  put('^(\\w|[a-z ])+!$');
  // A program that goes on and on is stopped, and has said nothing then.
  const [verified, ...others] = await Promise.all([['verify'], ['find', 'shop'], ['events', '--rebuild']].map((args) => new Promise<{ code: unknown; out: string; err: string }>((resolve) => execFile(process.execPath, [cliFile, ...args, '--store', store.dir], { timeout: 20_000 * SLOWER }, (error, out, err) => resolve({ code: error?.code, out, err })))));
  // Once, and the rest is looked at without the rules.
  assert.equal(verified!.out, `${says}\n1 checkpoint without a seal.\nrules.json has 2 rules, and \`save\` leaves out what they match. If you did not write them, whoever made this store did: look at that file.\n1 problem in 1 checkpoint.\n`);
  for (const { code, err } of others) assert.deepEqual([code, err], [1, `${says}\n`]);
  // The same without a sign that repeats.
  put(`^${'([a-z ]|[\\w ])'.repeat(36)}!$`);
  assert.equal(command(store, ['find', 'shop']).out, `${says}\n`);
  assert.equal((await refusal(save(store, draft('Another title of many plain words that go on')))).code, 'RULES');
});

test('a pattern that is no trouble works as before, also a slow one', () => {
  const { hit } = makeFilter(compileRules({ rules: [{ name: 'client', patterns: ['project-\\d{4}', 'tea+\\b', '\\(x\\)'] }] }));
  assert.deepEqual(['the project-1234', 'a teaaa', 'f(x)', 'none'].map(hit), ['rules', 'rules', 'rules', null]);
});

test('what stands in the store rules no terminal', { skip: process.platform !== 'linux' }, async () => {
  const store = await small();
  const sign = '\u009b31m';
  writeFileSync(join(store.dir, `refs/heads/red${sign}`), readFileSync(join(store.dir, 'refs/heads/main')));
  appendFileSync(join(store.dir, 'events.jsonl'), `${JSON.stringify({ id: 'x', data: { title: `Tea ${sign} \u007f` } })}\n`);
  assert.match(command(store, ['branch']).out, /red<U\+009B>31m/);
  for (const args of [['branch', '--json'], ['events']]) {
    const { out } = command(store, args);
    assert.doesNotMatch(out, /[\u007f-\u009f]/);
    assert.match(out, /\\u009b31m/);
  }
  assert.equal(JSON.parse(command(store, ['events']).out.trim().split('\n').at(-1)!).data.title, `Tea ${sign} \u007f`);
});

test('a file with nothing but line feeds does not end the program', async () => {
  const store = await small();
  const { id } = await save(store, draft('Third', [task('c')]), { changes: true, record: [{ n: 1, time: '2026-03-02T09:52:10Z', kind: 'asked', text: 'Take 3.90.' }] });
  appendFileSync(join(store.dir, 'events.jsonl'), '\n'.repeat(1_000_000));
  assert.equal(readEvents(store).length, 3);
  appendFileSync(join(store.dir, 'events.jsonl'), '\n'.repeat(1_100_000));
  appendFileSync(join(store.dir, 'records', `${id}.jsonl`), '\n'.repeat(10_000_001));
  const found = await problems(store);
  assert.equal(found.length, 2);
  assert.match(found[0]!, /^"events\.jsonl" in the store is too long to be read\./);
  assert.equal(found[1], `"records/${id}.jsonl" has more than 10 million lines, and no more are read.`);
});

test('JSON that is too long or too deep counts as none, and a bracket in a text is none', async () => {
  const deep = (steps: number): string => `${'['.repeat(steps)}${']'.repeat(steps)}`;
  assert.ok(parseJson(deep(100)));
  assert.throws(() => parseJson(deep(101)));
  assert.equal(parseJson(`"${'['.repeat(500)}"`), '['.repeat(500));
  assert.equal(parseJson(`"\\"${'{'.repeat(500)}"`), `"${'{'.repeat(500)}`);
  assert.deepEqual(parseJson(`[${'[],'.repeat(500)}1]`), [...Array.from({ length: 500 }, () => []), 1]);
  assert.throws(() => parseJson(`"${'a'.repeat(64 * 1024 ** 2)}"`));
  // One such line keeps no other event away.
  const store = await small();
  appendFileSync(join(store.dir, 'events.jsonl'), `{"id":"x","data":${deep(100_000)}}\n`);
  const { status, out } = command(store, ['events']);
  assert.deepEqual([status, out.trim().split('\n').length], [0, 2]);
});

test('a line that is no item is named by find and by events --rebuild', async () => {
  for (const line of ['null', '5', '{"id":5}']) {
    const store = await small();
    const git = async (args: string[], input?: string): Promise<string> => {
      const { code, out, err } = await tryGit(store.dir, args, input, { GIT_AUTHOR_NAME: 'x', GIT_AUTHOR_EMAIL: 'x', GIT_COMMITTER_NAME: 'x', GIT_COMMITTER_EMAIL: 'x' });
      assert.equal(code, 0, err);
      return out.toString().trim();
    };
    const items = await git(['hash-object', '-w', '--stdin'], `${line}\n`);
    const tree = await git(['mktree'], `${(await git(['ls-tree', 'main'])).replace(/\w+\titems/, `${items}\titems`)}\n`);
    await git(['update-ref', 'refs/heads/main', await git(['commit-tree', tree, '-p', 'main'], `${await git(['log', '-1', '--format=%B', 'main'])}\n`)]);
    for (const work of [() => find(store, 'shop'), () => rebuildEvents(store)]) assert.match((await refusal(work)).message, /does not keep the form; `checkpoint verify` names it\.$/, line);
    assert.equal((await verify(store)).ok, false);
  }
});

test('a folder that is too deep to be looked into is named, and verify goes on', { skip: process.platform === 'win32' }, async () => {
  const store = await small();
  // Deeper than a name of a file can say. A program that unpacks an archive gets there step by step.
  const step = 'a'.repeat(200);
  spawnSync('sh', ['-c', `for n in $(seq 25); do mkdir ${step}; cd ${step}; done`], { cwd: store.dir });
  try {
    const { ok, checkpoints, problems } = await verify(store);
    assert.deepEqual([ok, checkpoints, problems.length], [false, 2, 1]);
    assert.match(problems[0]!.problem, /^The folder "a+\/.* in the store cannot be read, so nobody can tell/);
  } finally {
    spawnSync('rm', ['-rf', step], { cwd: store.dir });
  }
});

test('what stands beside the branches keeps no event away', async () => {
  const store = await small();
  const tree = await gitText(store.dir, ['mktree'], '');
  const other = await gitText(store.dir, ['commit-tree', tree], 'x\n', { GIT_AUTHOR_NAME: 'x', GIT_AUTHOR_EMAIL: 'x', GIT_COMMITTER_NAME: 'x', GIT_COMMITTER_EMAIL: 'x' });
  await gitText(store.dir, ['update-ref', 'refs/tags/mine', other]);
  assert.equal((await verify(store)).ok, true);
  assert.equal(await rebuildEvents(store), 2);
});

test('a store can have more branches than a command takes words', async () => {
  const store = await small();
  const id = readFileSync(join(store.dir, 'refs/heads/main'), 'utf8').trim();
  const tips = Array.from({ length: 60_000 }, () => id);
  writeFileSync(join(store.dir, 'packed-refs'), `# pack-refs with: peeled fully-peeled sorted \n${tips.map((one, n) => `${one} refs/heads/b${String(n).padStart(6, '0')}\n`).join('')}`);
  assert.deepEqual([(await graph(store)).length, (await drawnLog(store)).length, (await listCommits(store, tips)).length, (await new Dates(store).readTo(tips)).steps.size], [2, 2, 2, 2]);
  assert.equal((await show(store)).envelope.title, 'Second');
});

test('a history with more different lines than are kept takes no longer for each', () => {
  const read = remember((text) => text.length, 50_000);
  const begin = performance.now();
  for (let n = 0; n < 400_000; n++) read(`task ${n}`);
  assert.ok(performance.now() - begin < 3000 * SLOWER);
});

const putRules = (store: Store, ...patterns: string[]): void => writeFileSync(join(store.dir, 'rules.json'), JSON.stringify({ rules: patterns.map((pattern) => ({ name: 'x', patterns: [pattern] })) }));
/** Counts the clocks that are started. The first ones run out when all is done, as on a day on which the computer is slow. */
function clocks(t: TestContext, late = 0): { count: number } {
  const seen = { count: 0 };
  const run = Script.prototype.runInThisContext;
  t.mock.method(Script.prototype, 'runInThisContext', function (this: Script, ...args: Parameters<typeof run>) {
    const value = run.apply(this, args);
    if (++seen.count <= late) throw Object.assign(new Error('Too late.'), { code: 'ERR_SCRIPT_EXECUTION_TIMEOUT' });
    return value;
  });
  return seen;
}
const rows = Array.from({ length: 50 }, (_, n) => ({ n: n + 1, time: '2026-03-02T09:52:10Z', kind: 'asked' as const, text: n === 20 ? 'See project-12.' : `Take tea ${n}.` }));
const many = (): ReturnType<typeof draft> => draft('Many', [...Array.from({ length: 50 }, (_, n) => task(`t${n}`)), task('p', 'Call project-77.')]);

test('one clock goes round many texts', async (t) => {
  const store = await newStore();
  putRules(store, 'project-\\d+');
  const seen = clocks(t);
  const saved = await save(store, many(), { record: rows });
  assert.deepEqual([saved.left_out, saved.record], [{ keys: 0, rules: 1 }, { rows: 49, left_out: { keys: 0, rules: 1 } }]);
  // The draft, the record and the event.
  assert.equal(seen.count, 3);
  await save(store, draft('Second', [task('b')]), { changes: true });
  seen.count = 0;
  assert.deepEqual([(await verify(store)).ok, seen.count], [true, 2]);
});

test('when that clock runs out each text has its own, and nothing is counted twice', async (t) => {
  const store = await newStore();
  putRules(store, 'project-\\d+');
  const seen = clocks(t, 1);
  const { left_out, record } = await save(store, many(), { record: rows });
  assert.deepEqual([left_out, record!.rows, seen.count > 100], [{ keys: 0, rules: 1 }, 49, true]);
  t.mock.restoreAll();
  const again = clocks(t, 1);
  assert.deepEqual([(await verify(store)).ok, again.count > 3], [true, true]);
});

test('the rules have an end for all texts together, and whoever knows them can move it', async () => {
  const store = await newStore();
  await save(store, draft('Tea', [1, 2, 3].map((n) => task(`t${n}`, `Look at the plain words ${n}.`))));
  putRules(store, 'project-\\d+', '^(?:[a-z ]|[\\w ]){1,20}!');
  const end = { CHECKPOINT_RULES_MINUTES: '0.0001' };
  const says = /^The patterns in rules\.json have taken more than 0\.0001 minutes together, so they get no more time\. Most of it went into rule number 2\. If you wrote it, CHECKPOINT_RULES_MINUTES=1 gives them more\./;
  const { status, out } = command(store, ['verify'], end);
  assert.match(out, says);
  assert.deepEqual([status, out.split('The patterns in').length], [1, 2]);
  const stopped = command(store, ['find', 'plain'], end);
  assert.deepEqual([stopped.status, says.test(stopped.out)], [1, true]);
  for (const args of [['verify'], ['find', 'plain']]) for (const more of ['1', '']) assert.equal(command(store, args, { CHECKPOINT_RULES_MINUTES: more }).status, 0);
  // More text has more time, so an honest pattern gets to the end of a long history.
  const before = process.env['CHECKPOINT_RULES_MINUTES'];
  // So short that each of these texts goes past it, on a fast computer too.
  process.env['CHECKPOINT_RULES_MINUTES'] = '0.0000001';
  try {
    const { hit } = makeFilter(compileRules({ rules: [{ name: 'x', patterns: ['tea+!', 'project-\\d+'] }] }));
    for (let n = 0; n < 3; n++) assert.equal(hit('Tea and more words. '.repeat(50_000)), null);
  } finally {
    if (before === undefined) delete process.env['CHECKPOINT_RULES_MINUTES'];
    else process.env['CHECKPOINT_RULES_MINUTES'] = before;
  }
});

test('the sentence names the one pattern that is at work', async () => {
  const store = await newStore();
  await save(store, draft('A title of many plain words that go on'));
  putRules(store, 'project-\\d+', '^(\\w|[a-z ])+!$', 'tea+');
  assert.match(command(store, ['events', '--rebuild']).out, /for one text\. Look at rule number 2\.\n$/);
});

test('whoever did not write the rules hears that there are some', async () => {
  const store = await small();
  assert.doesNotMatch(command(store, ['verify']).out, /rules\.json/);
  putRules(store, '.');
  const file = join(store.dir, 'draft.json');
  const look = (items: number, state = 'Well.'): string => {
    writeFileSync(file, JSON.stringify(draft('Tea', Array.from({ length: items }, (_, n) => task(`n${n}`)), {}, state)));
    return command(store, ['save', file, '--changes']).out;
  };
  const says = 'The rules in rules.json took out more than is left. If you did not write them, whoever made this store did: look at that file.\n';
  assert.ok(look(3).endsWith(`: 0 looked like a key, 7 by rules.json.\n${says}`));
  assert.equal(JSON.parse(command(store, ['save', file, '--changes', '--json']).out).mostly_left_out, true);
  // One sentence of five is what rules are for.
  putRules(store, 'heron');
  assert.ok(look(3, 'Well. The heron called.').endsWith('1 by rules.json.\n'));
  assert.equal('mostly_left_out' in JSON.parse(command(store, ['save', file, '--changes', '--json']).out), false);
  putRules(store, 'heron', 'egret');
  assert.match(command(store, ['verify']).out, /^rules\.json has 2 rules, and `save` leaves out what they match\. If you did not write them, whoever made this store did: look at that file\.$/m);
  const { ok, rules } = JSON.parse(command(store, ['verify', '--json']).out);
  assert.deepEqual([ok, rules], [true, 2]);
});

test('events --rebuild names the line of a server that leads to no checkpoint', async () => {
  const who = { GIT_AUTHOR_NAME: 'x', GIT_AUTHOR_EMAIL: 'x', GIT_COMMITTER_NAME: 'x', GIT_COMMITTER_EMAIL: 'x' };
  const store = await small();
  const other = await gitText(store.dir, ['commit-tree', await gitText(store.dir, ['mktree'], '')], 'x\n', who);
  await gitText(store.dir, ['update-ref', 'refs/remotes/home/own/main', other]);
  const { code, message } = await refusal(rebuildEvents(store));
  assert.equal(code, 'FORM');
  assert.match(message, /^No event was built: what the store remembers of a server under "refs\/remotes\/home\/own\/main" leads to a commit that is not a checkpoint\./);
  const [, step] = /`git --git-dir=<store> (update-ref -d) <that name>`/.exec(message)!;
  await gitText(store.dir, [...step!.split(' '), 'refs/remotes/home/own/main']);
  assert.equal(await rebuildEvents(store), 2);
  // One in a branch is named by verify.
  await gitText(store.dir, ['update-ref', 'refs/remotes/home/own/main', other]);
  await gitText(store.dir, ['update-ref', 'refs/heads/other', other]);
  assert.match((await refusal(rebuildEvents(store))).message, /`checkpoint verify` names it\.$/);
});
