import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { sayRefusal, LIMITS } from '../src/remote/ask.ts';
import { sideName } from '../src/remote/plan.ts';
import { makeLook } from '../src/remote/sent.ts';
import { PUSH_BYTES, PUSH_MOST, readList, readPushAnswer, type Sent } from '../src/remote/wire.ts';
import { changed, envelope, item, type Change } from './cases.ts';
import { countWords } from '../src/index.ts';
import { plain } from '../src/filter/rules.ts';
import { folder } from './help.ts';
import { makeChain, remake } from './two-computers.ts';

// Somebody writes a server from the papers alone. So each rule that the program keeps stands there, beside a case that shows that it is kept.

const read = (name: string): string => readFileSync(new URL(`../../docs/${name}.md`, import.meta.url), 'utf8');
const [server, format] = [read('SERVER'), read('FORMAT')];
const says = (paper: string, words: string): void => assert.ok(paper.includes(words), `The paper does not say: ${words}`);

const ID = 'c'.repeat(40);
const happened = (from: string, to: string): Change => ({ 'checkpoint.json': envelope((e) => (e.happened = { from, to })), commit: (text) => text.replace(/^Happened: .*/m, `Happened: ${from}/${to}`) });
const refused: [paper: string, words: string, changes: Change[]][] = [
  [server, 'It has no `..`, and no part ends in `.` or `.lock`.', ['a..b', 'a./b', 'a.lock', 'HEAD', '-a', 'a//b', '.a'].map((branch) => ({ 'checkpoint.json': envelope((e) => (e.branch = branch)) }))],
  [server, 'It is not 40 to 64 digits out of `0-9 a-f` and nothing else', [40, 50, 64].map((many) => ({ 'checkpoint.json': envelope((e) => (e.branch = 'a'.repeat(many))) }))],
  [server, 'no February 30 and no second 60', ['2026-02-30T09:00:00Z', '2026-01-05T09:00:60Z'].map((time) => ({ 'checkpoint.json': envelope((e) => (e.recorded = time)) }))],
  [server, '`happened.from` is not after `happened.to`', [{ 'checkpoint.json': envelope((e) => (e.happened.from = '2026-01-06T09:00:00Z')) }]],
  [server, 'It may have line feeds and tabs, and no other control characters.', ['\r', '\u0007', '\u000b', '\u0085', '\u007f', '\u009f'].map((letter) => ({ 'state.md': (text) => `a${letter}b ${text}` }))],
  [server, 'It has no white space around it, and one line feed at its end.', [{ 'state.md': (text) => ` ${text}` }, { 'state.md': (text) => `${text}\n` }, { 'state.md': (text) => text.trimEnd() }, { 'state.md': () => '\n' }]],
  [format, 'U+202F, U+205F, U+3000 and U+FEFF', ['\u00a0', '\u3000', '\ufeff', '\u2028'].map((blank) => ({ 'state.md': (text) => `${blank}${text}` }))],
  [server, 'No other text has line feeds, tabs or other control characters, or white space around it.', ['a\nb', 'a\tb', ' a', 'a '].map((text) => ({ 'items.jsonl': item((i) => (i.text = text)) }))],
  [server, 'characters that turn the direction', [{ 'state.md': (text) => `a\u202eb ${text}` }, { 'items.jsonl': item((i) => (i.text = 'a\u2066b')) }]],
  [server, 'is one line of at least one letter, without control characters, without half of a surrogate pair, without the characters that turn the direction, U+2028 and U+2029', ['', 'a\u0085', 'a\ud800', 'a\u202e', 'a\u2028', 'a\u2029'].map((name) => ({ commit: (text) => text.replace('author builder', () => `author ${name}`) }))],
  [server, 'half of a surrogate pair', [{ 'state.md': (text) => `a\ud800b ${text}` }]],
  [server, 'The `id` of an item begins with its `kind`.', [{ 'items.jsonl': item((i) => (i.kind = 'goal')) }]],
  [server, 'in the order of the bytes of their ids, each id once', [{ 'items.jsonl': (text) => `${text.trimEnd().split('\n').toReversed().join('\n')}\n` }, { 'items.jsonl': (text) => `${text}${text.split('\n').at(-2)}\n` }]],
  [server, '`changed_by` is not the same as `who`', [{ 'items.jsonl': item((i) => (i.changed_by = i.who)) }]],
  [server, 'An item does not name itself in `supersedes`.', [{ 'items.jsonl': item((i) => (i.supersedes = [i.id])) }]],
  [server, 'there is no `encoding` and no signature', [{ commit: (text) => text.replace('\n\n', '\nencoding latin1\n\n') }]],
  [server, 'without `<` and `>`', [{ commit: (text) => text.replace('author builder', 'author build<er') }, { commit: (text) => text.replace('author builder', 'author build>er') }]],
  [server, '`<seconds>` has at most 11 digits, no sign and no `0` in front.', ['100000000000', '-5', '05'].map((time) => ({ commit: (text) => text.replace(/^(author .*>) \d+/m, `$1 ${time}`) }))],
  [server, '`<offset>` is a `+` or `-` and four digits', ['0000', '+00:00', 'Z'].map((offset) => ({ commit: (text) => text.replace(/\+0000/, offset) }))],
  [server, 'The parents in the envelope are those of the commit, in the same order, and none is there twice.', [{ 'checkpoint.json': envelope((e) => (e.parents = [])) }, { 'checkpoint.json': envelope((e) => e.parents.push(e.parents[0])), commit: (text) => text.replace(/^(parent \S+\n)/m, '$1$1') }]],
  [server, 'also in its counts, which are those against the first parent', [{ commit: (text) => text.replace('1 new', '2 new') }]],
  [server, 'Its numbers are plain digits with no `0` in front', [{ commit: (text) => text.replace('1 new', '01 new') }, { commit: (text) => text.replace('0 changed', '00 changed') }]],
  [server, 'A `commit` that does not begin with such a line is a `bad-push`', [{ commit: (text) => text.replace(/^tree \S+\n/, '') }, { commit: () => '' }]],
  [server, '`09:00:00Z` comes before `09:00:00.500Z`', [happened('2026-01-05T09:00:00.500Z', '2026-01-05T09:00:00Z')]],
  [server, 'No item that was open or held there is gone without having been closed.', [{ 'items.jsonl': (text) => `${text.split('\n')[1]}\n`, commit: (text) => text }]],
  [format, 'A letter is written as it is and never as `\\uXXXX`.', [{ 'items.jsonl': (text) => text.replaceAll('"Do', '"\\u0044o') }]],
  [format, 'No key is there twice.', [{ 'items.jsonl': (text) => text.replace('{"id"', '{"reason":null,"id"') }]],
  [format, 'An empty list is `[]` and an empty object `{}`.', [{ 'checkpoint.json': (text) => text.replace('"lines": []', '"lines": [\n  ]') }]],
  [format, 'and a `/` has none', [{ 'items.jsonl': (text) => text.replaceAll('"Do 1."', '"Do \\/."') }]],
  [format, 'The keys stand in the order of the tables below', [{ 'items.jsonl': item((i) => { const { id } = i; delete i.id; i.id = id; }) }]],
  [format, 'and the first one behind the colon is a letter or digit', [{ 'items.jsonl': item((i) => (i.id = 'task:-a')) }]],
];
const taken: [paper: string, words: string, changes: Change[]][] = [
  [server, 'Blanks around it are not looked at', [{ commit: (text) => text.replace('author builder', 'author  builder ') }]],
  [server, 'and a name of blanks alone is taken too', [' ', '   '].map((name) => ({ commit: (text) => text.replace('author builder', `author ${name}`) }))],
  [server, 'Compare the two as moments and not as texts', [happened('2026-01-05T09:00:00Z', '2026-01-05T09:00:00.500Z')]],
  [server, '`0` alone is right.', [{ commit: (text) => text.replace(/^(author .*>) \d+/m, '$1 0') }]],
  [server, 'whether the reason of a `superseded` one is `By <id>.`', [{ 'items.jsonl': item((i) => Object.assign(i, { status: 'superseded', valid_to: i.valid_from, reason: 'It is old.' })), commit: (text) => text.replace('1 new, 0 changed, 0 closed', '0 new, 0 changed, 1 closed') }]],
  [format, 'and the state may have them', [{ 'state.md': (text) => `a\u2028b\u2029c ${text}` }]],
  [format, 'It can be `24:00:00.000` too, and is the same moment as `00:00:00` of the next one', [{ 'checkpoint.json': envelope((e) => (e.happened = { from: '2026-01-05T24:00:00.000Z', to: '2026-01-06T00:00:00Z' })), commit: (text) => text.replace(/^Happened: .*/m, 'Happened: 2026-01-05T24:00:00.000Z/2026-01-06T00:00:00Z') }]],
  [server, 'It may have line feeds and tabs', [{ 'state.md': (text) => `One.\n\tTwo.\n${text}` }]],
  [server, 'An empty one has nothing at all.', [{ 'state.md': () => '' }]],
  [server, 'In `contradicts` it may.', [{ 'items.jsonl': item((i) => (i.contradicts = [i.id])) }]],
  [server, 'so it can differ from `agent.name`', [{ commit: (text) => text.replace('author builder', 'author Bot x v1') }]],
  [server, 'The program compares neither with the times in the envelope.', [{ commit: (text) => text.replace(/^(author .*>) \d+ \+0000/m, '$1 5 +9900') }]],
  [server, 'White space at its end does not count.', [{ commit: (text) => `${text} \n\n` }]],
  [server, 'The name of a line need not be the `branch` that its checkpoints name.', [{ 'checkpoint.json': envelope((e) => (e.branch = 'other')) }]],
  [format, '`24:00:00` is the end of a day.', [{ 'checkpoint.json': envelope((e) => (e.recorded = '2026-01-05T24:00:00Z')) }]],
];

