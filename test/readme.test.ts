import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { delimiter, dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { brief, openStore, show } from '../src/index.ts';
import { cli, folder, program, run, type Ran } from './help.ts';

// Somebody copies the blocks of the README one after the other. Each one runs here as it stands, or says why it cannot.

const root = fileURLToPath(new URL('../..', import.meta.url));
const read = (name: string): string => readFileSync(join(root, name), 'utf8');
const readme = read('README.md');
const blocks = [...readme.matchAll(/^```(\w*)\n([\s\S]*?)^```$/gm)].map(([, kind, text]) => ({ kind: kind!, text: text! }));

/** The start of each block, in the order of the page. `not` is the reason why none of these tests runs it. */
const known: { starts: string; not?: string }[] = [
  { starts: 'checkpoint save draft.json ' },
  { starts: '- [task:test-order] ', not: 'It is a piece of a brief. cli.test.ts looks for it in the one of the example day.' },
  { starts: 'git clone https://', not: 'It takes this repository and two packages from the network, and npm would put a command on the computer of whoever runs the tests.' },
  { starts: 'checkpoint init\nmkdir -p ' },
  { starts: '{\n  "hooks": ' },
  { starts: 'sequenceDiagram\n', not: 'It is a diagram that GitHub draws, of what the settings above do.' },
  { starts: 'checkpoint init\n\ncheckpoint save <<' },
  { starts: 'checkpoint save --changes <<' },
  { starts: "import { existsSync } from 'node:fs';" },
  { starts: 'export CHECKPOINT_STORE=' },
  { starts: 'stateDiagram-v2\n', not: 'It is a diagram that GitHub draws. pictures.test.ts compares its statuses with the schema.' },
  { starts: '* e33c00e5a2 ', not: 'It is what `log --graph` prints. cli.test.ts compares it with the one of the example day.' },
  { starts: '{ "rules": ' },
];
const ran = new Set<string>();
const block = (starts: string): string => {
  ran.add(starts);
  const found = blocks.filter(({ text }) => text.startsWith(starts));
  assert.equal(found.length, 1, starts);
  return found[0]!.text;
};

/** A folder whose path has a blank, and the command `checkpoint` in one of its own. */
function place(): { cwd: string; PATH: string } {
  const cwd = join(folder(), 'my shop');
  mkdirSync(cwd);
  return { cwd, PATH: `${dirname(program())}${delimiter}${process.env['PATH']}` };
}
/** The package where `npm link` puts it: a link to the clone. */
function link(modules: string): void {
  mkdirSync(join(modules, '@codmir'), { recursive: true });
  symlinkSync(root, join(modules, '@codmir/checkpoint'), 'junction');
}
/** In one shell for the whole block and without `-e`, because that is how somebody pastes it. */
const paste = (text: string, { cwd, PATH }: ReturnType<typeof place>, env: Record<string, string> = {}): Promise<Ran> => run('sh', ['-c', text], { cwd, env: { PATH, ...env } });
const fine = ({ code, err }: Ran): void => assert.deepEqual([code, err], [0, '']);
const onUnix = { skip: process.platform === 'win32' };

test('the steps for Claude Code work from a folder with a blank, also when they are done twice', onUnix, async () => {
  const here = place();
  const modules = join(folder(), 'the modules');
  link(modules);
  // Stands for npm, and knows only the one question that the block asks.
  const npm = join(folder(), 'npm');
  writeFileSync(npm, '#!/bin/sh\n[ "$*" = "root -g" ] && printf "%s\\n" "$MODULES"\n', { mode: 0o755 });
  const [PATH, env] = [`${dirname(npm)}${delimiter}${here.PATH}`, { MODULES: modules }];
  fine(await paste(block('checkpoint init\nmkdir -p '), { ...here, PATH }, env));
  assert.deepEqual(readdirSync(here.cwd).sort(), ['.checkpoint', '.checkpoint-hooks', '.claude']);
  assert.deepEqual(readdirSync(join(here.cwd, '.checkpoint-hooks')).sort(), readdirSync(join(root, 'examples/agents')).sort());
  const again = await paste(block('checkpoint init\nmkdir -p '), { ...here, PATH }, env);
  assert.deepEqual([again.code, again.err], [0, 'There is a store already.\n']);

  const settings = JSON.parse(block('{\n  "hooks": ')) as { hooks: Record<string, [{ hooks: [{ command: string }] }]> };
  const call = (event: string, env: Record<string, string> = {}): Promise<Ran> => run('sh', ['-c', settings.hooks[event]![0].hooks[0].command], { cwd: here.cwd, input: '{"session_id": "one"}', env: { PATH: here.PATH, CLAUDE_PROJECT_DIR: here.cwd, TMPDIR: folder(), ...env } });
  const start = await call('SessionStart');
  fine(start);
  // The two sentences by which a person knows that it works.
  const [, right] = /"(There is no checkpoint yet)" or a brief is right/.exec(readme)!;
  assert.ok(start.out.startsWith(read('examples/agents/memory.md')) && start.out.includes(right!), start.out);
  assert.match((await cli(['brief'], { cwd: here.cwd })).out, new RegExp(`^${right}`));
  const stop = await call('Stop');
  fine(stop);
  assert.deepEqual(JSON.parse(stop.out), {});
});

test('whoever wants to be asked leaves out the last three rules, as the README says', () => {
  const text = block('{\n  "hooks": ');
  const rules = (json: string): string[] => (JSON.parse(json) as { permissions: { allow: string[] } }).permissions.allow;
  const left = text.replace(/,(?:\n +"[^\n]*){3}(\n +\]\n +\}\n\}\n)$/, '$1');
  assert.ok(readme.includes('leave out the last three, `save`, `take-back` and `Edit`, and the comma before them'));
  assert.deepEqual(rules(text).slice(-3).map((rule) => /save|take-back|Edit/.exec(rule)?.[0]), ['save', 'take-back', 'Edit']);
  assert.deepEqual(rules(left), rules(text).slice(0, -3));
});

test('the blocks by hand, those at the top and the rules of your own work in a folder with a blank', onUnix, async () => {
  const here = place();
  const first = await paste(block('checkpoint init\n\ncheckpoint save <<'), here);
  fine(first);
  // What a person said stands as their words, and the page says how.
  assert.match(first.out, /Ingrid, \d{4}-\d\d-\d\d: "No pictures please\."/);
  assert.doesNotMatch(first.out, /agent concluded it/);
  fine(await paste(block('checkpoint save --changes <<'), here));
  // An agent has written this one.
  writeFileSync(join(here.cwd, 'draft.json'), '{"envelope": {"title": "A third one", "agent": {"name": "builder"}}, "state": "All is sent.", "items": []}');
  const top = await paste(block('checkpoint save draft.json '), here);
  fine(top);
  assert.match(top.out, /: A third one \([\s\S]*All is sent\./);

  writeFileSync(join(here.cwd, '.checkpoint/rules.json'), block('{ "rules": '));
  const draft = { envelope: { title: 'A new client', agent: { name: 'builder' } }, state: 'The work is for Blue Heron. Its number is project-1234. It begins on Monday.', items: [] };
  const { out } = await cli(['save', '--changes'], { cwd: here.cwd, input: JSON.stringify(draft) });
  assert.match(out, /The filter left out 2 pieces: 0 looked like a key, 2 by rules\.json\./);
  assert.doesNotMatch((await cli(['brief'], { cwd: here.cwd })).out, /Heron|1234/);
});

test('the store of another folder is found by the line of the README, with a blank in its path', onUnix, async () => {
  const [here, beside] = [place(), place()];
  fine(await cli(['init'], { cwd: here.cwd }));
  assert.equal((await cli(['brief'], { cwd: beside.cwd })).code, 1);
  // Only the made-up path is another one.
  const line = (block('export CHECKPOINT_STORE=')).replace('/path/to/your-project', here.cwd);
  assert.ok(line.includes(here.cwd));
  const { code, out } = await paste(`${line}checkpoint brief`, beside);
  assert.deepEqual([code, /^There is no checkpoint yet/.test(out)], [0, true]);
});

test('the program of the README runs each time, and that of docs/COMMANDS.md goes on behind it', async () => {
  const { cwd } = place();
  link(join(cwd, 'node_modules'));
  const start = async (name: string, text: string): Promise<void> => {
    writeFileSync(join(cwd, name), text);
    const done = await run(process.execPath, [name], { cwd });
    fine(done);
    assert.match(done.out, /^# Notes from the work so far/);
  };
  // A program runs more than once, and the coding agent beside it keeps a memory of its own.
  for (const _ of ['the first time', 'the next time']) await start('first.mjs', block("import { existsSync } from 'node:fs';"));
  assert.equal(existsSync(join(cwd, '.checkpoint')), false);
  const store = openStore(join(cwd, 'my-agent-memory'));
  assert.deepEqual((await brief(store)).open.map(({ id }) => id), ['task:mail']);
  const [, second] = /^## The library\n[\s\S]*?```js\n([\s\S]*?)```/m.exec(read('docs/COMMANDS.md'))!;
  // This one hands the text over and prints nothing.
  await start('second.mjs', `${second!}console.log(text);\n`);
  assert.deepEqual((await show(store)).items.map(({ id, status }) => [id, status]), [['task:mail', 'done'], ['task:send', 'open']]);
});

test('an agent knows this program by the first line of its help, and hears which rules are not its own to give', async () => {
  const [, line] = /If `checkpoint help` begins with "([^"]+)"/.exec(readme)!;
  assert.equal((await cli(['help'])).out.split('\n')[0], line);
  const [, names] = /Ask about (.+) by name\. Without an answer leave these three out\./.exec(readme)!;
  const { permissions } = JSON.parse(block('{\n  "hooks": ')) as { permissions: { allow: string[] } };
  assert.deepEqual([...names!.matchAll(/`([^`]+)`/g)].map(([, name]) => name), permissions.allow.slice(-3).map((rule) => /save|take-back|Edit/.exec(rule)?.[0]));
});

test('docs/COMMANDS.md names every status that the form has', () => {
  const [, part] = /^## How an item ends\n([\s\S]*?)^## /m.exec(read('docs/COMMANDS.md'))!;
  const schema = JSON.parse(read('schema/draft-0.1.schema.json')) as { $defs: { status: { enum: string[] } } };
  assert.deepEqual([...part!.matchAll(/^\| `(\w+)` \|/gm)].map(([, name]) => name).sort(), schema.$defs.status.enum.toSorted());
});

test('the places that the README leads to are there', () => {
  const anchor = (heading: string): string => heading.toLowerCase().replace(/[^\w\- ]/g, '').replaceAll(' ', '-');
  for (const page of ['README.md', 'docs/AGENTS.md', 'docs/COMMANDS.md']) {
    for (const [, file, part] of read(page).matchAll(/\]\((?!https?:)([^)#]*)(?:#([^)]+))?\)/g)) {
      const to = file ? join(dirname(page), file) : page;
      assert.ok(existsSync(join(root, to)), `${page}: ${to}`);
      if (part) assert.ok([...read(to).matchAll(/^#+ (.+)$/gm)].some(([, heading]) => anchor(heading!) === part), `${page}: ${to}#${part}`);
    }
  }
});

// The last one, because it asks which blocks the others took.
test('each block of the README ran above, or has a reason why not', onUnix, () => {
  assert.deepEqual(blocks.map(({ text }, n) => (text.startsWith(known[n]?.starts ?? '(none)') ? known[n]!.starts : text)), known.map(({ starts }) => starts));
  assert.deepEqual(known.filter(({ starts, not }) => ran.has(starts) === (not !== undefined)), []);
});
