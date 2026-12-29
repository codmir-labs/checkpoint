import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { delimiter, join } from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { bitrate, countWords, initStore, log, openStore, save, seen, show, verify, type CheckpointEvent } from '../src/index.ts';
import { cli, draft, folder, run, task } from './help.ts';

const root = fileURLToPath(new URL('../..', import.meta.url));
const page = readFileSync(join(root, 'docs/BITRATE.md'), 'utf8');
const picture = readFileSync(join(root, 'docs/bitrate.svg'), 'utf8');

/** A program of the page, found by the name in its comment. */
const program = (name: string): string => {
  const found = [...page.matchAll(/```(?:js|sh|json)\n([\s\S]*?)```/g)].map((match) => match[1]!).find((text) => text.includes(name));
  assert.ok(found, name);
  return found;
};

/** A folder with the package and the command `checkpoint`, as somebody has it who copies from the page. */
function place(): { cwd: string; env: Record<string, string> } {
  const cwd = folder();
  mkdirSync(join(cwd, 'node_modules/@codmir'), { recursive: true });
  symlinkSync(root, join(cwd, 'node_modules/@codmir/checkpoint'));
  mkdirSync(join(cwd, 'bin'));
  writeFileSync(join(cwd, 'bin/checkpoint'), `#!/bin/sh\nexec "${process.execPath}" "${join(root, 'dist/cli.js')}" "$@"\n`, { mode: 0o755 });
  return { cwd, env: { PATH: `${join(cwd, 'bin')}${delimiter}${process.env['PATH']}` } };
}

let day = '';
before(async () => {
  day = join(folder(), 'day');
  assert.equal((await run(process.execPath, [join(root, 'examples/load.mjs'), day])).code, 0);
});

test('the numbers of the page and of its picture are those that the commands give', async () => {
  const events = (await cli(['events', '--store', day])).out.trim().split('\n').map((line) => JSON.parse(line) as CheckpointEvent);
  const lines = events.filter(({ type }) => type === 'checkpoint.saved' || type === 'checkpoint.merged').flatMap(({ data }) => [data.title, ...data.lines]).join('\n');
  const found = await bitrate(openStore(day));
  const counted = { record: found.record!.words, unread: countWords((await cli(['unread', '--store', day])).out), lines: countWords(lines), brief: countWords((await cli(['brief', '--store', day])).out) };
  assert.equal(found.words, counted.unread);
  const rows = page.split('\n').filter((line) => /^\| The |^\| What is unread/.test(line)).map((line) => line.split(' | ').slice(1, 3));
  const row = (words: number): string[] => [words.toLocaleString('en-US'), String(Math.ceil(words / 238))];
  assert.deepEqual(rows, [row(counted.record), row(counted.unread), row(counted.lines), row(counted.brief)]);
  for (const words of [counted.record, counted.unread, counted.lines]) {
    const [said, minutes] = row(words);
    assert.ok(picture.includes(`>${said} words, ${minutes} minutes to read<`), said);
    assert.ok(picture.includes(`${said} words, ${minutes} minutes`) && page.includes(`${said} words and ${minutes} minutes`), said);
    // The width of a bar: 640 for the whole record, and 4 of it are the round end.
    assert.ok(picture.includes(`h${Math.round((640 * words) / counted.record) - 4}a4`), `the bar of ${said}`);
  }
});