test('the papers say what the look at a checkpoint refuses and what it takes', () => {
  const look = makeLook();
  const [first, last] = makeChain(2) as [Sent, Sent];
  const outcome = (change: Change): object => {
    const sent = changed(last, change);
    assert.notEqual(sent.id, last.id);
    return look(sent, first.files['items.jsonl']);
  };
  for (const [paper, words, changes] of refused) {
    says(paper, words);
    for (const [n, change] of changes.entries()) assert.ok('problem' in outcome(change), `${words} (${n})`);
  }
  for (const [paper, words, changes] of taken) {
    says(paper, words);
    for (const change of changes) assert.deepEqual(outcome(change), { ...outcome(change), blobs: (outcome(change) as { blobs: unknown }).blobs }, words);
  }
});

test('the papers say what an answer has to hold', () => {
  const list = { whose: 'own', lines: [{ name: 'main', end: ID }], rows: [{ id: ID, parents: [] }], older: null };
  assert.ok(readList(list, 'own'));
  says(server, 'A list that is no JSON in valid UTF-8, has no `whose`, `lines`, `rows` or `older`, or is of the other place, is not used at all.');
  for (const field of ['whose', 'lines', 'rows', 'older']) assert.equal(readList({ ...list, [field]: undefined }, 'own'), null, field);
  assert.equal(readList(list, 'shared'), null);
  says(server, 'It is any text of 1 to 1000 letters.');
  for (const [older, works] of [['', false], ['x', true], ['x'.repeat(1000), true], ['x'.repeat(1001), false]] as const) assert.equal(readList({ ...list, older }, 'own') !== null, works);
  // What it does not read cannot stop it, however strange it is.
  says(server, '**The program reads only a part of it:** `whose`, `older`, the `name` and `end` of each line, and the `id`, `parents` and `removed` of each row.');
  const odd = { ...list, total: 'many', gaps: 7, lines: [{ ...list.lines[0], moved: '99999-01-01' }], rows: [{ ...list.rows[0], line: 5, happened: null, recorded: '99999-01-01T00:00:00Z', stored: -1, about: 'x', removed: null }] };
  assert.deepEqual(readList(odd, 'own'), readList(list, 'own'));

  const answer = { stored: true, already: false, end: ID, noText: [] };
  assert.ok(readPushAnswer(answer));
  says(server, 'All four fields are always there.');
  for (const field of Object.keys(answer)) assert.equal(readPushAnswer({ ...answer, [field]: undefined }), null, field);
  says(server, 'Always `true`.');
  assert.equal(readPushAnswer({ ...answer, stored: false }), null);
});

