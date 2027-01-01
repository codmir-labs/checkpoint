import assert from 'node:assert/strict';
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { delimiter, dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { save } from '../src/index.ts';
import { cli, folder, newStore, program, run } from './help.ts';
import { weeks } from './weeks.ts';

const root = fileURLToPath(new URL('../..', import.meta.url));
const page = readFileSync(join(root, 'docs/AGENTS.md'), 'utf8');
const script = join(root, 'examples/agents/ask-to-save.mjs');

interface Answer {
  decision?: string;
  reason?: string;
}
interface Hook {
  command?: string;
  bash?: string;
  hooks?: Hook[];
}

/** The hooks of the page, in the order Claude Code, Codex, Copilot. */
const settings = [...page.matchAll(/^```json\n([\s\S]*?)^```/gm)].map(([, text]) => JSON.parse(text!) as { hooks: Record<string, Hook[]> });
const commandOf = (entry: Hook): string => {
  const { command, bash } = entry.hooks?.[0] ?? entry;
  return (command ?? bash)!;
};

/** A project with a store, a place for the marks, and a call of the stop script that gives its answer. It runs in another folder than the agent. */
async function asker(): Promise<{ marks: string; cwd: string; ask(input: object): Promise<Answer> }> {
  const [marks, cwd] = [folder(), folder()];
  await cli(['init'], { cwd });
  const ask = async (input: object): Promise<Answer> => {
    const { code, out, err } = await run(process.execPath, [script], { input: JSON.stringify({ cwd, ...input }), env: { TMPDIR: marks, TEMP: marks, TMP: marks } });
    assert.deepEqual([code, err], [0, '']);
    return JSON.parse(out) as Answer;
  };
  return { marks, cwd, ask };
}

function age(marks: string, minutes: number): void {
  const [mark, ...others] = readdirSync(marks);
  assert.deepEqual(others, []);
  const then = new Date(Date.now() - minutes * 60_000);
  utimesSync(join(marks, mark!), then, then);
}

test('the stop script asks when 30 minutes are over, and never twice in a row', async () => {
  for (const name of ['session_id', 'sessionId']) {
    const { marks, ask } = await asker();
    const stop = { [name]: '0b5e-made-up', stop_hook_active: false };
    assert.deepEqual(await ask(stop), {}, 'the first stop');
    assert.deepEqual(await ask(stop), {}, 'the second stop');
    age(marks, 29);
    assert.deepEqual(await ask(stop), {}, 'after 29 minutes');
    age(marks, 31);
    assert.deepEqual(await ask({ ...stop, stop_hook_active: true }), {}, 'when it goes on because of a stop hook');
    assert.equal((await ask(stop)).decision, 'block');
    assert.deepEqual(await ask(stop), {}, 'right after it asked');
  }
});

test('each session has its own clock, and no name of a session leads out of the folder', async () => {
  const { marks, ask } = await asker();
  await ask({ session_id: 'one' });
  age(marks, 31);
  assert.deepEqual(await ask({ session_id: '../../two' }), {});
  assert.deepEqual(readdirSync(marks).sort(), ['checkpoint-asked-one', 'checkpoint-asked-two']);
  assert.equal((await ask({ session_id: 'one' })).decision, 'block');

  // Copilot writes the name of this field in another way.
  const copilot = await asker();
  await copilot.ask({ sessionId: 'one' });
  await copilot.ask({ sessionId: 'two' });
  assert.deepEqual(readdirSync(copilot.marks).sort(), ['checkpoint-asked-one', 'checkpoint-asked-two']);
});

test('it asks only where there is a store, also from a folder below it', async () => {
  const { marks, cwd, ask } = await asker();
  const below = join(cwd, "the shop's pages");
  mkdirSync(below);
  await ask({ session_id: 'one' });
  age(marks, 31);
  for (const nowhere of [folder(), join(cwd, '..')]) assert.deepEqual(await ask({ session_id: 'one', cwd: nowhere }), {});
  const { reason } = await ask({ session_id: 'one', cwd: below });
  // The call that it names works from there.
  const [, form, file, command] = /a draft like (\{.*\]\}) into the file ('.*?\.json'), .* Then run `([^`]+)`/.exec(reason!)!;
  const env = { PATH: `${dirname(program())}${delimiter}${process.env['PATH']}` };
  const { code, err } = await run('sh', ['-c', `cat > ${file} && ${command}`], { cwd: below, input: form!, env });
  assert.deepEqual([code, err], [0, '']);
  assert.deepEqual(readdirSync(join(cwd, '.checkpoint')).filter((name) => name.startsWith('draft')), []);
});

test('two sessions in one project get two names for their drafts', async () => {
  const names = await Promise.all(['one', 'two'].map(async (session_id) => {
    const { marks, ask } = await asker();
    await ask({ session_id });
    age(marks, 31);
    return /into the file (\S+),/.exec((await ask({ session_id })).reason!)![1];
  }));
  assert.deepEqual(names, ['.checkpoint/draft-one.json', '.checkpoint/draft-two.json']);
});

test('what has the name of a mark and is not ours stays as it is', { skip: process.platform === 'win32' }, async () => {
  const { marks, ask } = await asker();
  const [mark, other] = [join(marks, 'checkpoint-asked-one'), join(folder(), 'notes.txt')];
  const old = new Date(Date.now() - 31 * 60_000);
  for (const text of ['Mine.', '']) {
    writeFileSync(other, text);
    utimesSync(other, old, old);
    const before = lstatSync(other).mtimeMs;
    symlinkSync(other, mark);
    assert.deepEqual(await ask({ session_id: 'one' }), {}, 'a link');
    assert.deepEqual([readFileSync(other, 'utf8'), lstatSync(other).mtimeMs, lstatSync(mark).isSymbolicLink()], [text, before, true]);
    await run('rm', [mark]);
  }
  writeFileSync(mark, 'Mine.');
  age(marks, 31);
  assert.deepEqual(await ask({ session_id: 'one' }), {}, 'a file with content');
  assert.equal(readFileSync(mark, 'utf8'), 'Mine.');
  await run('rm', [mark]);
  await run('mkfifo', [mark]);
  age(marks, 31);
  assert.deepEqual(await ask({ session_id: 'one' }), {}, 'a named pipe');
});

test('the form in the question of the stop script can be saved as it stands', async () => {
  const { marks, cwd, ask } = await asker();
  await ask({ session_id: 'one' });
  age(marks, 31);
  const { reason } = await ask({ session_id: 'one' });
  const form = /\{"envelope".*\]\}/.exec(reason!)![0];
  const { code, err } = await cli(['save', '--changes'], { cwd, input: form });
  assert.deepEqual([code, err], [0, '']);
});

test('the lines for the agent give a draft that save takes, and the call that saves it', async () => {
  const lines = readFileSync(join(root, 'examples/agents/memory.md'), 'utf8');
  const form = /```json\n([\s\S]*?)```/.exec(lines)![1]!;
  const cwd = folder();
  await cli(['init'], { cwd });
  const file = join(cwd, '.checkpoint/draft-NAME.json');
  const command = /run `(checkpoint save [^`]+)`/.exec(lines)![1]!;
  const env = { PATH: `${dirname(program())}${delimiter}${process.env['PATH']}` };
  const { code, out, err } = await run('sh', ['-c', `cat > "$FILE" && ${command}`], { cwd, input: form, env: { ...env, FILE: file } });
  assert.deepEqual([code, err], [0, '']);
  assert.match(out, /\(2 new\)/);
  assert.ok(!existsSync(file));
});

