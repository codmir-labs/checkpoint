import assert from 'node:assert/strict';
import { existsSync, linkSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { delimiter, dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { save } from '../src/index.ts';
import { cli, folder, newStore, program, run } from './help.ts';
import { weeks } from './weeks.ts';

const root = fileURLToPath(new URL('../..', import.meta.url));
const page = readFileSync(join(root, 'docs/AGENTS.md'), 'utf8');
const script = join(root, 'examples/agents/ask-to-save.mjs');

interface Answer {
  decision?: string;
  reason?: string;
  followup_message?: string;
  hookSpecificOutput?: { permissionDecision: string; permissionDecisionReason: string };
}
interface Hook {
  command?: string;
  bash?: string;
  timeout?: number;
  timeoutSec?: number;
  hooks?: Hook[];
}

/** The hooks of each sample of the page, under the heading where it stands. The file of Devin has no `hooks` around them, and that of Antigravity a name. */
const settings = page.split(/^## /m).flatMap((part) =>
  [...part.matchAll(/^```json\n([\s\S]*?)^```/gm)].map(([, text]) => {
    const file = JSON.parse(text!) as Record<string, unknown>;
    return { agent: part.slice(0, part.indexOf('\n')), hooks: (file['hooks'] ?? file['checkpoint'] ?? file) as Record<string, Hook[]> };
  }),
);
const isStop = (event: string): boolean => /stop|AfterAgent/i.test(event);
/** The text that a start hook hands over, as it is or in the JSON that the agent wants. */
const given = (out: string): string => {
  if (!out.startsWith('{')) return out;
  const { additionalContext, hookSpecificOutput, injectSteps } = JSON.parse(out) as { additionalContext?: string; hookSpecificOutput?: { hookEventName: string; additionalContext: string }; injectSteps?: { systemMessage: { systemMessage: string } }[] };
  if (hookSpecificOutput) assert.equal(hookSpecificOutput.hookEventName, 'SessionStart');
  return (additionalContext ?? hookSpecificOutput?.additionalContext ?? injectSteps?.[0]?.systemMessage.systemMessage)!;
};
const commandOf = (entry: Hook): string => {
  const { command, bash } = entry.hooks?.[0] ?? entry;
  return (command ?? bash)!;
};

/** Antigravity runs its hooks in the folder of their file. */
const placeOf = (agent: string, cwd: string): string | undefined => (agent === 'Antigravity CLI' ? join(cwd, '.agents') : undefined);

/** A project with a store, a place for the marks, and a call of the stop script that gives its answer. It runs in another folder than the agent. */
async function asker(): Promise<{ marks: string; cwd: string; ask(input: object, from?: string): Promise<Answer> }> {
  const [marks, cwd] = [folder(), folder()];
  await cli(['init'], { cwd });
  const ask = async (input: object, from = folder()): Promise<Answer> => {
    const { code, out, err } = await run(process.execPath, [script], { cwd: from, input: JSON.stringify({ cwd, ...input }), env: { TMPDIR: marks, TEMP: marks, TMP: marks } });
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

/** What the documents of each agent show on stdin at a stop, with made-up values. `quiet` is a stop at which nobody is asked. */
const stops: { agent: string; stop: object; quiet: object[]; answer(text: string): Answer; text(answer: Answer): string | undefined; from?: 'project' }[] = [
  ...[
    { agent: 'Claude Code', stop: { session_id: 'one', transcript_path: '/t.jsonl', permission_mode: 'default', hook_event_name: 'Stop', stop_hook_active: false, last_assistant_message: 'Done.', background_tasks: [] } },
    { agent: 'Codex CLI', stop: { session_id: 'one', turn_id: 'turn-1', transcript_path: null, model: 'made-up', permission_mode: 'default', hook_event_name: 'Stop', stop_hook_active: false, last_assistant_message: 'Done.' } },
    { agent: 'GitHub Copilot CLI', stop: { sessionId: 'one', timestamp: 1767225600000, transcriptPath: '/t.jsonl', stopReason: 'end_turn', stop_hook_active: false } },
    { agent: 'Gemini CLI', stop: { session_id: 'one', transcript_path: '/t.json', hook_event_name: 'AfterAgent', timestamp: '2026-01-01T00:00:00Z', prompt: 'Go on.', prompt_response: 'Done.', stop_hook_active: false } },
    { agent: 'Qwen Code', stop: { session_id: 'one', transcript_path: '/t.jsonl', hook_event_name: 'Stop', timestamp: '2026-01-01T00:00:00Z', stop_hook_active: false, last_assistant_message: 'Done.', background_tasks: [], crons: [] } },
    { agent: 'Droid', stop: { session_id: 'one', transcript_path: '/t.jsonl', permission_mode: 'default', hook_event_name: 'Stop', stop_hook_active: false, tool_execution_count: 3, elapsed_time: 12 } },
    // It names no folder, so the sample goes there first.
    { agent: 'Devin CLI', stop: { session_id: 'one', prompt_id: 'prompt-1', hook_event_name: 'Stop', stop_hook_active: false, cwd: undefined }, from: 'project' as const },
  ].map((one) => ({ ...one, quiet: [{ stop_hook_active: true }], answer: (reason: string) => ({ decision: 'block', reason }), text: ({ reason }: Answer) => reason })),
  {
    agent: 'Antigravity CLI',
    stop: { conversationId: 'one', workspacePaths: ['/elsewhere'], transcriptPath: '/t.jsonl', modelName: 'made-up', hookEventName: 'Stop', executionNum: 1, terminationReason: 'NO_TOOL_CALL', error: '', fullyIdle: true, continuationActive: false },
    quiet: [{ continuationActive: true }, { terminationReason: 'USER_CANCELED' }, { terminationReason: 'ERROR', error: 'Made up.' }],
    answer: (reason) => ({ decision: 'continue', reason }),
    text: ({ reason }) => reason,
  },
  {
    agent: 'Grok Build, the app that was Cursor',
    // `cwd` is not in it, and the project is the first of its roots.
    stop: { conversation_id: 'one', generation_id: 'turn-1', model: 'made-up', hook_event_name: 'stop', cursor_version: '1.0', workspace_roots: ['(the project)', '/elsewhere'], transcript_path: null, status: 'completed', loop_count: 0, cwd: undefined },
    quiet: [{ status: 'aborted' }, { status: 'error' }],
    answer: (followup_message) => ({ followup_message }),
    text: ({ followup_message }) => followup_message,
  },
  {
    agent: 'Kimi Code',
    stop: { hook_event_name: 'Stop', session_id: 'one', session_title: 'Made up', client_type: 'kimi_code_cli', agent_id: 'main', turn_id: 1, step: 2, finish_reason: 'stop', response_text: 'Done.', stop_hook_active: false },
    quiet: [{ stop_hook_active: true }, { agent_id: 'helper-1' }],
    answer: (permissionDecisionReason) => ({ hookSpecificOutput: { permissionDecision: 'deny', permissionDecisionReason } }),
    text: ({ hookSpecificOutput }) => hookSpecificOutput?.permissionDecisionReason,
  },
];
for (const { agent, stop, quiet, answer, text, from } of stops) {
  test(`${agent} is asked in its own words, and only at the end of an answer`, async () => {
    const { marks, cwd, ask } = await asker();
    const here = 'workspace_roots' in stop ? { ...stop, workspace_roots: [cwd, '/elsewhere'] } : stop;
    const at = from === 'project' ? cwd : undefined;
    assert.deepEqual(await ask(here, at), {}, 'the first stop');
    assert.deepEqual(readdirSync(marks), ['checkpoint-asked-one'], 'its session has a clock of its own');
    age(marks, 31);
    for (const other of quiet) assert.deepEqual(await ask({ ...here, ...other }, at), {}, JSON.stringify(other));
    const asked = await ask(here, at);
    assert.match(text(asked) ?? '', /^Before you stop: save .* into the file \S+draft-one\.json'?, /);
    // Who names no folder may stand anywhere, so the path is whole then.
    const [, file] = / into the file (\S+), /.exec(text(asked)!)!;
    assert.equal(file, from === 'project' ? `'${join(realpathSync(cwd), '.checkpoint/draft-one.json')}'` : '.checkpoint/draft-one.json');
    assert.deepEqual(asked, answer(text(asked)!));
    assert.deepEqual(await ask(here, at), {}, 'right after it asked');
  });
}

test('of two stop hooks that read the same time at the same moment, only one asks', async () => {
  const { marks, cwd, ask } = await asker();
  await ask({ session_id: 'one' });
  age(marks, 31);
  // Each hook waits after its look at the mark until the other has looked too.
  const [met, wait] = [folder(), join(folder(), 'wait.mjs')];
  writeFileSync(wait, `
    import fs from 'node:fs';
    import { syncBuiltinESMExports } from 'node:module';
    const look = fs.lstatSync;
    fs.lstatSync = (path, options) => {
      const about = look(path, options);
      if (!String(path).includes('checkpoint-asked-')) return about;
      fs.writeFileSync(process.env.MET + '/' + process.pid, '');
      for (const end = Date.now() + 20_000; fs.readdirSync(process.env.MET).length < 2; ) if (Date.now() > end) throw new Error('The other hook did not come.');
      return about;
    };
    syncBuiltinESMExports();
  `);
  const hook = () => run(process.execPath, ['--import', pathToFileURL(wait).href, script], { cwd, input: JSON.stringify({ cwd, session_id: 'one' }), env: { TMPDIR: marks, TEMP: marks, TMP: marks, MET: met } });
  const both = await Promise.all([hook(), hook()]);
  assert.deepEqual(both.map(({ code, err }) => [code, err]), [[0, ''], [0, '']]);
  assert.deepEqual(both.map(({ out }) => (JSON.parse(out) as Answer).decision ?? 'nothing').sort(), ['block', 'nothing']);
  assert.deepEqual(await ask({ session_id: 'one' }), {}, 'right after one of them asked');
});

test('a stop hook that was ended before it could ask costs one question, and not all that follow', async () => {
  const { marks, ask } = await asker();
  const mark = join(marks, 'checkpoint-asked-one');
  const [then, later] = [45, 31].map((minutes) => new Date(Date.now() - minutes * 60_000)) as [Date, Date];
  await ask({ session_id: 'one' });
  utimesSync(mark, then, then);
  assert.equal((await ask({ session_id: 'one' })).decision, 'block');
  // As if it had ended between its two steps: the file for this time is there, and the clock still stands.
  utimesSync(mark, then, then);
  assert.deepEqual(await ask({ session_id: 'one' }), {});
  assert.ok(Date.now() - lstatSync(mark).mtimeMs < 60_000, 'the clock starts again');
  utimesSync(mark, later, later);
  assert.equal((await ask({ session_id: 'one' })).decision, 'block');
});

test('each session has its own clock, and no name of a session leads out of the folder', async () => {
  const { marks, ask } = await asker();
  await ask({ session_id: 'one' });
  age(marks, 31);
  assert.deepEqual(await ask({ session_id: '../../two' }), {});
  const [first, second, ...others] = readdirSync(marks).sort();
  assert.deepEqual([first, others], ['checkpoint-asked-one', []]);
  assert.match(second!, /^checkpoint-asked-two-\w{16}$/);
  assert.equal((await ask({ session_id: 'one' })).decision, 'block');

  // Copilot writes the name of this field in another way.
  const copilot = await asker();
  await copilot.ask({ sessionId: 'one' });
  await copilot.ask({ sessionId: 'two' });
  assert.deepEqual(readdirSync(copilot.marks).sort(), ['checkpoint-asked-one', 'checkpoint-asked-two']);
});

test('a session with a long name, or in other letters, is asked too, and has a clock and a draft of its own', async () => {
  const long = 'x'.repeat(60);
  for (const names of [[`${long}-1`, `${long}-2`], ['y'.repeat(230), 'y'.repeat(300)], ['сессия один', 'другая'], ['会话', ''], ['a.b', 'ab']]) {
    const { marks, ask } = await asker();
    for (const session_id of names) assert.deepEqual(await ask({ session_id }), {});
    assert.equal(readdirSync(marks).length, 2, String(names));
    const then = new Date(Date.now() - 31 * 60_000);
    for (const mark of readdirSync(marks)) utimesSync(join(marks, mark), then, then);
    const files = [];
    for (const session_id of names) {
      files.push(/into the file (\S+\.json),/.exec((await ask({ session_id })).reason ?? '')?.[1]);
      assert.deepEqual(await ask({ session_id }), {}, 'right after it asked');
    }
    assert.ok(files[0] && files[1] && files[0] !== files[1], String(files));
  }
});

test('after the clock of the computer was set back, the 30 minutes begin again', async () => {
  const { marks, ask } = await asker();
  await ask({ session_id: 'one' });
  // As if the first stop had been a year later.
  age(marks, -365 * 24 * 60);
  assert.deepEqual(await ask({ session_id: 'one' }), {});
  assert.ok(Math.abs(Date.now() - lstatSync(join(marks, 'checkpoint-asked-one')).mtimeMs) < 60_000);
  age(marks, 31);
  assert.equal((await ask({ session_id: 'one' })).decision, 'block');
});

test('where it cannot keep its clock, the stop script says so in one line', async () => {
  const [cwd, gone] = [folder(), join(folder(), 'gone')];
  await cli(['init'], { cwd });
  const { code, out, err } = await run(process.execPath, [script], { cwd, input: JSON.stringify({ cwd, session_id: 'one' }), env: { TMPDIR: gone, TEMP: gone, TMP: gone } });
  assert.deepEqual([code, out], [1, '']);
  assert.match(err, /^The stop hook of Checkpoint cannot keep its clock in .*gone \(ENOENT\), so it does not ask to save\.\n$/);
});

test('without JSON about the stop, the stop script says so in one line', async () => {
  for (const input of ['', 'null', '7', '{"session_id": "on']) {
    const { code, out, err } = await run(process.execPath, [script], { input });
    assert.deepEqual([code, out, err], [1, '', 'The stop hook of Checkpoint got no JSON about the stop, so it does not ask to save.\n'], input);
  }
});

test('it finds the store above the folder that a link leads to, as the commands do', { skip: process.platform === 'win32' }, async () => {
  const { marks, cwd, ask } = await asker();
  const [below, link] = [join(cwd, 'below'), join(folder(), 'link')];
  mkdirSync(below);
  symlinkSync(below, link);
  await cli(['save'], { cwd: link, input: '{"envelope": {"title": "First", "agent": {"name": "builder"}}, "state": "It stands.", "items": []}' });
  assert.match((await cli(['brief'], { cwd: link })).out, /It stands\./);
  assert.deepEqual(await ask({ session_id: 'one', cwd: link }), {});
  age(marks, 31);
  assert.equal((await ask({ session_id: 'one', cwd: link })).decision, 'block');
});

test('an empty CHECKPOINT_STORE counts as none for the commands, as it does for the stop script', async () => {
  const cwd = folder();
  const env = { CHECKPOINT_STORE: '' };
  assert.equal((await cli(['init'], { cwd, env })).code, 0);
  assert.deepEqual(readdirSync(cwd), ['.checkpoint']);
  assert.equal((await cli(['brief'], { cwd, env })).code, 0);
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
  // `other` is empty now, and has a second name in the folder of the marks.
  const before = lstatSync(other).mtimeMs;
  linkSync(other, mark);
  assert.deepEqual(await ask({ session_id: 'one' }), {}, 'a second name of a file elsewhere');
  assert.equal(lstatSync(other).mtimeMs, before);
  await run('rm', [mark]);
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
  const words = /memory\.md\\"; checkpoint brief --words (\d+) /.exec(page)![1]!;
  const store = await newStore();
  for (const one of weeks(3)) await save(store, one, { changes: true });
  const { out } = await cli(['brief', '--words', words, '--store', store.dir]);
  assert.match(out, /\nLeft out because of the length: /);
  assert.ok(out.length + readFileSync(join(root, 'examples/agents/memory.md'), 'utf8').length < 10_000);
});

test('there is one settings.json for Claude Code: the README and the page have the same, letter by letter', () => {
  const [readme, own] = [readFileSync(join(root, 'README.md'), 'utf8'), page].map((text) => /^```json\n(\{\n  "hooks"[\s\S]*?)^```/m.exec(text)![1]!);
  assert.match(own!, /"permissions"/);
  assert.equal(readme, own);
});

test('the hooks of the page are JSON, and their commands give what each agent wants, also from a folder below', async () => {
  assert.deepEqual(settings.map(({ agent, hooks }) => [agent, ...Object.keys(hooks)]), [
    ['Claude Code', 'SessionStart', 'Stop'],
    ['Codex CLI, Qwen Code and Droid', 'SessionStart', 'Stop'],
    ['GitHub Copilot CLI', 'sessionStart', 'agentStop'],
    ['Gemini CLI', 'SessionStart', 'AfterAgent'],
    ['Devin CLI', 'SessionStart', 'Stop'],
    ['Antigravity CLI', 'SessionStart', 'Stop'],
  ]);
  const cwd = folder();
  await run('git', ['init', '--quiet'], { cwd });
  await cli(['init'], { cwd });
  await cli(['save'], { cwd, input: '{"envelope": {"title": "First", "agent": {"name": "builder"}}, "state": "It says \\"stop\\".", "items": []}' });
  mkdirSync(join(cwd, '.checkpoint-hooks'));
  await run('cp', [script, join(root, 'examples/agents/memory.md'), join(cwd, '.checkpoint-hooks')]);
  const below = join(cwd, "the shop's pages");
  mkdirSync(below);
  mkdirSync(join(cwd, '.agents'));
  const env = { PATH: `${dirname(program())}${delimiter}${process.env['PATH']}`, CLAUDE_PROJECT_DIR: cwd, DEVIN_PROJECT_DIR: cwd, TMPDIR: folder() };
  for (const from of [cwd, below]) {
    const texts: string[] = [];
    for (const { agent, hooks } of settings) {
      for (const [name, [entry]] of Object.entries(hooks)) {
        const { code, out, err } = await run('sh', ['-c', commandOf(entry!)], { cwd: placeOf(agent, cwd) ?? from, env, input: '{"session_id": "one"}' });
        assert.deepEqual([code, err], [0, ''], `${agent}, ${name}, in ${from}`);
        if (isStop(name)) assert.deepEqual(JSON.parse(out), {});
        else texts.push(given(out));
      }
    }
    assert.equal(texts.length, 6);
    for (const text of texts) assert.match(text, /^# Notes from the work so far[\s\S]*It says "stop"\./m);
    // Only Claude Code gets the lines from the hook.
    assert.deepEqual(texts.map((text) => text.startsWith('## Memory between sessions')), [true, false, false, false, false, false]);
  }
});

test('Qwen Code and Gemini CLI name the project, so their stop hook asks below the root of a git and without one', async () => {
  for (const [part, name] of [['Codex CLI, Qwen Code and Droid', 'QWEN_PROJECT_DIR'], ['Gemini CLI', 'GEMINI_PROJECT_DIR']] as const) {
    const stop = Object.entries(settings.find(({ agent }) => agent === part)!.hooks).find(([event]) => isStop(event))![1][0]!;
    for (const where of ['below the root', 'without git']) {
      const above = folder();
      if (where === 'below the root') await run('git', ['init', '--quiet'], { cwd: above });
      const cwd = join(above, "the shop's pages");
      mkdirSync(join(cwd, '.checkpoint-hooks'), { recursive: true });
      await cli(['init'], { cwd });
      await run('cp', [script, join(cwd, '.checkpoint-hooks')]);
      const marks = folder();
      const call = (dir: string) => run('sh', ['-c', commandOf(stop)], { cwd, env: { TMPDIR: marks, [name]: dir }, input: JSON.stringify({ session_id: 'one', cwd }) });
      assert.deepEqual(await call(cwd), { code: 0, out: '{}\n', err: '' }, `${part}, ${where}`);
      age(marks, 31);
      const { code, out, err } = await call(cwd);
      assert.deepEqual([code, err], [0, ''], `${part}, ${where}`);
      assert.equal((JSON.parse(out) as Answer).decision, 'block', `${part}, ${where}`);
      // An empty name counts as none. Then git is asked, and it knows nothing of this folder.
      assert.equal((await call('')).code, 1, `${part}, ${where}, with no name`);
    }
  }
});

test('each time limit is in the unit of its agent: Gemini CLI counts milliseconds', () => {
  for (const { agent, hooks } of settings) {
    const limits = Object.values(hooks).map(([entry]) => entry!.hooks?.[0] ?? entry!).map(({ timeout, timeoutSec }) => timeout ?? timeoutSec);
    assert.deepEqual(limits, agent === 'Gemini CLI' ? [30_000, 10_000] : [30, 10], agent);
  }
});

test('without memory.md Claude Code still gets the brief', async () => {
  const cwd = folder();
  await cli(['init'], { cwd });
  await cli(['save'], { cwd, input: '{"envelope": {"title": "First", "agent": {"name": "builder"}}, "state": "It stands.", "items": []}' });
  const env = { PATH: `${dirname(program())}${delimiter}${process.env['PATH']}`, CLAUDE_PROJECT_DIR: cwd };
  const { code, out } = await run('sh', ['-c', commandOf(settings[0]!.hooks['SessionStart']![0]!)], { cwd, env });
  assert.equal(code, 0);
  assert.match(out, /^# Notes from the work so far/);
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
    for (const name of ['.checkpoint-hooks', '.agents']) mkdirSync(join(cwd, name));
    await run('cp', [script, join(root, 'examples/agents/memory.md'), join(cwd, '.checkpoint-hooks')]);
    const PATH = without === 'program' ? tools : `${dirname(program())}${delimiter}${tools}`;
    const outs: string[] = [];
    for (const { agent, hooks } of settings) {
      for (const [name, [entry]] of Object.entries(hooks)) {
        const env = { PATH, CLAUDE_PROJECT_DIR: cwd, DEVIN_PROJECT_DIR: cwd, TMPDIR: folder() };
        const { code, out, err } = await run(sh, ['-c', commandOf(entry!)], { cwd: placeOf(agent, cwd) ?? cwd, env, input: '{"session_id": "one"}' });
        assert.deepEqual([code, err], [0, ''], `${agent}, ${name}, without the ${without}`);
        outs.push(out);
      }
    }
    // The lines say what the agent does then, and who takes only JSON gets JSON.
    const empty = '{"hookSpecificOutput":{"hookEventName":"SessionStart","additionalContext":""}}\n';
    assert.deepEqual(outs, [lines, '{}\n', '', '{}\n', '{"additionalContext":""}\n', '{}\n', empty, '{}\n', empty, '{}\n', '{}\n', '{}\n']);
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
