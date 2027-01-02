import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { tryGit } from '../src/git/run.ts';
import { blame, branches, diff, drawnLog, graph, initStore, log, merge, save, show, startBranch, takeBack, verify, type Store } from '../src/index.ts';
import { at, cli, draft, folder, newStore, refusal, run, task, verified } from './help.ts';

const ids = (items: { id: string }[]): string[] => items.map((item) => item.id);

test('save, log and show', async () => {
  const store = await newStore();
  const first = await save(store, draft('First', [task('b'), task('a')], { recorded: at(5), happened: { from: at(0), to: at(4) } }));
  const second = await save(store, draft('Second', [task('a'), task('b', 'Do b well.'), task('c')], { recorded: at(15) }));
  assert.deepEqual(first.counts, { new: 2, changed: 0, closed: 0, taken_back: 0 });
  assert.deepEqual(second.counts, { new: 1, changed: 1, closed: 0, taken_back: 0 });
  const entries = await log(store);
  assert.deepEqual(entries.map((entry) => [entry.title, entry.parents]), [['Second', [first.id]], ['First', []]]);
  assert.deepEqual(entries[1]!.happened, { from: at(0), to: at(4) });
  assert.deepEqual(ids((await show(store)).items), ['task:a', 'task:b', 'task:c']);
  assert.equal((await show(store, 'main~1')).id, first.id);
  assert.equal((await show(store, first.id.slice(0, 8))).envelope.title, 'First');
  assert.equal((await refusal(show(store, 'main~5'))).code, 'NOT_FOUND');
  assert.equal((await refusal(show(store, '--all'))).code, 'NOT_FOUND');
  assert.equal((await verify(store)).ok, true);
});

test('the history shows when the work was, and when it was written down only if that is more than an hour apart', async () => {
  const store = await newStore();
  // The work of the second one was before that of the first. The order stays that of the parents.
  await save(store, draft('First', [task('a')], { happened: { from: at(60), to: at(120) }, recorded: at(180) }));
  await save(store, draft('Second', [task('b')], { happened: { from: at(0), to: at(50) }, recorded: '2026-01-05T18:10:00Z' }), { changes: true });
  const lines = async (...args: string[]): Promise<string[]> => (await cli(['log', ...args, '--store', store.dir])).out.trimEnd().split('\n').map((line) => line.replace(/^(\* )?[0-9a-f]{10} {2}/, ''));
  const wanted = ['2026-01-05 09:50 UTC  main  Second  (1 new)  (written down 2026-01-05 18:10 UTC)', '2026-01-05 11:00 UTC  main  First  (1 new)'];
  assert.deepEqual(await lines(), wanted);
  assert.deepEqual(await lines('--graph'), wanted);
  assert.deepEqual((await graph(store)).map(({ happened, recorded }) => [happened.to, recorded]), [[at(50), '2026-01-05T18:10:00Z'], [at(120), at(180)]]);
});

