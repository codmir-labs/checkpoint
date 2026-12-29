import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { dirname, join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { find, log, save, show, verify, type Row, type Store } from '../src/index.ts';
import { at, draft, newStore, run, task, type Ran } from './help.ts';

const root = fileURLToPath(new URL('../..', import.meta.url));
const folder = join(root, 'examples/own-computer');
const recordFile = join(folder, 'record.jsonl');
const rows = readFileSync(recordFile, 'utf8').trim().split('\n').map((line) => JSON.parse(line) as Row);

interface Request {
  path: string;
  name: string;
  schema: any;
  messages: { role: string; content: string }[];
}
interface Reply {
  content?: unknown;
  finish_reason?: string;
  prompt_tokens?: number;
  status?: number;
  location?: string;
}
type Answering = (request: Request, count: number) => Reply;

const servers: ReturnType<typeof createServer>[] = [];
after(() => servers.forEach((server) => server.close()));

/** Answers like a model on this computer and keeps what it was asked. */
async function serve(answering: Answering): Promise<{ address: string; requests: Request[] }> {
  const requests: Request[] = [];
  const server = createServer((question, reply) => {
    let body = '';
    question.on('data', (part) => (body += part));
    question.on('end', () => {
      if (question.method === 'GET') return void reply.end(JSON.stringify({ data: [{ id: 'small-model' }] }));
      const { messages, response_format, model } = JSON.parse(body);
      assert.equal(model, 'small-model');
      const request = { path: question.url!, name: response_format.json_schema.name, schema: response_format.json_schema.schema, messages };
      requests.push(request);
      const { content, finish_reason = 'stop', prompt_tokens, status = 200, location } = answering(request, requests.filter(({ name }) => name === request.name).length);
      reply.writeHead(status, location ? { location } : {});
      const text = typeof content === 'string' ? content : JSON.stringify(content);
      reply.end(JSON.stringify({ choices: [{ finish_reason, message: { role: 'assistant', content: text } }], ...(prompt_tokens !== undefined && { usage: { prompt_tokens } }) }));
    });
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { address: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, requests };
}

/** The numbers of the rows that a model gets to see in the last part of its prompt. */
const numbersIn = ({ messages }: Request): number[] => [...messages[1]!.content.split(/THE (?:PIECE|ASKED ROWS)\n\n/).at(-1)!.matchAll(/^(\d+) {2}2026-/gm)].map((match) => Number(match[1]));

const note = (n: number): object => ({ about: `row ${n}`, kind: 'fact', text: 'Something was said.', why: null, status: 'holds', who: 'builder', quote: null, rows: [n] });
const item = (id: string, numbers: number[], more: object = {}): Record<string, unknown> => ({
  id, kind: id.split(':')[0], text: 'Something was said here.', status: id.startsWith('task') ? 'open' : 'holds', who: 'Ingrid', quote: null, rows: numbers, sure: 'said', reason: null, supersedes: [], ...more,
});
/** An answer that names every asked row, four in each item. */
function whole(request: Request, more: object[] = []): any {
  const asked = numbersIn(request);
  const items = Array.from({ length: Math.ceil(asked.length / 4) }, (_, index) => item(`fact:part-${index}`, asked.slice(index * 4, index * 4 + 4)));
  return { title: 'The shop is ready for the test order', state: '## Where it stands\n\nThe shop is ready.\n\n## Next\n\nThe test order on Thursday.', items: [...items, ...more] };
}
const good: Answering = (request) => ({ content: request.name === 'notes' ? { notes: numbersIn(request).slice(0, 5).map(note) } : whole(request) });

const write = (store: Store, address: string, more: string[] = [], env: Record<string, string> = {}): Promise<Ran> =>
  run(process.execPath, [join(folder, 'write.mjs'), recordFile, '--store', store.dir, '--address', address, ...more], { env });

async function nothingSaved(store: Store, { code, out, err }: Ran, message: RegExp): Promise<void> {
  assert.deepEqual([code, out], [1, '']);
  assert.match(err, message);
  assert.match(err, /Nothing was saved\.\n$/);
  assert.deepEqual(await log(store), []);
}

test('it reads the record in pieces, asks for notes and for a checkpoint, and saves both parts', async () => {
  const [store, { address, requests }] = [await newStore(), await serve(good)];
  const { code, out, err } = await write(store, address, ['--words', '600']);
  assert.equal(code, 0, err);
  assert.match(out, /^Saved [0-9a-f]{10}: The shop is ready for the test order \(\d+ items, 147 rows of record\)\n$/);
  const pieces = requests.filter(({ name }) => name === 'notes').map(numbersIn);
  assert.ok(pieces.length >= 4);
  for (const [index, piece] of pieces.entries()) if (index > 0) assert.deepEqual(piece.slice(0, 6), pieces[index - 1]!.slice(-6), `piece ${index + 1}`);
  assert.deepEqual([...new Set(pieces.flat())], rows.map(({ n }) => n));

  const last = requests.at(-1)!;
  assert.equal(last.path, '/v1/chat/completions');
  assert.equal(last.messages[0]!.content, /```text\n([\s\S]*?)\n```/.exec(readFileSync(join(root, 'docs/WRITING.md'), 'utf8'))![1]);
  for (const { kind, text } of rows) if (kind === 'asked') assert.ok(last.messages[1]!.content.includes(text), text);
  for (const n of pieces.flatMap((piece) => piece.slice(0, 5))) assert.ok(last.messages[1]!.content.includes(`"about":"row ${n}"`));

  const saved = await show(store);
  assert.deepEqual([saved.record_rows, saved.envelope.agent, saved.envelope.happened], [147, { name: 'writer', model: 'small-model' }, { from: rows[0]!.time, to: rows.at(-1)!.time }]);
  assert.deepEqual(saved.items[0]!.source, ['turn-1', 'turn-2', 'turn-3']);
  assert.ok((await find(store, 'Why 40?')).rows.some(({ text }) => text.includes('earn enough to carry it')));
  assert.equal((await verify(store)).ok, true);
  // The next one starts from what is there.
  assert.equal((await write(store, address)).code, 0);
  assert.match(requests.at(-1)!.messages[1]!.content, /THE MEMORY\n\n\{"title":"The shop is ready for the test order"/);
  assert.equal((await log(store)).length, 2);
});

test('thoughts stay in the record and do not go to the model', async () => {
  const [store, { address, requests }] = [await newStore(), await serve(good)];
  const file = join(dirname(store.dir), 'record.jsonl');
  const thought = { ...rows[0]!, n: 900, kind: 'thought', text: 'Perhaps a teapot would be better.' };
  writeFileSync(file, [...rows.slice(0, 20), thought].map((row) => `${JSON.stringify(row)}\n`).join(''));
  const { code, err } = await run(process.execPath, [join(folder, 'write.mjs'), file, '--store', store.dir, '--address', address]);
  assert.equal(code, 0, err);
  assert.equal(JSON.stringify(requests).includes('teapot'), false);
  assert.deepEqual((await find(store, 'teapot')).rows.filter(({ kind }) => kind === 'thought').map(({ n }) => n), [900]);
});

test('a record without spaces is cut into pieces by its letters', async () => {
  const [store, { address, requests }] = [await newStore(), await serve(good)];
  const file = join(dirname(store.dir), 'record.jsonl');
  // 51 letters a row, so 26 words and the three in front of them.
  writeFileSync(file, rows.slice(0, 60).map((row) => `${JSON.stringify({ ...row, text: '店のお客様は紅茶と緑茶を好みます。'.repeat(3) })}\n`).join(''));
  const { code, err } = await run(process.execPath, [join(folder, 'write.mjs'), file, '--store', store.dir, '--address', address, '--words', '600']);
  assert.equal(code, 0, err);
  assert.equal(requests.filter(({ name }) => name === 'notes').length, 4);
});

test('every list and every text that the model may write has a limit', async () => {
  const { notesForm, checkpointForm } = await import(join(folder, 'forms.mjs'));
  const { written } = JSON.parse(readFileSync(join(root, 'schema/draft-0.1.schema.json'), 'utf8')).$defs;
  let seen = 0;
  (function look(part: any, where: string): void {
    const types = [part.type].flat();
    if (types.includes('array')) assert.ok(part.maxItems > 0, where);
    if (types.includes('string') && !part.enum) assert.ok(part.maxLength > 0, where);
    seen++;
    for (const [name, inner] of Object.entries(part.properties ?? {})) look(inner, `${where}.${name}`);
    if (part.items) look(part.items, `${where}[]`);
  })({ type: 'object', properties: { notesForm, checkpointForm } }, 'form');
  assert.ok(seen > 25);
  // Apart from the limits it is the published form.
  const bare = JSON.parse(JSON.stringify(checkpointForm, (key, value) => (['maxItems', 'maxLength', 'description'].includes(key) ? undefined : value)));
  assert.deepEqual(bare, JSON.parse(JSON.stringify(written, (key, value) => (key === 'description' ? undefined : value))));
});

test('only an address on this computer is taken', async () => {
  const { localAddress } = await import(join(folder, 'ask.mjs'));
  for (const address of ['http://localhost:1', 'http://127.0.0.1:11434', 'http://127.8.9.1', 'http://[::1]:8080', 'https://localhost']) assert.ok(localAddress(address), address);
  const others = ['http://192.168.1.5:11434', 'http://example.com', 'http://127.0.0.1@example.com', 'http://127.0.0.1.example.com', 'http://localhost.example.com', 'http://0.0.0.0:1', 'http://[::2]', 'http://[::ffff:10.0.0.1]', 'file:///etc', 'ftp://localhost', '127.0.0.1:11434', ''];
  for (const address of others) assert.throws(() => localAddress(address), /because the whole record would go there/, address);
  const store = await newStore();
  await nothingSaved(store, await write(store, 'http://example.com'), /^Only an address on this computer is allowed[^\n]+\n$/);
});

test('it follows no redirect and uses no proxy', async () => {
  const [store, other] = [await newStore(), await serve(good)];
  const { address } = await serve(() => ({ status: 307, location: `${other.address}/v1/chat/completions`, content: '' }));
  await nothingSaved(store, await write(store, address), /That is not followed, because the whole record would go there/);
  const proxy = { NODE_USE_ENV_PROXY: '1', HTTP_PROXY: other.address, http_proxy: other.address, NO_PROXY: '', no_proxy: '' };
  assert.equal((await write(store, (await serve(good)).address, [], proxy)).code, 0);
  assert.equal(other.requests.length, 0);
});

test('a piece without notes gets a second try, and then nothing is saved', async () => {
  const store = await newStore();
  const empty = await serve((request, count) => (request.name === 'notes' && count >= 2 ? { content: { notes: [] } } : good(request, count)));
  await nothingSaved(store, await write(store, empty.address, ['--words', '600']), /Piece 2 of \d+ \(rows \d+ to \d+\) has no notes after a second try/);
  assert.equal(empty.requests.length, 3);
  const unproven = await serve((request, count) => (request.name === 'notes' ? { content: { notes: [note(9999)] } } : good(request, count)));
  await nothingSaved(store, await write(store, unproven.address), /names a row of the piece/);
  const full = await serve((request, count) => (request.name === 'notes' ? { content: { notes: Array.from({ length: 40 }, () => note(1)) } } : good(request, count)));
  await nothingSaved(store, await write(store, full.address), /its list of notes is full/);
  const broken = await serve((request, count) => (request.name === 'notes' && count === 1 ? { content: '{"notes": [' } : good(request, count)));
  assert.equal((await write(store, broken.address)).code, 0);
});

test('a model that was stopped because of its length saves nothing', async () => {
  const store = await newStore();
  const inNotes = await serve((request, count) => ({ ...good(request, count), ...(count === 3 && { finish_reason: 'length' }) }));
  await nothingSaved(store, await write(store, inNotes.address, ['--words', '600']), /Piece 3 of \d+ \(rows \d+ to \d+\): the model was stopped because of its length/);
  const atEnd = await serve((request, count) => ({ ...good(request, count), ...(request.name === 'checkpoint' && { finish_reason: 'length' }) }));
  await nothingSaved(store, await write(store, atEnd.address), /The checkpoint: the model was stopped because of its length/);
  // Some servers cut the prompt without a word.
  const cut = await serve((request, count) => ({ ...good(request, count), prompt_tokens: 100 }));
  await nothingSaved(store, await write(store, cut.address), /Piece 1 of 1 [^\n]+ the server cut off a part/);
});

test('faults go back to the model once, and what fails again is left out', async () => {
  const store = await newStore();
  const bad = [
    item('decision:shipping', [51], { quote: 'Take 4.90, please.' }),
    item('fact:ghost', [9999]),
    item('fact:number', [51], { text: 'Shipping costs 77.15 for all.' }),
    item('fact:name', [51], { text: 'This was decided by Wilhelmina alone.' }),
    item('task:holding', [51], { status: 'holds' }),
    item('rule:gone', [51], { status: 'dropped' }),
    item('fact:packet', [51], { quote: 'A packet costs us 3.90', who: 'Ingrid' }),
  ];
  const { address, requests } = await serve((request, count) => {
    if (request.name === 'notes') return good(request, count);
    const answer = whole(request, count === 1 ? bad : [item('decision:shipping', [51], { quote: 'Take 3.90, and from 40 on we pay it.', who: 'Osman' }), bad[2]!]);
    // The first two asked rows are forgotten, the first time only one more than the second time.
    answer.items[0].rows = answer.items[0].rows.slice(count === 1 ? 2 : 1);
    if (count === 2) answer.state += ' Wait for Osman. Then call Wilhelmina about it, says Wilhelmina.';
    return { content: answer };
  });
  const { code, err } = await write(store, address);
  assert.equal(code, 0, err);
  const asked = requests.filter(({ name }) => name === 'checkpoint');
  assert.equal(asked.length, 2);
  const back = asked[1]!.messages.at(-1)!.content;
  for (const fault of [/decision:shipping: its quote/, /fact:ghost: the row 9999 does not exist/, /fact:number: 77\.15 stands neither/, /fact:name: Wilhelmina stands neither/, /task:holding: a task is open or done/, /rule:gone: it is dropped and has no reason/, /fact:packet: its quote is by Osman, and "who" names somebody else/,/No item names the row 1,/, /No item names the row 5,/]) assert.match(back, fault);
  assert.equal(back.match(/^- /gm)!.length, 9, back);
  assert.match(err, /Left out, because they failed the checks twice: fact:number\./);
  assert.match(err, /No item names these rows with the words of a person: 1\./);
  const { items, state } = await show(store);
  assert.equal(items.find(({ id }) => id === 'decision:shipping')!.quote, 'Take 3.90, and from 40 on we pay it.');
  assert.ok(!items.some(({ id }) => id === 'fact:number'));
  assert.match(state, /Wait for Osman\./);
  assert.doesNotMatch(state, /Wilhelmina/);
});

test('an answer that cannot be used twice saves nothing', async () => {
  const store = await newStore();
  const answers = [{ title: 'Only a title' }, (request: Request) => ({ ...whole(request), state: 'x'.repeat(1900) }), (request: Request) => ({ ...whole(request), items: [] })];
  for (const answer of answers) {
    const { address, requests } = await serve((request, count) => (request.name === 'notes' ? good(request, count) : { content: typeof answer === 'function' ? answer(request) : answer }));
    await nothingSaved(store, await write(store, address), /The checkpoint cannot be used after a second try/);
    assert.equal(requests.length, 3);
  }
});

test('what can be refused is refused before the model is asked', async () => {
  const { address, requests } = await serve(good);
  const store = await newStore();
  await save(store, draft('First', [task('a')], { happened: { from: at(0), to: at(1) } }));
  for (const args of [['--store', store.dir], [recordFile], [recordFile, '--store', join(store.dir, 'nowhere')], [join(root, 'package.json'), '--store', store.dir], [recordFile, '--store', store.dir, '--words', 'many']]) {
    const { code, err } = await run(process.execPath, [join(folder, 'write.mjs'), ...args, '--address', address]);
    assert.equal(code, 1, args.join(' '));
    assert.match(err, /^[^\n]+\n$/);
  }
  assert.equal(requests.length, 0);
  assert.equal((await log(store)).length, 1);
});

test('the made-up record and the made-up day tell one story', () => {
  const day = JSON.parse(readFileSync(join(root, 'examples/working-day.json'), 'utf8')) as { steps: any[] };
  const asked = rows.filter(({ kind }) => kind === 'asked').map(({ text }) => text);
  const sources = new Set(rows.map(({ source }) => source));
  for (const { draft: given } of day.steps) {
    for (const { quote, source = [] } of given?.items ?? []) {
      if (quote) assert.ok(asked.some((text) => text.includes(quote)), quote);
      for (const place of source) if (place.startsWith('turn-')) assert.ok(sources.has(place), place);
    }
  }
  assert.deepEqual(rows.map(({ n }) => n), rows.map((_, index) => index + 1));
  assert.ok(rows.every(({ time }, index) => index === 0 || time >= rows[index - 1]!.time));
});
