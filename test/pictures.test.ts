import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { graph, openStore } from '../src/index.ts';
import { cli, folder, run } from './help.ts';

// The pictures of the README show what the program does. When that changes, `npm run pictures` draws them anew.

const root = fileURLToPath(new URL('../..', import.meta.url));
const read = (name: string): string => readFileSync(join(root, name), 'utf8');
const readme = read('README.md');
const unescaped = (svg: string): string => svg.replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&quot;', '"').replaceAll('&amp;', '&');

test('each picture of the README is there, and moves only for who has not asked for less motion', () => {
  const named = [...readme.matchAll(/(?:src|srcset)="(docs\/[^"]+\.svg)"/g)].map(([, name]) => name!);
  assert.equal(named.length, 9);
  for (const name of named) {
    assert.ok(existsSync(join(root, name)), name);
    const svg = read(name);
    assert.match(svg, /<title id="title">.+<\/title>/, name);
    // Every movement stands inside the block for who has not asked for less of it.
    const [still, moving] = svg.split('@media (prefers-reduced-motion: no-preference) {');
    assert.ok(moving !== undefined && !/animation:/.test(still!), name);
  }
});

test('the picture of the branches has every checkpoint of the made-up day, with its title', async () => {
  const store = join(folder(), '.checkpoint');
  const loaded = await run(process.execPath, [join(root, 'examples/load.mjs'), store]);
  assert.equal(loaded.code, 0, loaded.err);
  const commits = await graph(openStore(store));
  assert.equal(commits.length, 12);
  assert.ok(readme.includes('alt="Twelve checkpoints of one made-up day'), 'the words for who does not see it');
  for (const theme of ['light', 'dark']) {
    const svg = unescaped(read(`docs/images/branches-${theme}.svg`));
    assert.deepEqual([...svg.matchAll(/class="mono more id">([^<]+)</g)].map(([, id]) => id), commits.map(({ id }) => id.slice(0, 10)));
    for (const { title } of commits) assert.ok(svg.includes(`>${title}<`), title);
  }
});

test('the picture of a terminal shows what the commands print', async () => {
  const cwd = folder();
  const [, draft] = /checkpoint save <<'END'\n([\s\S]*?)\nEND\n/.exec(readme)!;
  const init = await cli(['init'], { cwd });
  const saved = await cli(['save'], { cwd, input: draft! });
  const shownBrief = await cli(['brief'], { cwd });
  // The id and the day are those of the run in which the picture was drawn.
  const same = (text: string): string => text.replace(/\b[0-9a-f]{10}\b/g, 'ID').replace(/\d{4}-\d\d-\d\d/g, 'DAY').replace(/\s+/g, ' ').trim();
  const printed = same([init.out, saved.out, shownBrief.out].join('\n'));
  const about = /<desc id="about">([\s\S]*?)<\/desc>/.exec(unescaped(read('docs/images/terminal.svg')))![1]!;
  // A long line of the brief is broken in two in the picture.
  const shown = about.split(' / ').filter((line) => !line.startsWith('$ ') && line !== '…');
  assert.ok(shown.length > 5, about);
  for (const line of shown) assert.ok(printed.includes(same(line)), line);
});

test('the diagram of the statuses names every status that the form has', () => {
  const [, diagram] = /```mermaid\n(stateDiagram-v2[\s\S]*?)```/.exec(readme)!;
  const schema = JSON.parse(read('schema/draft-0.1.schema.json')) as { $defs: { status: { enum: string[] } } };
  for (const status of [...schema.$defs.status.enum, 'superseded']) assert.match(diagram!, new RegExp(`\\b${status}\\b`), status);
});