test('what the page shows of the dial and of watching is what the commands print', async () => {
  // A day of its own, because this changes how far somebody has read.
  const store = join(folder(), 'day');
  await run(process.execPath, [join(root, 'examples/load.mjs'), store]);
  const shown = /```console\n([\s\S]*?)```/.exec(page)![1]!;
  let last = { code: null as number | null, out: '' };
  let printed = '';
  for (const [line, args] of [...shown.matchAll(/^\$ checkpoint (.*)$/gm)].map((match) => [match[0], match[1]!.split(' ')] as const)) {
    last = await cli([...args, '--store', store]);
    printed += `${line}\n${last.out}`;
  }
  assert.equal(printed, shown);
  assert.equal(last.code, 3);
  const watching = [...page.matchAll(/^\| `([a-z]+[^`]*)` \| [^|]+\? \| `(.+)` \|$/gm)];
  assert.equal(watching.length, 6);
  for (const [, command, line] of watching) {
    const args = command!.replace(' --follow', '').match(/"[^"]+"|\S+/g)!.map((part) => part.replaceAll('"', ''));
    assert.ok((await cli([...args, '--store', day])).out.includes(line!), command);
  }
});

test('the loop of the page waits until its reader has read', async () => {
  const { cwd } = place();
  await cli(['init'], { cwd });
  const store = openStore(join(cwd, '.checkpoint'));
  await bitrate(store, { ahead: 0 });
  writeFileSync(join(cwd, 'work.mjs'), program('// work.mjs'));
  const child = spawn(process.execPath, ['work.mjs'], { cwd, stdio: ['ignore', 'pipe', 'inherit'] });
  let out = '';
  for await (const chunk of child.stdout) {
    out += chunk;
    if (String(chunk).includes('I wait')) await seen(store);
  }
  assert.equal(out, 'Saved: basket\nI wait. Unread: 1 min, allowed: 0 min.\nSaved: payment\nI wait. Unread: 1 min, allowed: 0 min.\nSaved: mail\n');
});

test('the loop with a goal asks, keeps what it learned, and ends when the goal is reached', async () => {
  const dir = join(folder(), 'loop');
  const { code, out, err } = await run(process.execPath, [join(root, 'examples/loop.mjs'), dir]);
  assert.deepEqual([code, err], [0, '']);
  assert.ok(page.includes(`$ node examples/loop.mjs\n${out}\`\`\``), out);
  const store = openStore(dir);
  assert.equal((await verify(store)).ok, true);
  const { items } = await show(store);
  const [goal, answer, undone] = ['goal:light-start-page', 'decision:smaller-pictures', 'lesson:one-font-file'].map((id) => items.find((item) => item.id === id));
  assert.deepEqual([goal?.status, goal?.who, goal?.quote], ['done', 'Ingrid', 'On the train the shop takes forever.']);
  assert.deepEqual([answer?.status, answer?.who, answer?.quote], ['holds', 'Ingrid', 'Yes. On a phone nobody sees that.']);
  assert.match(undone?.text ?? '', /so it was undone\.$/);
  // Whoever starts it once more does nothing twice.
  const again = await run(process.execPath, [join(root, 'examples/loop.mjs'), dir]);
  assert.deepEqual(again, { code: 0, out: 'I go on from the last checkpoint: 460 KB.\nNo goal is open, so there is nothing to do.\n', err: '' });
});

test('the loop goes on after a stop, and a no is no yes', async () => {
  const loop = (dir: string, ...more: string[]) => run(process.execPath, [join(root, 'examples/loop.mjs'), dir, ...more]);
  const lessons = async (dir: string): Promise<string[]> => (await show(openStore(dir))).items.filter(({ kind }) => kind === 'lesson').map(({ text }) => text).sort();
  const [whole, parts, refused] = [join(folder(), 'whole'), join(folder(), 'parts'), join(folder(), 'refused')];
  await loop(whole);
  const first = await loop(parts, '--rounds', '3');
  assert.deepEqual([first.code, first.out.trimEnd().split('\n').at(-1)], [1, 'I stop after 3 rounds, as I was told: 810 KB.']);
  const second = await loop(parts);
  assert.deepEqual([second.code, second.out.split('\n')[0], second.out.trimEnd().split('\n').at(-1)], [0, 'I go on from the last checkpoint: 810 KB.', 'The goal is reached: 460 KB.']);
  assert.deepEqual(await lessons(parts), await lessons(whole));
  assert.equal((await lessons(whole)).length, 4);
  const no = await loop(refused, '--says', 'no');
  assert.deepEqual([no.code, no.out.trimEnd().split('\n').slice(-2)], [1, ['   Ingrid: "No. The teas have to look good."', 'I have no idea left, and the goal is not reached: 810 KB.']]);
  const { items } = await show(openStore(refused));
  assert.deepEqual([items.find(({ kind }) => kind === 'goal')?.status, items.some(({ id }) => id === 'lesson:smaller-pictures')], ['open', false]);
  // Asked again, the no still holds.
  assert.equal((await loop(refused)).out, 'I go on from the last checkpoint: 810 KB.\nI have no idea left, and the goal is not reached: 810 KB.\n');
});