test('the lines and the brief together stay below what Claude Code takes from a hook', async () => {
  const words = /memory\.md\\" && checkpoint brief --words (\d+) /.exec(page)![1]!;
  const store = await newStore();
  for (const one of weeks(3)) await save(store, one, { changes: true });
  const { out } = await cli(['brief', '--words', words, '--store', store.dir]);
  assert.match(out, /\nLeft out because of the length: /);
  assert.ok(out.length + readFileSync(join(root, 'examples/agents/memory.md'), 'utf8').length < 10_000);
});

test('the README has the same hooks for Claude Code as the page', () => {
  const [, text] = /^```json\n(\{\n  "hooks"[\s\S]*?)^```/m.exec(readFileSync(join(root, 'README.md'), 'utf8'))!;
  assert.deepEqual((JSON.parse(text!) as { hooks: unknown }).hooks, settings[0]!.hooks);
});

test('the hooks of the page are JSON, and their commands give what each agent wants', async () => {
  assert.deepEqual(settings.map(({ hooks }) => Object.keys(hooks)), [['SessionStart', 'Stop'], ['SessionStart', 'Stop'], ['sessionStart', 'agentStop']]);
  const cwd = folder();
  await run('git', ['init', '--quiet'], { cwd });
  await cli(['init'], { cwd });
  await cli(['save'], { cwd, input: '{"envelope": {"title": "First", "agent": {"name": "builder"}}, "state": "It says \\"stop\\".", "items": []}' });
  mkdirSync(join(cwd, '.checkpoint-hooks'));
  await run('cp', [script, join(root, 'examples/agents/memory.md'), join(cwd, '.checkpoint-hooks')]);
  const env = { PATH: `${dirname(program())}${delimiter}${process.env['PATH']}`, CLAUDE_PROJECT_DIR: cwd, TMPDIR: folder() };
  const texts: string[] = [];
  for (const { hooks } of settings) {
    for (const [name, [entry]] of Object.entries(hooks)) {
      const { code, out, err } = await run('sh', ['-c', commandOf(entry!)], { cwd, env, input: '{"session_id": "one"}' });
      assert.deepEqual([code, err], [0, ''], name);
      if (/stop/i.test(name)) assert.deepEqual(JSON.parse(out), {});
      else texts.push(name === 'SessionStart' ? out : (JSON.parse(out) as { additionalContext: string }).additionalContext);
    }
  }
  assert.equal(texts.length, 3);
  for (const text of texts) assert.match(text, /^# Notes from the work so far[\s\S]*It says "stop"\./m);
  // Only Claude Code gets the lines from the hook.
  assert.deepEqual(texts.map((text) => text.startsWith('## Memory between sessions')), [true, false, false]);
});

test('without a store, or without the program, the hooks are quiet', { skip: process.platform === 'win32' }, async () => {
  const lines = readFileSync(join(root, 'examples/agents/memory.md'), 'utf8');
  // A folder in which a shell finds node, git and cat, and no checkpoint.
  const tools = folder();
  for (const name of ['node', 'git', 'cat']) symlinkSync((await run('sh', ['-c', `command -v ${name}`])).out.trim(), join(tools, name));
  const sh = (await run('sh', ['-c', 'command -v sh'])).out.trim();
  for (const without of ['store', 'program']) {
    const cwd = folder();
    await run('git', ['init', '--quiet'], { cwd });
    if (without === 'program') await cli(['init'], { cwd });
    mkdirSync(join(cwd, '.checkpoint-hooks'));
    await run('cp', [script, join(root, 'examples/agents/memory.md'), join(cwd, '.checkpoint-hooks')]);
    const PATH = without === 'program' ? tools : `${dirname(program())}${delimiter}${tools}`;
    const outs: string[] = [];
    for (const { hooks } of settings) {
      for (const [name, [entry]] of Object.entries(hooks)) {
        const { code, out, err } = await run(sh, ['-c', commandOf(entry!)], { cwd, env: { PATH, CLAUDE_PROJECT_DIR: cwd, TMPDIR: folder() }, input: '{"session_id": "one"}' });
        assert.deepEqual([code, err], [0, ''], `${name} without the ${without}`);
        outs.push(out);
      }
    }
    // The lines say what the agent does then, and Copilot gets its JSON.
    assert.deepEqual(outs, [lines, '{}\n', '', '{}\n', '{"additionalContext":""}\n', '{}\n']);
  }
});

test('the question names the fields of what a person decided, and a draft with them is saved as their words', async () => {
  const { marks, cwd, ask } = await asker();
  await ask({ session_id: 'one' });
  age(marks, 31);
  const { reason } = await ask({ session_id: 'one' });
  const sure = /as who, their exact words as "quote", and "sure": "(\w+)"/.exec(reason!)![1];
  assert.equal(sure, 'said');
  const item = { id: 'decision:plain-text', text: 'Mails are plain text.', who: 'Ingrid', quote: 'No pictures please.', sure, reason: 'Pictures land in the spam folder.' };
  assert.equal((await cli(['save', '--changes'], { cwd, input: JSON.stringify({ envelope: { title: 'First', agent: { name: 'builder' } }, state: 'It stands.', items: [item] }) })).code, 0);
  assert.match((await cli(['brief'], { cwd })).out, /Ingrid, \d{4}-\d\d-\d\d: "No pictures please\."/);
  // It is asked after each half hour of work, so it stays short.
  assert.ok(reason!.split(' ').length <= 115);
});
