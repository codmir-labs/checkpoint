import assert from 'node:assert/strict';
import { appendFileSync, readFileSync, statSync, truncateSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { readClaudeCode, save, show } from '../src/index.ts';
import { readLines } from '../src/read/lines.ts';
import { at, cli, draft, folder, newStore, refusal } from './help.ts';

const line = (n: number, minute: number, more: object): string => `${JSON.stringify({ uuid: `turn-${n}`, timestamp: at(minute).replace('Z', '.000Z'), sessionId: 'chat-1', ...more })}\n`;
const asks = (n: number, minute: number, content: unknown = 'Go on.', more: object = {}): string => line(n, minute, { type: 'user', message: { role: 'user', content }, ...more });
const answers = (n: number, minute: number, id: string, output: number, more: object = {}): string =>
  line(n, minute, {
    type: 'assistant',
    message: { id, model: 'model-a', content: [{ type: 'text', text: 'Yes.' }], usage: { input_tokens: 10, cache_creation_input_tokens: 5, cache_read_input_tokens: 100, output_tokens: output } },
    ...more,
  });

function chat(...lines: string[]): string {
  const file = join(folder(), 'chat.jsonl');
  writeFileSync(file, lines.join(''));
  return file;
}

test('it counts turns, tokens once for each message, and working and waiting time', async () => {
  const file = chat(
    `${JSON.stringify({ type: 'summary', summary: 'x' })}\n`,
    asks(1, 0),
    answers(2, 1, 'message-1', 20),
    answers(3, 2, 'message-1', 20),
    asks(4, 3, [{ type: 'tool_result', content: 'ok' }]),
    answers(5, 4, 'message-2', 7),
    asks(6, 5, 'A note of the program.', { isMeta: true }),
    answers(7, 5, 'message-3', 1, { isSidechain: true }),
    asks(8, 65, [{ type: 'text', text: 'Good morning.' }]),
    asks(9, 66, 'The work so far: much.', { isCompactSummary: true }),
    answers(10, 71, 'message-4', 2),
  );
  const { bookmark, ...found } = await readClaudeCode(file);
  assert.deepEqual(found, {
    source: { kind: 'claude-code', session: 'chat-1', from: 'turn-1', to: 'turn-10' },
    happened: { from: at(0), to: at(71) },
    // One pause of an hour is waiting. A pause of exactly five minutes is not.
    time: { worked_ms: 11 * 60_000, waited_ms: 60 * 60_000 },
    use: { turns: 2, input_tokens: 60, output_tokens: 30, cached_tokens: 400 },
    notes: 0,
    models: ['model-a'],
    report_count: 1,
    reports: [{ turn: 'turn-9', at: at(66), text: 'The work so far: much.' }],
    broken_lines: 0,
    unfinished_bytes: 0,
  });
  assert.deepEqual([bookmark.byte, bookmark.turn], [statSync(file).size, 'turn-10']);
});

test('a person and a note are told apart, and results of tools are neither', async () => {
  const older = ['<task-notification>', '<cross-session-message from="x">', '<system-reminder>', '<command-name>/x', '<local-command-stdout>', '[SYSTEM NOTIFICATION - x]', 'Another Claude session sent this.'];
  const cases: ['person' | 'note' | 'neither', unknown, object][] = [
    ['person', 'Go on.', { origin: { kind: 'human' }, promptSource: 'typed' }],
    ['person', 'Go on.', { origin: { kind: 'human' } }],
    ['person', 'Go on.', { promptSource: 'typed' }],
    ['person', 'Go on.', { origin: null, scheduledTaskId: null, wakeupSource: null }],
    ['person', [{ type: 'image' }, { type: 'text', text: 'Look at this.' }], {}],
    ['person', 'What does <task-notification> mean?', {}],
    // Newer lines say it themselves, so the text does not matter.
    ['person', '<command-name>/x', { origin: { kind: 'human' }, promptSource: 'typed' }],
    ['note', 'It is done.', { origin: { kind: 'task-notification' } }],
    ['note', 'Go on.', { origin: { kind: 'peer' } }],
    ['note', 'Go on.', { origin: { kind: 'something new' } }],
    ['note', 'Go on.', { origin: {} }],
    ['note', 'Go on.', { promptSource: 'system' }],
    ['note', 'Go on.', { scheduledTaskId: 'task-1', origin: { kind: 'human' } }],
    ['note', 'Go on.', { wakeupSource: 'timer', promptSource: 'typed' }],
    ...older.map((text): ['note', string, object] => ['note', `${text} and so on`, {}]),
    ['note', [{ type: 'text', text: `\n${older[0]}` }], {}],
    ['neither', 'ok', { toolUseResult: { ok: true } }],
    ['neither', [{ type: 'tool_result', content: 'ok' }], { origin: { kind: 'human' } }],
    ['neither', 'Go on.', { isMeta: true, origin: { kind: 'human' } }],
    ['neither', 'Go on.', { isSidechain: true, origin: { kind: 'peer' } }],
    ['neither', '', {}],
  ];
  for (const [wanted, content, more] of cases) {
    const { use, notes } = await readClaudeCode(chat(asks(1, 0, content, more)));
    assert.deepEqual([use.turns, notes], [Number(wanted === 'person'), Number(wanted === 'note')], `${JSON.stringify(content)} ${JSON.stringify(more)}`);
  }
  const all = await readClaudeCode(chat(...cases.map(([, content, more], n) => asks(n, n, content, more))));
  assert.deepEqual([all.use.turns, all.notes], [7, 15]);
});

test('--no-reports gives the number of the reports and not their texts', async () => {
  const file = chat(asks(1, 0), asks(2, 1, 'The work so far: much.', { isCompactSummary: true }), asks(3, 2, 'The work so far: more.', { isCompactSummary: true, promptSource: 'system' }));
  const [full, short] = [await cli(['read', 'claude-code', file]), await cli(['read', 'claude-code', file, '--no-reports'])];
  const [whole, bare] = [JSON.parse(full.out), JSON.parse(short.out)];
  assert.deepEqual([whole.report_count, whole.reports.length], [2, 2]);
  assert.doesNotMatch(short.out, /The work so far/);
  assert.deepEqual(bare, { ...whole, reports: null });
  // A report is no turn and no note.
  assert.deepEqual([bare.use.turns, bare.notes], [1, 0]);
});

test('what it gives goes straight into a draft', async () => {
  const { source, happened, time, use } = await readClaudeCode(chat(asks(1, 0), answers(2, 1, 'message-1', 20)));
  const store = await newStore();
  await save(store, draft('From a chat', [], { source, happened: happened!, time, use }));
  assert.equal((await show(store)).envelope.source?.to, 'turn-2');
});

test('from a bookmark on nothing is counted twice and no pause is lost', async () => {
  const parts = [asks(1, 0), answers(2, 1, 'message-1', 20), answers(3, 2, 'message-1', 20), asks(4, 30), answers(5, 31, 'message-2', 7)];
  const whole = await readClaudeCode(chat(...parts));
  for (let cut = 1; cut < parts.length; cut++) {
    const file = chat(...parts.slice(0, cut));
    const first = await readClaudeCode(file);
    appendFileSync(file, parts.slice(cut).join(''));
    const second = await readClaudeCode(file, first.bookmark);
    const sum = (pick: (stretch: typeof whole) => number): number => pick(first) + pick(second);
    assert.equal(sum((s) => s.use.output_tokens), whole.use.output_tokens, `tokens, cut after ${cut}`);
    assert.equal(sum((s) => s.use.turns), whole.use.turns);
    assert.equal(sum((s) => s.time.worked_ms), whole.time.worked_ms);
    assert.equal(sum((s) => s.time.waited_ms), whole.time.waited_ms);
    assert.equal(second.source.from, `turn-${cut + 1}`);
    assert.deepEqual(second.bookmark, whole.bookmark);
  }
});

test('half a line at the end waits for the next time', async () => {
  const last = answers(2, 1, 'message-1', 20);
  const file = chat(asks(1, 0), last.slice(0, 40));
  const first = await readClaudeCode(file);
  assert.deepEqual([first.source.to, first.unfinished_bytes, first.broken_lines], ['turn-1', 40, 0]);
  appendFileSync(file, last.slice(40));
  const second = await readClaudeCode(file, first.bookmark);
  assert.deepEqual([second.source.to, second.use.output_tokens, second.unfinished_bytes], ['turn-2', 20, 0]);
  assert.equal((await readClaudeCode(file, second.bookmark)).happened, null);
});

test('a line in the middle that is broken is counted and passed over', async () => {
  const { broken_lines, use } = await readClaudeCode(chat(asks(1, 0), '{"uuid": \n', '\n', '[1]\n', asks(2, 1)));
  assert.deepEqual([broken_lines, use.turns], [2, 2]);
});

test('a file that was cut or written anew is noticed', async () => {
  const file = chat(asks(1, 0), asks(2, 1), asks(3, 2));
  const { bookmark } = await readClaudeCode(file);
  const lost = async (): Promise<void> => assert.equal((await refusal(readClaudeCode(file, bookmark))).code, 'BOOKMARK_LOST');
  const whole = readFileSync(file, 'utf8');
  truncateSync(file, bookmark.byte - 10);
  await lost();
  writeFileSync(file, whole.replace('turn-3', 'turn-X') + asks(4, 3));
  await lost();
  writeFileSync(file, whole.replace('Go on.', 'Go on and on.') + asks(4, 3));
  await lost();
  writeFileSync(file, whole + asks(4, 3));
  assert.equal((await readClaudeCode(file, bookmark)).source.from, 'turn-4');
});

test('a line of 30 MB is read, and a line beyond the limit is only passed over', async () => {
  const file = chat(asks(1, 0), asks(2, 1, 'x'.repeat(30 * 1024 * 1024)), asks(3, 2));
  const found = await readClaudeCode(file);
  assert.deepEqual([found.use.turns, found.source.to, found.broken_lines], [3, 'turn-3', 0]);
  const lengths: (number | null)[] = [];
  let end = 0;
  for await (const entry of readLines(file, 0, 1024 * 1024)) {
    assert.equal(entry.start, end);
    end = entry.end;
    lengths.push(entry.text?.length ?? null);
  }
  assert.deepEqual([lengths.length, lengths[1], end], [3, null, statSync(file).size]);
});

test('the command takes the bookmark as text or out of a file', async () => {
  const file = chat(asks(1, 0));
  const first = await cli(['read', 'claude-code', file]);
  const kept = join(folder(), 'before.json');
  writeFileSync(kept, first.out);
  appendFileSync(file, asks(2, 1));
  for (const from of [kept, JSON.stringify(JSON.parse(first.out).bookmark)]) {
    const { code, out } = await cli(['read', 'claude-code', file, '--from', from]);
    assert.deepEqual([code, JSON.parse(out).source.from], [0, 'turn-2']);
  }
  assert.equal((await cli(['read', 'claude-code', file, '--from', '{"byte": -1}'])).code, 1);
  assert.equal((await cli(['read', 'other', file])).code, 2);
  assert.equal((await cli(['read', 'claude-code', `${file}.gone`])).code, 1);
});
