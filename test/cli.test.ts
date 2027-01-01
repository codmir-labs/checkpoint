import assert from 'node:assert/strict';
import { chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { delimiter, dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { blame, brief, graph, openStore, save, show } from '../src/index.ts';
import { cli, draft, folder, newStore, program, run, task, verified } from './help.ts';

const root = fileURLToPath(new URL('../..', import.meta.url));

test('wrong use gives code 2 and one sentence, a refusal gives code 1', async () => {
  const cwd = folder();
  for (const args of [['paint'], ['show', '--limit', '3'], ['diff'], ['log', '--limit', 'many'], ['log', '--nonsense'], ['take-back', 'task:a'], ['merge', 'x', '--take', 'all']]) {
    await cli(['init'], { cwd });
    const { code, out, err } = await cli(args, { cwd });
    assert.deepEqual([code, out], [2, ''], args.join(' '));
    assert.match(err, /^[^\n]+\n$/, args.join(' '));
  }
  const nowhere = await cli(['log'], { cwd: folder() });
  assert.deepEqual([nowhere.code, nowhere.err], [1, 'There is no store here. `checkpoint init` makes one.\n']);
  assert.match((await cli(['help'])).out, /checkpoint save/);
});

test('brief before the first checkpoint says so and is no fault, and --version is that of the package', async () => {
  const cwd = folder();
  await cli(['init'], { cwd });
  const sentence = 'There is no checkpoint yet, so there is nothing to hand over.';
  for (const args of [['brief'], ['brief', 'main'], ['brief', '--for', 'reviewer']]) assert.deepEqual(await cli(args, { cwd }), { code: 0, out: `${sentence}\n`, err: '' });
  assert.deepEqual(JSON.parse((await cli(['brief', '--json'], { cwd })).out), { note: sentence, checkpoint: null });
  assert.equal((await cli(['events'], { cwd })).out, '');
  assert.equal((await cli(['brief', 'side'], { cwd })).code, 1);
  assert.equal((await cli(['brief'], { cwd: folder() })).code, 1);
  const { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { version: string };
  assert.deepEqual(await cli(['--version']), { code: 0, out: `${version}\n`, err: '' });
});

test('the store is found from a folder below, and --json gives data', async () => {
  const cwd = folder();
  await cli(['init'], { cwd });
  const file = join(cwd, 'draft.json');
  writeFileSync(file, JSON.stringify(draft('First', [task('a')])));
  const saved = JSON.parse((await cli(['save', file, '--json'], { cwd })).out);
  assert.deepEqual(Object.keys(saved), ['id', 'branch', 'title', 'counts', 'left_out', 'kept', 'still_taken_back', 'still_superseded', 'quoted_as_inferred']);
  await run('mkdir', ['-p', join(cwd, 'a', 'b')]);
  const shown = JSON.parse((await cli(['show', '--json'], { cwd: join(cwd, 'a', 'b') })).out);
  assert.equal(shown.id, saved.id);
  assert.equal(JSON.parse((await cli(['log', '--json'], { cwd })).out).length, 1);
  assert.equal(JSON.parse((await cli(['branch', '--json'], { cwd })).out)[0].name, 'main');
  assert.equal(JSON.parse((await cli(['blame', 'task:a', '--json'], { cwd })).out)[0].agent, 'builder');
  assert.equal(JSON.parse((await cli(['verify', '--json'], { cwd })).out).ok, true);
});

test('--delete-draft deletes the draft when it is saved, and only then', async () => {
  const cwd = folder();
  await cli(['init'], { cwd });
  const [file, other] = [join(cwd, 'draft.json'), join(cwd, 'other.json')];
  const saving = (...more: string[]): ReturnType<typeof cli> => cli(['save', '--changes', '--delete-draft', ...more], { cwd, input: readFileSync(other, 'utf8') });
  const text = JSON.stringify(draft('First', [task('a')]));
  writeFileSync(other, text);

  for (const bad of ['{"envelope": ', JSON.stringify(draft('', []))]) {
    writeFileSync(file, bad);
    assert.equal((await saving('draft.json')).code, 1);
    assert.equal(readFileSync(file, 'utf8'), bad, 'refused');
  }
  writeFileSync(file, text);
  assert.equal((await saving('draft.json', '--store', join(cwd, 'nowhere'))).code, 1);
  assert.ok(existsSync(file), 'failed');
  // The second time nothing is new, and that is a checkpoint too.
  for (const count of ['1 new', 'no change']) {
    writeFileSync(file, text);
    const { code, out, err } = await saving('draft.json');
    assert.deepEqual([code, out.includes(`(${count})`), err, existsSync(file)], [0, true, '', false], count);
  }

  for (const args of [['save', '--delete-draft', 'other.json'], ['save', '--changes', '--delete-draft'], ['save', '--changes', '--delete-draft', '-'], ['save', '--changes', '--delete-draft', '--written', 'other.json']]) {
    const { code, err } = await cli(args, { cwd, input: text });
    assert.deepEqual([code, err], [2, '--delete-draft goes with --changes and the file of a draft. `checkpoint help` shows all commands.\n'], args.join(' '));
  }
  assert.equal(JSON.parse((await cli(['log', '--json'], { cwd })).out).length, 2);
  // Without the option the file stays.
  assert.equal((await cli(['save', '--changes', 'other.json'], { cwd })).code, 0);
  assert.equal(readFileSync(other, 'utf8'), text);
});

test('--delete-draft takes a link and not its target, and a file that stays is no fault', { skip: process.platform === 'win32' || process.getuid?.() === 0 }, async () => {
  const cwd = folder();
  await cli(['init'], { cwd });
  const text = JSON.stringify(draft('First', [task('a')]));
  writeFileSync(join(cwd, 'target.json'), text);
  symlinkSync('target.json', join(cwd, 'link.json'));
  assert.equal((await cli(['save', '--changes', '--delete-draft', 'link.json'], { cwd })).code, 0);
  assert.deepEqual([lstatSync(join(cwd, 'link.json'), { throwIfNoEntry: false }), readFileSync(join(cwd, 'target.json'), 'utf8')], [undefined, text]);

  const shut = join(cwd, 'shut');
  mkdirSync(shut);
  writeFileSync(join(shut, 'draft.json'), text);
  chmodSync(shut, 0o500);
  const { code, out, err } = await cli(['save', '--changes', '--delete-draft', 'shut/draft.json', '--json'], { cwd });
  chmodSync(shut, 0o700);
  assert.deepEqual([code, err, existsSync(join(shut, 'draft.json'))], [0, 'The checkpoint is saved, but the file of the draft could not be deleted.\n', true]);
  assert.equal(JSON.parse((await cli(['show', '--json'], { cwd })).out).id, JSON.parse(out).id);
});

test('all JSON that is stored or printed names its fields in snake_case', async () => {
  const cwd = folder();
  const chat = join(cwd, 'chat.jsonl');
  writeFileSync(chat, `${JSON.stringify({ type: 'user', uuid: 'turn-1', message: { content: 'Hello.' } })}\n`);
  const full = { time: { worked_ms: 1, waited_ms: 1 }, use: { turns: 1, input_tokens: 1, output_tokens: 1, cached_tokens: 1 } };
  const input = JSON.stringify(draft('First', [task('a')], full));
  const change = (text: string): string => JSON.stringify(draft('Next', [task('a', text)]));
  const names = new Set<string>();
  const collect = (value: unknown): void => {
    if (typeof value !== 'object' || value === null) return;
    if (!Array.isArray(value)) Object.keys(value).forEach((name) => names.add(name));
    Object.values(value).forEach(collect);
  };
  const steps: [string[], string?][] = [
    [['init', '--json']], [['save', '--json'], input], [['branch', 'side', '--json']], [['save', '--json'], change('Ours.')], [['save', '--branch', 'side', '--json'], change('Theirs.')],
    [['merge', 'side', '--json']], [['merge', 'side', '--both', '--json']], [['take-back', 'task:a', '--reason', 'Wrong.', '--json']],
    [['log', '--json']], [['show', 'main~3', '--json']], [['diff', 'main', '--json']], [['brief', '--json', '--words', '130']], [['blame', 'task:a', '--json']], [['graph']], [['verify', '--json']],
    [['unread', '--json']], [['bitrate', '--ahead', '5', '--json']], [['seen', '--json']],
    [['read', 'claude-code', chat]],
  ];
  for (const [args, text] of steps) {
    const { out, err } = await cli(args, { cwd, ...(text && { input: text }) });
    assert.equal(err, '', args.join(' '));
    collect(JSON.parse(out));
  }
  collect((await cli(['events'], { cwd })).out.trim().split('\n').map((line) => JSON.parse(line)));
  for (const name of ['worked_ms', 'cached_tokens', 'left_out', 'taken_back', 'age_ms', 'by_group', 'without_event', 'broken_lines', 'turn_byte', 'changed_by']) assert.ok(names.has(name), name);
  assert.deepEqual([...names].filter((name) => !/^[a-z]+(_[a-z]+)*$/.test(name)), []);
});

test('the example of a working day: 12 checkpoints, 3 branches, 2 merges, one memory taken back', async () => {
  const dir = join(folder(), 'day');
  const loaded = await run(process.execPath, [join(root, 'examples/load.mjs'), dir]);
  assert.deepEqual([loaded.code, loaded.err], [0, '']);
  const store = openStore(dir);
  const entries = await graph(store);
  assert.equal(entries.length, 12);
  assert.equal(new Set(entries.map((entry) => entry.branch)).size, 3);
  assert.equal(entries.filter((entry) => entry.parents.length === 2).length, 2);
  assert.equal(entries.reduce((sum, entry) => sum + entry.counts.taken_back, 0), 1);
  assert.deepEqual((await blame(store, 'fact:mail-limit')).map(({ did, branch, agent }) => [did, branch, agent]), [['brought', 'mail', 'mailer'], ['taken back', 'main', 'builder']]);
  assert.equal((await show(store)).envelope.left_out.keys, 0);
  assert.deepEqual(await verified(store), { ok: true, checkpoints: 12, problems: [], without_event: 0 });
  // Every row of the made-up record lies beside one of its checkpoints.
  const kept = await Promise.all(entries.map(async ({ id }) => (await show(store, id)).record_rows ?? 0));
  assert.equal(kept.reduce((sum, count) => sum + count), readFileSync(join(root, 'examples/own-computer/record.jsonl'), 'utf8').trim().split('\n').length);

  const again = await run(process.execPath, [join(root, 'examples/load.mjs'), dir]);
  assert.match(again.err, /is a store already\. Remove the folder to have the day made anew\./);
  writeFileSync(join(dir, 'store.json'), '{"format":"checkpoint-store/0.0","id":"old"}');
  const old = await run(process.execPath, [join(root, 'examples/load.mjs'), dir]);
  assert.match(old.err, /is a store of another version\. Remove the folder and run this again\./);
});

test('the twelve questions about the made-up day can be answered from its brief', async () => {
  const list = JSON.parse(readFileSync(join(root, 'bench/questions.json'), 'utf8')) as { kind: string; question: string; answer: string }[];
  assert.equal(list.length, 12);
  assert.equal(new Set(list.map(({ question }) => question)).size, 12);
  const store = join(folder(), 'day');
  assert.equal((await run(process.execPath, [join(root, 'examples/load.mjs'), store])).code, 0);
  const { out } = await run(process.execPath, [join(root, 'dist/cli.js'), 'brief', '--store', store]);
  // Not a proof, but what an answer names has to stand there at least.
  for (const { answer } of list) {
    for (const name of answer.match(/\d+(?:\.\d+)?|\b(?:Ingrid|Osman|spam|password|cents|phone|provider|bank|pictures|pause|attack)\b/g) ?? []) assert.ok(out.includes(name), `${name}: ${answer}`);
  }
});

test('what the README and docs/COMMANDS.md show of the example day is what the commands print', async () => {
  const store = join(folder(), 'day');
  await run(process.execPath, [join(root, 'examples/load.mjs'), store]);
  const readme = readFileSync(join(root, 'README.md'), 'utf8');
  const more = readFileSync(join(root, 'docs/COMMANDS.md'), 'utf8');
  assert.ok(readme.includes(`\n\`\`\`\n${(await cli(['log', '--graph', '--store', store])).out}\`\`\`\n`), 'the graph');
  const { out } = await cli(['brief', '--store', store]);
  const shown = readme.split('\n').filter((line) => /^- \[\w+:/.test(line));
  assert.ok(shown.length >= 3);
  for (const line of shown) assert.ok(out.includes(`${line}\n`), line);
  const other = await newStore();
  await save(other, draft('First', [], { happened: { from: '2026-03-02T09:10:00-08:00', to: '2026-03-02T10:30:00-08:00' }, recorded: '2026-03-02T10:38:00-08:00' }));
  const { text } = await brief(other, { now: new Date('2026-03-02T18:41:00Z') });
  assert.ok(more.includes(`\n${/The work was .*/.exec(text)![0]}\n`), 'the line about the time');
  const [, question] = /`checkpoint find "([^"]+)"`/.exec(more)!;
  const found = (await cli(['find', question!, '--store', store])).out;
  const lines = more.split('\n').filter((line) => /^2026-\S+ \S+ UTC {2}[a-z]+ {2}[0-9a-f]{10} /.test(line));
  assert.equal(lines.length, 2);
  for (const line of lines) assert.ok(found.includes(`${line}\n`), line);
});

test('both examples of the README really run, one after the other', async () => {
  const readme = readFileSync(join(root, 'README.md'), 'utf8');
  const [first, second] = [...readme.matchAll(/```sh\n(checkpoint [\s\S]*?)```/g)].map(([, script]) => script!);
  const cwd = folder();
  const env = { PATH: `${dirname(program())}${delimiter}${process.env['PATH']}` };
  const { code, out, err } = await run('sh', ['-e', '-c', first!], { cwd, env });
  assert.deepEqual([code, err], [0, '']);
  assert.match(out, /## Where it stands[\s\S]*## Open work\n\n- \[task:invite-mail\]/);

  const then = await run('sh', ['-e', '-c', second!], { cwd, env });
  assert.deepEqual([then.code, then.err], [0, '']);
  assert.match(then.out, /^Saved [0-9a-f]{10} on main: Invite mails are sent \(1 new, 1 closed\)\n$/);
  const after = await brief(openStore(join(cwd, '.checkpoint')));
  // What the second draft does not name still holds.
  assert.deepEqual([after.open, after.decisions, after.finished].map((items) => items.map(({ id }) => id)), [['task:reminder'], ['decision:plain-text'], ['task:invite-mail']]);
});

test('save says once which quotes stand as concluded by the agent, and what to write when a person said it', async () => {
  const cwd = folder();
  await cli(['init'], { cwd });
  const quoted = (id: string, more: object = {}): object => ({ id, text: 'Mails are plain text.', who: 'Ingrid', quote: 'No pictures please.', reason: 'They land in the spam folder.', ...more });
  const saving = (items: object[], ...more: string[]): ReturnType<typeof cli> => cli(['save', '--changes', ...more], { cwd, input: JSON.stringify({ envelope: { title: 'Mails', agent: { name: 'builder' } }, state: 'It stands.', items }) });
  const hint = /\d+ items? ha(?:s|ve) a quote and no "sure"/g;

  const one = await saving([quoted('decision:plain')]);
  assert.deepEqual([one.code, one.err], [0, '']);
  assert.ok(one.out.endsWith('\n1 item has a quote and no "sure", so it is saved as concluded by the agent: decision:plain. When a person said it, save it again with --changes and "sure": "said".\n'), one.out);
  assert.match((await cli(['brief'], { cwd })).out, /Not confirmed, the agent concluded it\./);
  // What it says to do is enough, and then it is quiet, also when a later draft gives other words.
  for (const item of [{ id: 'decision:plain', sure: 'said' }, { id: 'decision:plain', quote: 'None at all.' }]) assert.doesNotMatch((await saving([item])).out, hint);
  assert.doesNotMatch((await cli(['brief'], { cwd })).out, /agent concluded it/);

  const more = await saving([quoted('rule:a'), quoted('rule:b'), quoted('rule:c', { sure: 'inferred' }), quoted('rule:d', { quote: null }), quoted('rule:e', { sure: 'done' })]);
  assert.deepEqual([more.code, more.out.match(hint)], [0, ['2 items have a quote and no "sure"']]);
  assert.match(more.out, /by the agent: rule:a, rule:b\. .* save them again/);
  const json = await saving([quoted('rule:f'), quoted('rule:g', { sure: 'said' })], '--json');
  assert.deepEqual([json.code, json.err, JSON.parse(json.out).quoted_as_inferred], [0, '', ['rule:f']]);

  // What did not count was not saved, so nothing is said of it.
  await cli(['take-back', 'rule:a', '--reason', 'It was wrong.'], { cwd });
  const gone = await saving([quoted('rule:a')]);
  assert.match(gone.out, /taken back earlier and stays so: rule:a/);
  assert.doesNotMatch(gone.out, hint);
});

test('a file that is not there is named as it was given, and a draft in its place is not repeated', async () => {
  const cwd = folder();
  await cli(['init'], { cwd });
  for (const args of [['save', 'my notes/draft.json'], ['save', '--written', 'my notes/draft.json'], ['merge', 'main', '--state', 'my notes/draft.json']]) {
    assert.deepEqual(await cli(args, { cwd }), { code: 1, out: '', err: 'There is no file at this place: my notes/draft.json\n' }, args[1]);
  }
  for (const text of ['{"state": "Blue Heron"}', ' [\n"Blue Heron"]']) {
    const { code, err } = await cli(['save', text], { cwd });
    assert.deepEqual([code, err], [1, 'This is no name of a file. Give the name of one, or the text itself on stdin.\n']);
  }
});
