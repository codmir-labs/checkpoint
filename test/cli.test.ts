import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { delimiter, dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { blame, brief, graph, openStore, save, show, verify } from '../src/index.ts';
import { cli, draft, folder, newStore, run, task } from './help.ts';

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
  assert.deepEqual(Object.keys(saved), ['id', 'branch', 'title', 'counts', 'left_out', 'kept', 'still_taken_back', 'still_superseded']);
  await run('mkdir', ['-p', join(cwd, 'a', 'b')]);
  const shown = JSON.parse((await cli(['show', '--json'], { cwd: join(cwd, 'a', 'b') })).out);
  assert.equal(shown.id, saved.id);
  assert.equal(JSON.parse((await cli(['log', '--json'], { cwd })).out).length, 1);
  assert.equal(JSON.parse((await cli(['branch', '--json'], { cwd })).out)[0].name, 'main');
  assert.equal(JSON.parse((await cli(['blame', 'task:a', '--json'], { cwd })).out)[0].agent, 'builder');
  assert.equal(JSON.parse((await cli(['verify', '--json'], { cwd })).out).ok, true);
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
  assert.deepEqual(await verify(store), { ok: true, checkpoints: 12, problems: [], without_event: 0 });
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

test('what the README shows of the example day is what the commands print', async () => {
  const store = join(folder(), 'day');
  await run(process.execPath, [join(root, 'examples/load.mjs'), store]);
  const readme = readFileSync(join(root, 'README.md'), 'utf8');
  assert.ok(readme.includes(`\n\`\`\`\n${(await cli(['log', '--graph', '--store', store])).out}\`\`\`\n`), 'the graph');
  const { out } = await cli(['brief', '--store', store]);
  const shown = readme.split('\n').filter((line) => /^- \[\w+:/.test(line));
  assert.ok(shown.length >= 3);
  for (const line of shown) assert.ok(out.includes(`${line}\n`), line);
  const other = await newStore();
  await save(other, draft('First', [], { happened: { from: '2026-03-02T09:10:00-08:00', to: '2026-03-02T10:30:00-08:00' }, recorded: '2026-03-02T10:38:00-08:00' }));
  const { text } = await brief(other, { now: new Date('2026-03-02T18:41:00Z') });
  assert.ok(readme.includes(`\n${/The work was .*/.exec(text)![0]}\n`), 'the line about the time');
  const [, question] = /`checkpoint find "([^"]+)"`/.exec(readme)!;
  const found = (await cli(['find', question!, '--store', store])).out;
  const lines = readme.split('\n').filter((line) => /^2026-\S+ \S+ UTC {2}[a-z]+ {2}[0-9a-f]{10} /.test(line));
  assert.equal(lines.length, 2);
  for (const line of lines) assert.ok(found.includes(`${line}\n`), line);
});

test('the first example of the README really runs', async () => {
  const readme = readFileSync(join(root, 'README.md'), 'utf8');
  const script = /```sh\n(checkpoint init[\s\S]*?)```/.exec(readme)?.[1];
  assert.ok(script);
  const cwd = folder();
  const bin = join(folder(), 'checkpoint');
  writeFileSync(bin, `#!/bin/sh\nexec "${process.execPath}" "${join(root, 'dist/cli.js')}" "$@"\n`, { mode: 0o755 });
  const { code, out, err } = await run('sh', ['-e', '-c', script], { cwd, env: { PATH: `${dirname(bin)}${delimiter}${process.env['PATH']}` } });
  assert.deepEqual([code, err], [0, '']);
  assert.match(out, /## Where it stands[\s\S]*\[task:invite-mail\]/);
});