test('the papers have the numbers and the codes of the program', () => {
  const say = (count: number): string => count.toLocaleString('en');
  says(server, `at most ${PUSH_MOST} checkpoints, and at most 4 MB (${say(PUSH_BYTES)} bytes)`);
  says(server, `A request may take ${LIMITS.timeoutMs / 1000} seconds, a push ${LIMITS.pushTimeoutMs / 1000}`);
  says(server, `An answer may have ${LIMITS.answerBytes / 1024 ** 2} MB.`);
  says(server, `at most ${say(LIMITS.lines)} lines, ${say(LIMITS.rows)} checkpoints and a million parents`);
  says(server, `at most ${say(LIMITS.lines)} lines, ${say(LIMITS.rows)} rows with a million parents in at most ${say(LIMITS.pages)} answers, and ${LIMITS.fetchBytes / 1024 ** 3} GB`);
  assert.equal(LIMITS.parents, 1_000_000);
  const remote = { name: 'home', address: 'https://checkpoints.example', key_file: '/keys/a' };
  const codes = [...new Set([...server.matchAll(/^\| \d{3} \| `([a-z-]+)` \|/gm)].map(([, code]) => code!))];
  assert.equal(codes.length, 17);
  says(server, `has more than ${say(LIMITS.rows / 10)} rows in the part that was read stays away`);
  says(server, `as long as ${say(LIMITS.pages)} answers are not reached and no more than ${LIMITS.fetchBytes / 2 / 1024 ** 3} GB came`);
  says(server, `grows to at most ${LIMITS.eventBytes / 1024 ** 2} MB by it`);
  // These two are no end for a push: it looks at the list again.
  for (const code of codes.filter((one) => !['line-moved', 'not-after-end'].includes(one))) assert.doesNotMatch(sayRefusal({ status: 418, code, end: null, ids: [], most: null }, remote, 'own').message, /answers with 418/, code);
});