test('the store is plain git: one line per item, keys in order', async () => {
  const store = await newStore();
  await save(store, draft('First', [task('b'), task('a')]));
  await save(store, draft('Second', [task('a', 'Do a now.')]), { changes: true });
  const change = (await tryGit(store.dir, ['diff', '--unified=0', 'main~1', 'main', '--', 'items.jsonl'])).out.toString();
  assert.match(change, /\n-\{"id":"task:a","kind":"task","text":"Do a\.".*\n\+\{"id":"task:a","kind":"task","text":"Do a now\."/);
  assert.doesNotMatch(change, /task:b/);
});

test('a closed item stands once and is gone from the next one, the rest stays', async () => {
  const store = await newStore();
  const lasting = [
    { id: 'decision:x', text: 'It is x.', who: 'Ingrid', status: 'done' as const },
    { id: 'fact:y', text: 'It is y.', who: 'Ingrid' },
    { id: 'rule:z', text: 'Always z.', who: 'Ingrid' },
    { id: 'lesson:w', text: 'Not w.', who: 'builder' },
  ];
  await save(store, draft('First', [task('a'), task('b'), ...lasting]));
  const second = await save(store, draft('Second', [{ id: 'task:a', status: 'done' }]), { changes: true });
  assert.equal(second.counts.closed, 1);
  const closed = (await show(store)).items.find((item) => item.id === 'task:a')!;
  assert.equal(closed.status, 'done');
  assert.notEqual(closed.valid_to, null);
  // The whole list names it again, just as it stood. Its time is over all the same.
  const third = await save(store, draft('Third', [closed]));
  assert.equal(third.kept, 5);
  assert.deepEqual(ids((await show(store)).items), ['decision:x', 'fact:y', 'lesson:w', 'rule:z', 'task:b']);
  // Later the same matter comes back to life.
  await save(store, draft('Fourth', [task('a')]), { changes: true });
  assert.deepEqual((await blame(store, 'task:a')).map((entry) => entry.did), ['brought', 'closed', 'brought']);
  assert.equal((await verify(store)).ok, true);
});

test('a new item closes the one it supersedes', async () => {
  const store = await newStore();
  await save(store, draft('First', [{ id: 'decision:a', text: 'Use a.', who: 'Ingrid' }]));
  await save(store, draft('Second', [{ id: 'decision:b', text: 'Use b.', who: 'Ingrid', supersedes: ['decision:a'] }]), { changes: true });
  const old = (await show(store)).items[0]!;
  assert.deepEqual([old.status, old.reason], ['superseded', 'By decision:b.']);
  await save(store, draft('Third'), { changes: true });
  assert.deepEqual(ids((await show(store)).items), ['decision:b']);
});

test('diff says for each item what happened', async () => {
  const store = await newStore();
  await save(store, draft('First', [task('a'), task('b'), task('c'), task('d'), task('e', 'x', { status: 'done' })]));
  await save(store, draft('Second', [
    task('a', 'Do a now.'),
    { id: 'task:b', status: 'done' },
    { id: 'task:c', status: 'taken_back', reason: 'It was wrong.' },
    task('f'),
  ]));
  const found = await diff(store, 'main~1', 'main');
  assert.deepEqual([ids(found.new), ids(found.closed), ids(found.taken_back), ids(found.gone)], [['task:f'], ['task:b'], ['task:c'], ['task:e']]);
  assert.deepEqual(found.changed.map(({ id, fields, old, now }) => [id, fields, old.text, now.text]), [['task:a', ['text', 'valid_from'], 'Do a.', 'Do a now.']]);
  assert.notEqual(found.state, null);
  assert.deepEqual(await diff(store, 'main'), found);
  const { out } = await cli(['diff', 'main', '--store', store.dir]);
  assert.match(out, /- text: Do a\.\n {4}\+ text: Do a now\./);
});

test('diff over many checkpoints says how an item ended, and pairs two memories by id and then by source', async () => {
  const store = await newStore();
  await save(store, draft('First', ['a', 'b', 'c', 'd', 'e', 'f'].map((name) => task(name, `Do ${name}.`, { source: [`turn-${name}`] }))));
  await startBranch(store, 'side');
  await save(store, draft('Second', [{ id: 'task:a', status: 'done' }, { id: 'task:b', status: 'dropped', reason: 'Nobody needs it.' }, { id: 'task:c', status: 'taken_back', reason: 'It was wrong.' }]), { changes: true });
  await save(store, draft('Third', [task('new', 'Do it anew.', { supersedes: ['task:d'], source: ['turn-9'] })]), { changes: true });
  await save(store, draft('There', [{ id: 'task:e', status: 'done' }, { id: 'fact:x', text: 'So.', who: 'builder', source: ['turn-9'] }, task('other', 'Do it otherwise.', { source: ['turn-9'] })]), { changes: true, branch: 'side' });
  await save(store, draft('Later there'), { changes: true, branch: 'side' });
  const there = await diff(store, 'main', 'side');
  assert.deepEqual([ids(there.new), there.by_source.map(({ old, now, source }) => [old.id, now.id, source])], [['fact:x', 'task:a', 'task:b', 'task:c'], [['task:new', 'task:other', ['turn-9']]]]);
  assert.deepEqual(there.gone.map(({ id, status }) => [id, status]), [['task:e', 'done']]);
  assert.match((await cli(['diff', 'main', 'side', '--store', store.dir])).out, /same source task:new and task:other {2}\(turn-9\)\n {4}- text: Do it anew\.\n {4}\+ text: Do it otherwise\./);
  await merge(store, 'side');
  await save(store, draft('Last'), { changes: true });
  const { gone, by_source } = await diff(store, 'main~4', 'main');
  assert.deepEqual(gone.map(({ id, status, reason }) => [id, status, reason]), [
    ['task:a', 'done', null], ['task:b', 'dropped', 'Nobody needs it.'], ['task:c', 'taken_back', 'It was wrong.'], ['task:d', 'superseded', 'By task:new.'], ['task:e', 'done', null],
  ]);
  assert.deepEqual(by_source, []);
  assert.match((await cli(['diff', 'main~4', 'main', '--store', store.dir])).out, /gone {8}task:a {2}\[done\] {2}Do a\.\n.*\n.*\ngone {8}task:d {2}\[superseded\] {2}Do d\. \(By task:new\.\)\n/);
  // Backwards nothing ended: it was not there yet.
  assert.deepEqual((await diff(store, 'main', 'main~4')).gone.map(({ id, status }) => [id, status]), [['fact:x', 'holds'], ['task:new', 'open'], ['task:other', 'open']]);
});

test('20 savers at once on one branch: 20 checkpoints in a line, none lost', async () => {
  const store = await newStore();
  await save(store, draft('Start', [task('start')]));
  const results = await Promise.all(
    Array.from({ length: 20 }, (_, n) =>
      // Half of them give a whole list that knows nothing of the others.
      cli(['save', ...(n % 2 ? ['--changes'] : []), '--store', store.dir], { input: JSON.stringify(draft(`Saver ${n}`, [task(`from-${n}`)])) }),
    ),
  );
  assert.deepEqual(results.map(({ code, err }) => [code, err]), results.map(() => [0, '']));
  const entries = await log(store);
  assert.equal(entries.length, 21);
  assert.ok(entries.every((entry, index) => index === 20 || (entry.parents.length === 1 && entry.parents[0] === entries[index + 1]!.id)));
  assert.equal(new Set(entries.map((entry) => entry.title)).size, 21);
  assert.equal((await show(store)).items.length, 21);
  assert.deepEqual(await verified(store), { ok: true, checkpoints: 21, problems: [], without_event: 0 });
});

test('blame goes through ten checkpoints and names who said it', async () => {
  const store = await newStore();
  for (let n = 1; n <= 10; n++) {
    const said = n === 1 ? { who: 'Ingrid', quote: 'Send them.', sure: 'said' as const } : n === 6 ? { who: 'Osman', quote: 'In two steps.', text: 'Send in two steps.' } : {};
    const items = [task(`other-${n}`), ...(n === 1 ? [task('mail', 'Send mails.', said)] : n === 6 ? [{ id: 'task:mail', ...said }] : [])];
    await save(store, draft(`Number ${n}`, items), { changes: true });
  }
  const found = await blame(store, 'task:mail');
  assert.deepEqual(found.map(({ did, title, item }) => [did, title, item.who, item.quote]), [
    ['brought', 'Number 1', 'Ingrid', 'Send them.'],
    ['changed', 'Number 6', 'Osman', 'In two steps.'],
  ]);
  assert.equal((await refusal(blame(store, 'task:mai'))).code, 'NOT_FOUND');
});

test('blame names the agent as the envelope does, also when git cuts the name', async () => {
  const store = await newStore();
  const names = ['Bot <x> v1.', '<>'];
  for (const [n, name] of names.entries()) await save(store, draft(`By ${n}`, [task('a', `Do a, step ${n}.`)], { agent: { name, model: null } }), { changes: true });
  assert.deepEqual((await blame(store, 'task:a')).map(({ agent }) => agent), names);
  assert.equal((await tryGit(store.dir, ['log', '--reverse', '--format=%an', 'main'])).out.toString(), 'Bot x v1\nagent\n');
});

test('what is taken back stays visible once', async () => {
  const store = await newStore();
  await save(store, draft('First', [{ id: 'fact:a', text: 'The sky is green.', who: 'builder' }, task('b')]));
  const made = await takeBack(store, 'fact:a', { reason: 'Nobody\nlooked.' });
  assert.deepEqual(made.counts, { new: 0, changed: 0, closed: 0, taken_back: 1 });
  const { items, state } = await show(store);
  assert.deepEqual([items[0]!.status, items[0]!.reason], ['taken_back', 'Nobody looked.']);
  assert.match(state, /Taken back since this was written: The sky is green\./);
  assert.equal((await refusal(takeBack(store, 'fact:a', { reason: 'again' }))).code, 'EXISTS');
  await save(store, draft('Third'), { changes: true });
  assert.deepEqual(ids((await show(store)).items), ['task:b']);
  assert.equal((await refusal(takeBack(store, 'fact:a', { reason: 'again' }))).code, 'NOT_FOUND');
  // Plain JavaScript can leave the reason out.
  for (const options of [{ reason: ' ' }, {}, undefined]) assert.equal((await refusal(takeBack(store, 'task:b', options as { reason: string }))).code, 'FORM');
  assert.equal((await blame(store, 'fact:a')).at(-1)!.did, 'taken back');
});

test('branches start, are listed, and names are checked before they reach git', async () => {
  const store = await newStore();
  assert.equal((await refusal(startBranch(store, 'early'))).code, 'NOT_FOUND');
  const { id } = await save(store, draft('First'));
  await startBranch(store, 'side/one');
  await save(store, draft('On the side'), { branch: 'side/one' });
  assert.deepEqual((await branches(store)).map((branch) => branch.name), ['main', 'side/one']);
  assert.equal((await branches(store))[0]!.id, id);
  assert.equal((await refusal(startBranch(store, 'side/one'))).code, 'EXISTS');
  assert.match((await refusal(startBranch(store, 'side'))).message, /in the way/);
  assert.equal((await refusal(save(store, draft('x'), { branch: 'nowhere' }))).code, 'NOT_FOUND');
  for (const name of ['--force', 'a..b', 'x;y', '$(x)', '../../x', 'HEAD']) assert.equal((await refusal(startBranch(store, name))).code, 'FORM', name);
  assert.deepEqual((await graph(store)).map((entry) => entry.branch), ['side/one', 'main']);
  assert.equal((await drawnLog(store)).filter(({ entry }) => entry !== null).length, 2);
});

test("the user's own git settings change nothing", async () => {
  const home = folder();
  const hooks = join(home, 'hooks');
  mkdirSync(join(home, 'templates', 'hooks'), { recursive: true });
  mkdirSync(hooks);
  const trap = `#!/bin/sh\ntouch "${join(home, 'trapped')}"\nexit 1\n`;
  for (const place of [hooks, join(home, 'templates', 'hooks')]) {
    for (const hook of ['pre-commit', 'commit-msg', 'reference-transaction', 'post-update']) {
      writeFileSync(join(place, hook), trap);
      chmodSync(join(place, hook), 0o755);
    }
  }
  const settings = [
    '[commit]\ngpgsign = true\n[gpg]\nprogram = /bin/false\n[user]\nsigningkey = nobody\nname = Real Person\nemail = real@person.example',
    `[core]\nhooksPath = ${hooks}\nautocrlf = true\nbare = false\n[init]\ndefaultBranch = trunk\ntemplateDir = ${join(home, 'templates')}`,
    '[log]\nshowSignature = true\ndate = relative\n[color]\nui = always\n[safe]\nbareRepository = explicit\n[i18n]\ncommitEncoding = ISO-8859-1',
    // No setting of ours goes before this one, and git ends when it reads it.
    '[core]\ncompression = none\n',
  ].join('\n');
  writeFileSync(join(home, '.gitconfig'), settings);
  const elsewhere = join(home, 'elsewhere');
  const env = {
    HOME: home,
    XDG_CONFIG_HOME: home,
    GIT_CONFIG_GLOBAL: join(home, '.gitconfig'),
    GIT_DIR: elsewhere,
    GIT_WORK_TREE: elsewhere,
    GIT_INDEX_FILE: elsewhere,
    GIT_OBJECT_DIRECTORY: elsewhere,
    GIT_AUTHOR_NAME: 'Real Person',
    GIT_DEFAULT_HASH: 'sha256',
    GIT_CONFIG_COUNT: '1',
    GIT_CONFIG_KEY_0: 'core.hooksPath',
    GIT_CONFIG_VALUE_0: hooks,
  };
  const cwd = folder();
  const steps = [['init'], ['save'], ['branch', 'side'], ['save', '--branch', 'side'], ['merge', 'side'], ['log'], ['log', '--graph'], ['verify']];
  for (const args of steps) {
    const input = args[0] === 'save' ? JSON.stringify(draft('Grüße', [task('a')])) : '';
    const { code, err } = await cli(args, { cwd, env, input });
    assert.deepEqual([code, err], [0, ''], args.join(' '));
  }
  const store = join(cwd, '.checkpoint');
  assert.equal(readFileSync(join(store, 'HEAD'), 'utf8'), 'ref: refs/heads/main\n');
  const raw = (await tryGit(store, ['cat-file', 'commit', 'main'])).out.toString();
  assert.doesNotMatch(raw, /gpgsig|Real Person/);
  assert.equal((await run('ls', [home])).out.includes('trapped'), false);
});

test('of several that make a store at the same moment one makes it, and nothing is emptied', async () => {
  for (let round = 0; round < 5; round++) {
    const dir = join(folder(), 'store');
    const all = await Promise.all(Array.from({ length: 4 }, () => cli(['init', dir])));
    assert.deepEqual(all.map(({ code, err }) => `${code} ${err}`).toSorted(), ['0 ', ...Array.from({ length: 3 }, () => '1 There is a store already.\n')]);
    assert.equal((await run('ls', ['-A', dir])).out.includes('init.'), false);
  }
  // In one process they meet more closely. Whichever made it goes on at once.
  const dir = join(folder(), 'store');
  const rules = '{"rules": [{"name": "client", "words": ["Blue Heron"]}]}';
  const both = await Promise.allSettled([1, 2].map(() => initStore(dir).then(() => writeFileSync(join(dir, 'rules.json'), rules))));
  assert.deepEqual(both.map((one) => (one.status === 'rejected' ? one.reason.message : 'made')).toSorted(), ['There is a store already.', 'made']);
  assert.equal(readFileSync(join(dir, 'rules.json'), 'utf8'), rules);
  const other = folder();
  writeFileSync(join(other, 'notes.txt'), 'mine');
  assert.match((await refusal(initStore(other))).message, /not empty/);
  assert.equal((await run('ls', ['-A', other])).out, 'notes.txt\n');
});

const loose = async (store: Store): Promise<number> => Number(/^count: (\d+)$/m.exec((await tryGit(store.dir, ['count-objects', '-v'])).out.toString())![1]);

test('a store with many loose objects is packed by save, also when many save at once, and nothing is lost', async () => {
  const store = await newStore();
  for (let n = 0; n < 59; n++) await save(store, draft(`Step ${n}`, [task(`t${n}`)], { recorded: at(n) }), { changes: true });
  assert.equal(await loose(store), 59 * 5);
  // An object that no branch reaches yet, as a save has it for a moment.
  const waiting = (await tryGit(store.dir, ['hash-object', '-w', '--stdin'], 'not reached yet')).out.toString().trim();
  const before = readdirSync(join(store.dir, 'objects'), { recursive: true, encoding: 'utf8' }).filter((name) => /^[0-9a-f]{2}\W/.test(name));
  assert.equal(before.length, 59 * 5 + 1);
  // What a packing left that was killed a while ago, and the file of one that still runs.
  const [half, young] = ['tmp_pack_half', 'tmp_pack_young'].map((name) => join(store.dir, 'objects/pack', name)) as [string, string];
  for (const file of [half, young]) writeFileSync(file, 'PACK');
  utimesSync(half, new Date(Date.now() - 11 * 60_000), new Date(Date.now() - 11 * 60_000));
  const all = await Promise.all(Array.from({ length: 20 }, (_, n) => cli(['save', '--changes', '--store', store.dir], { input: JSON.stringify(draft(`Saver ${n}`, [task(`from-${n}`)])) })));
  assert.deepEqual(new Set(all.map(({ code, err }) => `${code}${err}`)), new Set(['0']));
  // How many new ones lie there by now depends on how often two of the savers met.
  assert.deepEqual(before.filter((name) => existsSync(join(store.dir, 'objects', name))), []);
  assert.equal((await tryGit(store.dir, ['cat-file', '-p', waiting])).out.toString(), 'not reached yet');
  assert.deepEqual([(await log(store)).length, (await show(store)).items.length], [79, 79]);
  assert.deepEqual(await verified(store), { ok: true, checkpoints: 79, problems: [], without_event: 0 });
  assert.deepEqual([join(store.dir, 'packing'), half, young].map((file) => existsSync(file)), [false, false, true]);
});

test('a save writes again what git could not write while the store was packed, and names a fault that stays', { skip: process.platform === 'win32' || process.getuid?.() === 0 }, async () => {
  const store = await newStore();
  await save(store, draft('First', [task('a')]));
  const real = (await run('sh', ['-c', 'command -v git'])).out.trim();
  const bin = folder();
  // Before git stands a program that lets the first writing of each kind meet folders into which nobody can write, as
  // when they go at that moment. What git says and with which code it ends is its own.
  const meets = `if mkdir "${bin}/$what" 2>/dev/null; then chmod -R a-w "$GIT_DIR/objects"; '${real}' "$@"; code=$?; chmod -R u+w "$GIT_DIR/objects"; exit $code; fi`;
  const always = `echo "$what" >> '${bin}/calls'; echo 'error: No space left on device' >&2; exit 1`;
  const stand = (kinds: string, does: string): void =>
    writeFileSync(join(bin, 'git'), `#!/bin/sh\nfor what in ${kinds}; do case " $* " in *" $what "*) ${does};; esac; done\nexec '${real}' "$@"\n`, { mode: 0o755 });
  const path = process.env['PATH'];
  process.env['PATH'] = `${bin}:${path}`;
  try {
    stand('hash-object mktree commit-tree', meets);
    await save(store, draft('Second', [task('b')]), { changes: true });
    assert.deepEqual(readdirSync(bin).toSorted(), ['commit-tree', 'git', 'hash-object', 'mktree']);
    stand('commit-tree', always);
    assert.equal((await refusal(save(store, draft('Third'), { changes: true }))).message, 'git commit-tree failed: error: No space left on device. Nothing was saved.');
    assert.equal(readFileSync(join(bin, 'calls'), 'utf8'), 'commit-tree\n'.repeat(5));
  } finally {
    process.env['PATH'] = path;
  }
  assert.deepEqual((await log(store)).map(({ title }) => title), ['Second', 'First']);
  assert.equal((await verify(store)).ok, true);
});

test('verify looks again before it names a fault, because a save may be packing the store', { skip: process.platform === 'win32' }, async () => {
  const store = await newStore();
  await save(store, draft('First', [task('a')]));
  const real = (await run('sh', ['-c', 'command -v git'])).out.trim();
  const bin = folder();
  // Before git stands a program that fails at the looks 1, 2, 4, 5 and 6, as git does when a file goes that it has just listed.
  writeFileSync(
    join(bin, 'git'),
    `#!/bin/sh\ncase " $* " in *" fsck "*) echo >> '${bin}/looks'; case $(($(wc -l < '${bin}/looks'))) in [12456]) echo 'error: file.idx: No such file or directory' >&2; exit 2;; esac;; esac\nexec '${real}' "$@"\n`,
    { mode: 0o755 },
  );
  const path = process.env['PATH'];
  process.env['PATH'] = `${bin}:${path}`;
  try {
    assert.equal((await verify(store)).ok, true);
    assert.deepEqual((await verify(store)).problems, [{ checkpoint: null, problem: 'git fsck finds a fault: error: file.idx: No such file or directory' }]);
  } finally {
    process.env['PATH'] = path;
  }
});

test('when the packing fails, the save has still worked', { skip: process.getuid?.() === 0 }, async () => {
  const store = await newStore();
  for (let n = 0; n < 310; n += 50) await Promise.all(Array.from({ length: 50 }, (_, at) => tryGit(store.dir, ['hash-object', '-w', '--stdin'], `piece ${n + at}`)));
  const packs = join(store.dir, 'objects/pack');
  chmodSync(packs, 0o500);
  try {
    assert.equal((await cli(['save', '--store', store.dir], { input: JSON.stringify(draft('First', [task('a')])) })).err, '');
  } finally {
    chmodSync(packs, 0o700);
  }
  assert.ok((await loose(store)) > 300);
  await save(store, draft('Second'), { changes: true });
  assert.deepEqual([await loose(store), (await log(store)).length, (await verify(store)).ok], [0, 2, true]);
});

test('a folder without the right to write and a store.json that cannot be read are named', { skip: process.getuid?.() === 0 }, async () => {
  const closed = folder();
  chmodSync(closed, 0o500);
  for (const dir of [closed, join(closed, 'store')]) assert.match((await cli(['init', dir])).err, /^The store cannot be made here: there is no right to write in this folder\.\n$/);
  chmodSync(closed, 0o700);
  const { dir } = await newStore();
  chmodSync(join(dir, 'store.json'), 0o000);
  assert.match((await cli(['log', '--store', dir])).err, /^The store cannot be opened: its file store\.json cannot be read\./);
  chmodSync(join(dir, 'store.json'), 0o600);
  for (const [text, message] of [['{"format"', /not valid JSON/], ['null', /does not have the form/]] as const) {
    writeFileSync(join(dir, 'store.json'), text);
    assert.match((await cli(['log', '--store', dir])).err, message);
  }
  assert.match((await cli(['log', '--store', folder()])).err, /^There is no store here\./);
});

test('a store inside a code repository does not show up there', async () => {
  const code = folder();
  await run('git', ['init', '-q'], { cwd: code });
  await initStore(join(code, '.checkpoint'));
  assert.equal((await run('git', ['status', '--porcelain'], { cwd: code })).out, '');
});

test('verify finds damage, a foreign commit and a tree that was changed by hand', async () => {
  const store = await newStore();
  const { id } = await save(store, draft('First', [task('a')]));
  const git = async (args: string[], input?: string): Promise<string> => (await tryGit(store.dir, ['-c', 'user.name=x', '-c', 'user.email=x@x.invalid', ...args], input)).out.toString().trim();
  const message = await git(['log', '-1', '--format=%B', id]);
  const files = await git(['ls-tree', id]);
  const blob = await git(['hash-object', '-w', '--stdin'], 'more');
  const wider = await git(['mktree'], `${files}\n100644 blob ${blob}\tmore.txt\n`);
  await git(['update-ref', 'refs/heads/wider', await git(['commit-tree', wider, '-m', message])]);
  const emptied = await git(['mktree'], files.replace(/blob \w+\titems/, `blob ${await git(['hash-object', '-w', '--stdin'], '')}\titems`));
  await git(['update-ref', 'refs/heads/emptied', await git(['commit-tree', emptied, '-p', id, '-m', message])]);
  await git(['update-ref', 'refs/heads/foreign', await git(['commit-tree', wider, '-m', 'hello'])]);
  const { ok, problems } = await verify(store);
  assert.equal(ok, false);
  assert.ok(problems.every((entry) => entry.checkpoint !== id));
  assert.equal(new Set(problems.map((entry) => entry.checkpoint)).size, 3);
  chmodSync(join(store.dir, 'objects', blob.slice(0, 2), blob.slice(2)), 0o644);
  writeFileSync(join(store.dir, 'objects', blob.slice(0, 2), blob.slice(2)), 'broken');
  assert.ok((await verify(store)).problems.some(({ problem }) => problem.startsWith('git fsck')));
});

test('verify names each checkpoint with something behind its message, because push and log point there', async () => {
  await Promise.all(['\u0001', '\u0001Hidden words', '\n\u0001\nHidden words', '\n\n\u0001a\u0001b\u0001', '\u0001\u0000Hidden words', '\u0000Hidden words'].map(async (more) => {
    // Each in a store of its own, because git names only the first fault that it finds.
    const store = await newStore();
    const { id } = await save(store, draft('First', [task('a')]));
    const text = (await tryGit(store.dir, ['cat-file', 'commit', id])).out.toString();
    const made = (await tryGit(store.dir, ['hash-object', '-t', 'commit', '-w', '--literally', '--stdin'], `${text}${more}`)).out.toString().trim();
    await tryGit(store.dir, ['update-ref', 'refs/heads/main', made]);
    const { ok, checkpoints, problems } = await verify(store);
    assert.deepEqual([ok, checkpoints], [false, 1], JSON.stringify(more));
    // git itself names a zero, and gives nothing of what is behind it.
    if (!more.includes('\0')) assert.deepEqual(problems, [{ checkpoint: made, problem: 'The commit message does not say the same as the tree.' }]);
    else assert.ok(problems.some(({ problem }) => problem.includes('git fsck') && problem.includes(made)), JSON.stringify(problems));
    assert.doesNotMatch(JSON.stringify(problems), /Hidden/);
    if (!more.startsWith('\0')) for (const work of [() => log(store), () => graph(store), () => blame(store, 'task:a')]) assert.match((await refusal(work)).message, /`checkpoint verify` names it/);
  }));
});