test('the loop finds its way after a stop between any two steps, and leaves the memory of other work alone', async () => {
  const loop = (dir: string, ...more: string[]) => run(process.execPath, [join(root, 'examples/loop.mjs'), dir, ...more]);
  const [whole, early, other] = [join(folder(), 'whole'), join(folder(), 'early'), join(folder(), 'other')];
  const first = await loop(whole);
  // Stopped before the goal was written.
  await initStore(early);
  assert.deepEqual(await loop(early, '--rounds', '1'), { ...first, code: 1, out: `${first.out.split('\n').slice(0, 2).join('\n')}\nI stop after 1 round, as I was told: 1030 KB.\n` });
  // Stopped before the limit was set.
  rmSync(join(early, 'reader.json'));
  assert.equal((await loop(early)).code, 0);
  assert.equal((await bitrate(openStore(early))).ahead, 1);

  const store = await initStore(other);
  await save(store, draft('A new house', [{ id: 'goal:new-house', text: 'Move to the new house by May.', who: 'Osman' }]));
  const refused = await loop(other);
  assert.deepEqual([refused.code, refused.out], [1, '']);
  assert.match(refused.err, /holds the memory of other work/);
  assert.equal((await log(store)).length, 1);
  assert.deepEqual(await loop(join(folder(), 'none'), '--rounds', 'many'), { code: 1, out: '', err: '--rounds needs a whole number.\n' });
});

test('the hook of the page refuses a tool with the code 2, also when nobody can say what was read', async () => {
  const { cwd, env } = place();
  await cli(['init'], { cwd });
  const store = openStore(join(cwd, '.checkpoint'));
  const hook = join(cwd, 'reader.sh');
  writeFileSync(hook, program('# .claude/hooks/reader.sh'), { mode: 0o755 });
  const input = JSON.stringify({ session_id: 'made-up', cwd, hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'ls' } });
  // It begins somewhere else, because Claude may have changed the folder.
  const ask = (more: Record<string, string> = {}) => run(hook, [], { input, env: { ...env, CLAUDE_PROJECT_DIR: cwd, ...more } });
  await bitrate(store, { ahead: 0 });
  assert.deepEqual(await ask(), { code: 0, out: '', err: '' });
  await save(store, draft('First', [task('a')]));
  const refused = await ask();
  assert.deepEqual([refused.code, refused.out], [2, '']);
  assert.match(refused.err, /The agent has to wait: 1 minute is unread, and 0 are allowed\.[\s\S]*Say that you wait for your reader, and stop\./);
  await seen(store);
  assert.equal((await ask()).code, 0);
  writeFileSync(join(store.dir, 'reader.json'), '{');
  assert.equal((await ask()).code, 2);
  assert.equal((await ask({ CLAUDE_PROJECT_DIR: join(cwd, 'gone') })).code, 2);
  const settings = JSON.parse(program('"PreToolUse"'));
  assert.deepEqual(settings.hooks.PreToolUse[0].hooks[0], { type: 'command', command: '"$CLAUDE_PROJECT_DIR"/.claude/hooks/reader.sh', onFailure: 'block' });
});

test('the program for the chat sends the lines of each checkpoint', async () => {
  const got: string[] = [];
  const server = createServer((question, answer) => {
    let body = '';
    question.on('data', (part) => (body += part));
    question.on('end', () => {
      got.push((JSON.parse(body) as { text: string }).text);
      answer.end();
    });
  });
  after(() => server.close());
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { cwd } = place();
  writeFileSync(join(cwd, 'chat.mjs'), program('// chat.mjs'));
  const input = (await cli(['events', '--store', day])).out;
  const { code, err } = await run(process.execPath, ['chat.mjs'], { cwd, input, env: { CHAT_ADDRESS: `http://127.0.0.1:${(server.address() as AddressInfo).port}/` } });
  assert.deepEqual([code, err], [0, '']);
  assert.equal(got.length, 12);
  assert.equal(got[1], 'The page with the teas stands (22854bad66)\nThe page with the teas is done and shows all 24 teas.\nTwo teas have no picture yet.\nNext is the basket.');
});

test('the program for the graph draws every checkpoint and every line between two', async () => {
  const { cwd } = place();
  writeFileSync(join(cwd, 'draw.mjs'), program('// draw.mjs'));
  const { code, out, err } = await run(process.execPath, ['draw.mjs'], { cwd, input: (await cli(['graph', '--store', day])).out });
  assert.deepEqual([code, err], [0, '']);
  // 12 checkpoints: the first has no parent, and two are merges.
  assert.deepEqual([out.match(/<circle/g)!.length, out.match(/<path/g)!.length], [12, 13]);
  assert.ok(out.includes('>main: The shop and its first tasks are known</text>'));
});