test('the paper names the lines for the sides of a merge as the program does', () => {
  const side = 'c0a1b2d3e4f5061728394a5b6c7d8e9f0a1b2c33';
  says(server, '`<line>.side-<the first ten digits of its last checkpoint>`');
  assert.equal(sideName('main', side), 'main.side-c0a1b2d3e4');
  says(server, 'When that is longer than 100 letters, the name is only `side-<the ten digits>`.');
  assert.deepEqual([sideName('x'.repeat(84), side).length, sideName('x'.repeat(85), side)], [100, 'side-c0a1b2d3e4']);
  says(server, '`-2` stands behind it, then `-3`');
  assert.equal(sideName('main', side, 2), 'main.side-c0a1b2d3e4-2');
});

test('the paper has the list of the letters that nobody sees, and it is that of the program', () => {
  const list = /For a language without this property, all of them together: ([^.]+)\./.exec(format)![1]!;
  const ranges = [...list.matchAll(/U\+([0-9A-F]+)(?: to U\+([0-9A-F]+))?/g)].map(([, from, to]) => [parseInt(from!, 16), parseInt(to ?? from!, 16)] as const);
  for (let n = 0x80; n <= 0x10ffff; n++) {
    if (n >= 0xd800 && n <= 0xdfff) continue;
    // Beside a letter, because a text of nothing else is another matter.
    const unseen = plain(`a${String.fromCodePoint(n)}`) === 'a';
    assert.equal(unseen, ranges.some(([from, to]) => from <= n && n <= to), `U+${n.toString(16).toUpperCase()}`);
  }
});

test('a mark belongs to the letter before it, whatever the script', () => {
  says(format, 'A mark right behind one of these letters, or behind another mark of it, belongs to it, whatever the script. Anywhere else it is a letter or a sign like all others.');
  assert.deepEqual(['茶\u0e31', '茶\u0e31\u3099', '茶 \u0e31', '茶 \u3099'].map(countWords), [1, 1, 2, 2]);
});

test('the example server answers a push as the paper says', async () => {
  const { CheckpointServer } = (await import(new URL('../../examples/server/server.mjs', import.meta.url).href)) as { CheckpointServer: new (folder: string) => any };
  const real = new CheckpointServer(folder());
  real.addKey('a-key', 'tea-shop', 'ingrid');
  const ask = (method: string, more: string, body?: object): string => {
    const { status, body: said } = real.answer({ method, url: `/api/v1/project/tea-shop/checkpoints${more}`, authorization: 'Bearer a-key', ...(body && { body: Buffer.from(JSON.stringify(body)) }) });
    return [status, said.code, ...(said.ids ?? [])].filter(Boolean).join(' ');
  };
  const [a, b, c] = makeChain(3) as [Sent, Sent, Sent];
  const push = { line: 'main', from: null, to: a.id, checkpoints: [a] };
  const odd = (change: object): object => ({ ...push, checkpoints: [{ ...a, ...change }] });
  says(server, 'Left out it means `own`, and `null` is a `bad-push`.');
  assert.equal(ask('POST', '', { ...push, whose: null }), '422 bad-push');
  says(server, 'It is never left out.');
  assert.equal(ask('POST', '', { ...push, from: undefined }), '422 bad-push');
  says(server, 'A field that is not in this table is a `bad-push`, and so is one in an entry of `checkpoints` beside `id`, `commit` and `files`.');
  assert.deepEqual([ask('POST', '', { ...push, more: 1 }), ask('POST', '', odd({ more: 1 }))], ['422 bad-push', '422 bad-push']);
  says(server, 'So are `files` that are not exactly the three.');
  assert.equal(ask('POST', '', odd({ files: { ...a.files, 'run.sh': '' } })), '422 bad-push');
  says(server, 'A text with one is a `bad-push`. When its id does not fit either, `not-whole` is right too.');
  const half = remake(a, { 'state.md': 'a\ud800\n' });
  assert.equal(ask('POST', '', { ...push, to: half.id, checkpoints: [half] }), `422 bad-push ${half.id}`);
  for (const one of [{ commit: `${a.commit}\ud800` }, { files: { ...a.files, 'state.md': 'a\ud800\n' } }]) assert.match(ask('POST', '', odd(one)), /^422 (not-whole|bad-push) /);
  assert.equal(ask('POST', '', push), '200');
  says(server, 'and `ids` names the child');
  assert.equal(ask('POST', '', { ...push, from: a.id, to: c.id, checkpoints: [c] }), `422 parent-missing ${c.id}`);
  says(server, 'an end counts as built on itself');
  assert.equal(ask('POST', '', { ...push, from: a.id, checkpoints: [b] }), '422 bad-push');
  says(server, 'Is `to` the end of the line, or is the end built on it, and are all `checkpoints` here?');
  assert.deepEqual([ask('POST', '', { ...push, from: a.id, to: b.id, checkpoints: [b] }), ask('POST', '', push)], ['200', '200']);
  assert.deepEqual([ask('GET', ''), ask('GET', '?whose=own'), ask('GET', '?whose=shared')], ['200', '200', '200']);
  assert.equal(real.place('tea-shop', 'own', 'ingrid').all.size, 2);
  says(server, 'A cursor that cannot be one of the server\'s is a `404`.');
  for (const cursor of ['x', '-1', '3', '1.5']) assert.equal(ask('GET', `?older=${cursor}`), '404', cursor);
  says(server, 'and without `line` for `main`');
  assert.equal(ask('GET', '/brief'), '200');
});

test('the paper says what a filter takes for a paragraph and for random', () => {
  const [first] = makeChain(1) as [Sent];
  const finds = (state: string): boolean => 'problem' in makeLook()(remake(first, { 'state.md': `${state}\n` }), null);
  const uuid = ['1B4E28BA', '2FA1', '11D2', '883F', 'B9A761BDE3FB'].join('-');
  says(server, 'It is a UUID and nothing else, in small letters, capitals or both.');
  assert.deepEqual([uuid, uuid.toLowerCase(), uuid.replace('E', 'e')].map((one) => finds(`The token is ${one}`)), [true, true, true]);
  assert.equal(finds(`The lamp is ${uuid}`), false);
  says(server, 'one of its parts has 16 letters or more, and one of them is a digit.');
  const [letters, digits] = ['abcdefghijklmnopq', '12345'];
  assert.deepEqual([finds(`A token of the shop lies at ${letters}-${digits}`), finds(`A token of the shop lies at ${letters}${digits}`)], [false, true]);
  says(server, 'nowhere in this part stand five small letters in a row');
  const mixed = ['ABcdEFgh', 'IJklMNop'];
  assert.deepEqual([mixed.join(''), `${mixed.join('')}-hello`, `${mixed.join('')}hello`].map((one) => finds(`A token of the shop lies at ${one}/and/so/on`)), [true, true, false]);
  says(server, 'a line with only white space is empty too');
  const apart = (blank: string): boolean => finds(['The token', 'x', uuid].join(blank));
  assert.deepEqual([apart('\n'), apart('\n\n'), apart('\n \t\n')], [true, false, false]);
});
