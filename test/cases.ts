import type { Sent } from '../src/index.ts';
import { FORMAT } from '../src/form/types.ts';
import { writeFiles } from '../src/form/write.ts';
import { writeMessage } from '../src/form/message.ts';
import { makeChain, remake } from './two-computers.ts';

// What is in the folder examples/cases. `npm run cases` writes it, and a test holds the two equal.

export const envelope = (change: (envelope: any) => void) => (text: string): string => {
  const value = JSON.parse(text);
  change(value);
  return `${JSON.stringify(value, null, 2)}\n`;
};
/** Changes the last item, which is the new one. */
export const item = (change: (item: any) => void) => (text: string): string => {
  const lines = text.trimEnd().split('\n').map((line) => JSON.parse(line));
  change(lines.at(-1));
  return lines.map((line) => `${JSON.stringify(line)}\n`).join('');
};
/** Puts a key where the form wants it. */
const behind = (part: any, before: string, key: string, value: unknown): void => {
  const all = Object.entries(part).flatMap((entry) => (entry[0] === before ? [entry, [key, value]] : [entry]));
  for (const old of Object.keys(part)) delete part[old];
  Object.assign(part, Object.fromEntries(all));
};
const newer = envelope((e) => (e.format = 'checkpoint/0.2'));
/** The new item has a date, and the number of the form follows. */
const dated = (due: unknown): Change => ({ 'checkpoint.json': newer, 'items.jsonl': item((i) => behind(i, 'valid_to', 'due', due)) });
const SEAL = '0123456789abcdef'.repeat(4);
const sealed = (record: unknown, format = 'checkpoint/0.2'): Change => ({ 'checkpoint.json': envelope((e) => Object.assign(e, { format, record })) });
const words = (text: string) => (): string => `${text}\n`;
export type Change = { [name in keyof Sent['files']]?: (text: string) => string } & { commit?: (text: string) => string };

/** The message follows the envelope, so that it is not the message that is wrong. */
export function changed(sent: Sent, { commit = (text) => text, ...files }: Change): Sent {
  const now = Object.fromEntries(Object.entries(files).map(([name, change]) => [name, change(sent.files[name as keyof Sent['files']])]));
  const about = now['checkpoint.json'] ? JSON.parse(now['checkpoint.json']) : null;
  const follow = (text: string): string => (about ? text.replace(/\n\n[^\n]*/, () => `\n\n${about.title}`).replace(/^Branch: .*/m, `Branch: ${about.branch}`).replace(/^Recorded: .*/m, `Recorded: ${about.recorded}`) : text);
  return remake(sent, now, (text) => commit(follow(text)));
}

export interface Case {
  /** What it is, in a sentence. */
  what: string;
  /** The words of docs/SERVER.md or docs/FORMAT.md that say so. */
  rule: string;
  /** These come first, and a server takes each one. */
  before?: object[];
  /** The body as an object, or as text when it is none. */
  push?: object;
  body?: string;
  /** Blanks behind the body make it so long. */
  bytes?: number;
  /** Another letter than a blank for that. */
  fill?: string;
  /** No push: what stands behind the address. */
  get?: string;
  answer: { status: number; code?: string; already?: boolean; end?: string | null };
  /** What `checkpoint fetch` does with it when a server lets it in. Not there when no `fetch` can see it. */
  fetch?: 'takes' | 'refuses';
}
/** The name of the case stands in its place. A sender makes one that is new to the server. */
export const LINE = '<line>';
/** Stands inside a key or before it, and is taken out before the case is sent. So no program that looks for keys finds one in the files. */
const CUT = '~~';
/** Looks random to the filter, and to every other program that looks for keys. */
export const RANDOM = ['q7Rk2vXw9Lm4', 'Tz8Bn3Yc6Hd5'].join('');
export function textOf(one: Case): string {
  const text = JSON.stringify(one, null, 2).replace(new RegExp(`ghp_|password|credentials|${RANDOM}`, 'g'), (all) => `${all.slice(0, all.length / 2)}${CUT}${all.slice(all.length / 2)}`);
  // Nobody would see these in the file.
  return `${text.replace(/[\u0085\u200b\u200f\u2028\u202e\ufeff]/g, (letter) => `\\u${letter.charCodeAt(0).toString(16).padStart(4, '0')}`)}\n`;
}

const bad = { status: 422, code: 'bad-push' };
const [first, second, third] = makeChain(3) as [Sent, Sent, Sent];
const push = (checkpoints: Sent[], more: object = {}): object => ({ whose: 'shared', line: LINE, from: null, to: checkpoints.at(-1)?.id, checkpoints, ...more });
const good = (what: string, rule: string, checkpoints: Sent[], more: object = {}): Case => ({ what, rule, push: push(checkpoints, more), answer: { status: 200, already: false, end: checkpoints.at(-1)!.id }, fetch: 'takes' });
const takes = (what: string, rule: string, change: Change): Case => good(what, rule, [first, changed(second, change)]);
const refuses = (what: string, rule: string, change: Change, code = 'bad-push'): Case => ({ what, rule, push: push([first, changed(second, change)]), answer: { status: 422, code }, fetch: 'refuses' });
const refusesAll = (what: string, rule: string, checkpoints: Sent[]): Case => ({ what, rule, push: push(checkpoints), answer: bad, fetch: 'refuses' });
const request = (what: string, rule: string, more: object, answer: Case['answer'] = bad): Case => ({ what, rule, push: push([first, second], more), answer });
const badLine = (what: string, line: string, rule: string): Case => ({ ...request(what, rule, { line }), fetch: 'refuses' });
const goodLine = (what: string, line: string, rule: string): Case => ({ ...good(what, rule, [first, second], { line }), answer: { status: 200, end: second.id } });

/** Many small ones: without items, so that the file stays short. */
function plain(count: number): Sent[] {
  const made: Sent[] = [];
  for (let n = 0; n < count; n++) {
    const parents = made.slice(-1).map(({ id }) => id);
    const day = '2026-01-05T09:00:00Z';
    const about = { format: FORMAT, title: `Small ${n}`, lines: [], branch: 'main', parents, agent: { name: 'builder', model: null }, session: null, happened: { from: day, to: day }, recorded: day, time: {}, use: {}, source: null, left_out: { keys: 0, rules: 0 } };
    const message = writeMessage(about, { new: 0, changed: 0, closed: 0, taken_back: 0 });
    made.push(remake(first, writeFiles({ envelope: about, state: '', items: [] }), (text) => text.replace(/\nauthor[^]*?\n\n[^]*/, (head) => `${parents.map((id) => `\nparent ${id}`).join('')}${head.split('\n\n')[0]}\n\n${message}`)));
  }
  return made;
}
/** Built on both, with the items of the first one. */
function joined([one, other]: [Sent, Sent], order: [Sent, Sent] = [one, other]): Sent {
  return changed(third, {
    'checkpoint.json': envelope((e) => (e.parents = [one.id, other.id])),
    commit: (text) => text.replace(/^parent \S+\n/m, `${order.map(({ id }) => `parent ${id}\n`).join('')}`),
  });
}
const builtOn = (sent: Sent, parent: Sent): Sent => changed(sent, { 'checkpoint.json': envelope((e) => (e.parents = [parent.id])), commit: (text) => text.replace(/^parent \S+/m, `parent ${parent.id}`) });
const side = changed(second, { 'state.md': words('Made on another computer.') });
const closed = changed(second, { 'items.jsonl': item((i) => (i.status = 'done')), commit: (text) => text.replace('1 new, 0 changed, 0 closed', '0 new, 0 changed, 1 closed') });
/** The new item is of another kind, which stands before a task. */
const otherKind = (kind: string, status: string) => (text: string): string => {
  const lines = item((i) => (Object.assign(i, { id: `${kind}:tea`, kind, status }), behind(i, 'valid_to', 'due', '2026-01-09Z')))(text).split('\n');
  return `${[lines[1], lines[0]].join('\n')}\n`;
};
const counting = (words: string): Change => ({ commit: (text) => text.replace(/\d+ changed, \d+ closed/, words) });
const dueFirst = changed(first, dated('2026-01-09-08:00'));
/** The first item has a later date, and there is a second one. */
const dueMoved = changed(builtOn(second, dueFirst), { 'checkpoint.json': newer, 'items.jsonl': (text) => text.replace('"valid_to":null', '"valid_to":null,"due":"2026-01-10-08:00"'), ...counting('1 changed, 0 closed') });
const afterClosed = changed(builtOn(third, closed), { 'items.jsonl': (text) => text.split('\n').filter((line) => !line.includes('long-0001')).join('\n') });

const FORM = 'The envelope and each item keep [the schema]';
const EDGES = 'It has no white space around it, and one line feed at its end.';
const INNER = 'No other text has line feeds, tabs or other control characters, or white space around it.';
const UNKNOWN = 'A field that is not in this table is a `bad-push`';
const HTML = 'a < b & c > d';
const KEY = '`fetch` refuses each checkpoint in which the program\'s own filter finds a key, in both places.';
const token = ['gh', 'p_', 'aB3dE6gH9k'.repeat(4).slice(0, 36)].join('');
const word = ['x1y2', 'z3w4'].join('');
const half = changed(second, { 'state.md': words('One \ud800.') });
const inOwn = changed(second, { 'state.md': words(`The password: ${word}`) });

const state = (text: string): Change => ({ 'state.md': words(text) });
const itsItem = (change: (item: any) => void): Change => ({ 'items.jsonl': item(change) });
const itsEnvelope = (change: (envelope: any) => void): Change => ({ 'checkpoint.json': envelope(change) });
const LINES = 'all `lines` together with a blank between them';
const NEXT = 'each paragraph together with the next one';
const FIRST = 'which are those against the first parent';
const REASON = 'A must for `dropped`, `superseded` and `taken_back`';
const CLOSED = 'It is closed now and was not before.';
const TAKEN = 'It is `taken_back` now and was not before.';
const MARKS = 'Marks, which belong to the letter before them and do not count';
const NUMBER = 'A number is a whole one from 0 to 9007199254740991';
/** Changes the item that stands there. */
const itemAt = (at: number, change: (item: any) => void) => (text: string): string => text.split('\n').map((line, n) => (n === at ? item(change)(line).trimEnd() : line)).join('\n');
const items = (text: string): Change => ({ commit: (commit) => commit.replace(/^Items: .*/m, `Items: ${text}`) });
const happened = (from: string, to: string): Change => ({ ...itsEnvelope((e) => (e.happened = { from, to })), commit: (text) => text.replace(/^Happened: .*/m, `Happened: ${from}/${to}`) });
const ended = (status: string, reason: string | null): Change => ({ ...itsItem((i) => Object.assign(i, { status, reason })), ...items('0 new, 0 changed, 1 closed, 0 taken back') });
const fact = (status: string): Change => ({ 'items.jsonl': (text) => `${item((i) => Object.assign(i, { id: 'fact:tea', kind: 'fact', status }))(text).trimEnd().split('\n').toReversed().join('\n')}\n` });
const date = (seconds: string): Change => ({ commit: (text) => text.replace(/^(author .*>) \d+/m, `$1 ${seconds}`) });
const longest = (quote: number, session: number, lines: number, letters: number): Change => ({ ...itsEnvelope((e) => Object.assign(e, { session: 's'.repeat(session), lines: Array(lines).fill('l'.repeat(letters)) })), ...itsItem((i) => (i.quote = 'q'.repeat(quote))) });
const use = (turns: unknown): Change => itsEnvelope((e) => (e.use = { turns }));
const since = (day: string): Change => itsItem((i) => (i.valid_from = day));
/** The side knows less than main, so the counts of the merge are others against each of its parents. */
const poorer = changed(second, { 'items.jsonl': (text) => `${text.split('\n')[0]}\n`, ...state('Made on another computer.'), ...items('0 new, 0 changed, 0 closed, 0 taken back') });
const merge = joined([second, poorer]);
const nowhere = changed(second, state('This one is never sent.'));
const closedAgain = (text: string): Sent => changed(builtOn(third, closed), { 'items.jsonl': itemAt(1, (i) => Object.assign(i, { status: 'dropped', reason: 'Nobody needs it.' })), ...items(text) });
const takenBack = (text: string): Change => ({ 'items.jsonl': itemAt(0, (i) => Object.assign(i, { status: 'taken_back', reason: 'It was never true.' })), ...items(text) });
/** A piece that looks random, and the word for a key so many letters behind it. */
const near = (letters: number): Change => state(`The page has ${RANDOM}${' and'.repeat(9).slice(0, letters - 1)} token`);
/** The word first: it begins so many letters before the piece. */
const far = (letters: number): Change => state(`The token${' and'.repeat(15).slice(0, letters - 6)} ${RANDOM} stands on the page.`);

export const cases: Record<string, Case> = {
  // Pushes that are right.
  'good-first': good('The first checkpoint of a line.', 'When it is not there, this push makes it.', [first]),
  'good-two': good('Two, one built on the other.', 'parents before their children', [first, second]),
  'good-next': { ...good('A line goes on.', 'Its new end is built on the old one', [second, third], { from: first.id }), before: [push([first])] },
  'good-merge': good('A merge with both of its sides.', '**in the same request as the merge**', [first, second, side, joined([second, side])]),
  'good-closed-item-gone': good('An item that the parent closed is not there any more.', 'A closed item stands in the checkpoint that closes it and is gone from the next one.', [first, closed, afterClosed]),
  'good-fifty': good('As many as one push may have.', 'at most 50 checkpoints', plain(50)),
  'good-without-whose': { ...request('Without `whose` the own place is meant.', 'This is meant when `whose` is left out.', { whose: undefined }, { status: 200, already: false, end: second.id }), fetch: 'takes' },
  'good-line-for-old': { ...request('No checkpoints, and a new line to one that is there.', 'It makes or moves a line to something that is there already', { checkpoints: [], to: first.id }, { status: 200, already: false, end: first.id }), before: [push([first], { line: `${LINE}-a` })], fetch: 'takes' },
  'good-some-are-here': { ...good('One of the checkpoints is there already.', 'so some of these can be here already', [first, second], { from: first.id }), before: [push([first])] },
  'good-state-tabs': takes('A state with line feeds and tabs.', 'It may have line feeds and tabs', { 'state.md': words('One.\n\n\tTwo.') }),
  'good-state-empty': takes('A state with nothing in it.', 'An empty one has nothing at all.', { 'state.md': () => '' }),
  'good-state-600-words': takes('As many words as a state may have.', 'The state has at most [600 words]', { 'state.md': words(Array(600).fill('tea').join(' ')) }),
  'good-state-1200-chinese-letters': takes('Two Chinese letters are one word.', 'so there two letters count as one word', { 'state.md': words('茶'.repeat(1200)) }),
  'good-text-500-emoji': takes('A length counts code points: neither bytes nor pieces of UTF-16.', 'which count code points of Unicode and not bytes', { 'items.jsonl': item((i) => (i.text = '🫖'.repeat(500))) }),
  'good-other-author': takes('The author has another name than the agent.', 'so it can differ from `agent.name`', { commit: (text) => text.replace('author builder', 'author Bot x v1') }),
  'good-other-date': takes('The dates of the commit are not those of the envelope.', 'The program compares neither with the times in the envelope.', { commit: (text) => text.replace(/^(author .*>) \d+ \+0000/m, '$1 5 +9900') }),
  'good-message-end': takes('More white space at the end of the message.', 'White space at its end does not count.', { commit: (text) => `${text} \n\n` }),
  'good-other-branch': takes('The checkpoint names another branch than the line.', 'The name of a line need not be the `branch` that its checkpoints name.', { 'checkpoint.json': envelope((e) => (e.branch = 'other')) }),
  'good-end-of-day': takes('24:00:00 is a time.', '`24:00:00` is the end of a day.', { 'checkpoint.json': envelope((e) => (e.recorded = '2026-01-05T24:00:00Z')) }),
  'good-contradicts-itself': takes('An item names itself in `contradicts`.', 'In `contradicts` it may.', { 'items.jsonl': item((i) => (i.contradicts = [i.id])) }),
  'good-commit-id': takes('A long id that opens nothing is no key.', 'It is the id of a commit or a request, or the fingerprint of a key.', { 'state.md': words('The token page came with commit 5643a9ac00d2f14b6a0f3f1c7c4f7e0a5b7c9d1e.') }),
  'good-word-token': takes('A sentence about keys holds no key.', 'A word like "token" can stand in one of them and the token in the next', { 'state.md': words('The password page is ready, and the token for the shop is still missing.') }),
  'good-due-day': takes('A task that is due on a day.', 'or a day with the offset of its clock', dated('2026-01-09Z')),
  'good-due-day-of-a-clock': takes('The day ends by the clock of whoever gave it.', 'or a day with the offset of its clock', dated('2026-01-09-08:00')),
  'good-due-furthest-clock': takes('No clock is further away.', 'No offset is more than `14:00`', dated('2026-01-09+14:00')),
  'good-due-minute': takes('A task that is due at a minute.', 'It is a minute in UTC', dated('2026-01-09T16:00:00Z')),
  'good-due-long-ago': takes('A date in the past.', 'It may lie in the past.', dated('2020-01-09Z')),
  'good-due-question': takes('A question that is due.', 'only in a task or a question', { 'checkpoint.json': newer, 'items.jsonl': otherKind('question', 'open') }),
  'good-due-moved': good('The date of an item is another one, and nothing else is.', 'A `due` that is another one, that is new or that is gone is a change', [dueFirst, dueMoved]),
  'good-due-other-clock': good('The same day by another clock is another date.', 'A `due` that is another one, that is new or that is gone is a change', [dueFirst, changed(dueMoved, { 'items.jsonl': (text) => text.replace('2026-01-10-08:00', '2026-01-09Z') })]),
  'good-due-gone': good('A date is taken away, and with it what was new in the form.', 'A `due` that is another one, that is new or that is gone is a change', [dueFirst, changed(builtOn(second, dueFirst), counting('1 changed, 0 closed'))]),
  'good-due-done': good('A task is done and keeps its date.', 'It may stand in an item that ended', [dueFirst, changed(dueMoved, { 'items.jsonl': (text) => text.replace('"status":"open"', '"status":"done"').replace('2026-01-10', '2026-01-09'), ...counting('0 changed, 1 closed') })]),
  'good-record': takes('The seal of a record.', 'A `record` stands last in the envelope.', sealed({ rows: 14, seal: SEAL })),
  'good-line-39-digits': goodLine('39 digits are the name of a line.', 'b'.repeat(39), 'It is not 40 to 64 digits'),
  'good-line-65-digits': goodLine('65 digits too.', 'b'.repeat(65), 'It is not 40 to 64 digits'),
  'good-line-100-letters': goodLine('The longest name.', 'x'.repeat(100), 'It has 1 to 100 letters'),
  'good-html-letters': takes('`<`, `>` and `&` stand in a text as they are.', 'A letter is written as it is and never as `\\uXXXX`.', { 'checkpoint.json': envelope((e) => (e.title = HTML)), 'items.jsonl': item((i) => (i.text = HTML)) }),
  'good-line-and-below': { ...good('A line has the name of another one, and a part more.', '`a` and `a/b` are two lines', [first, second], { line: `${LINE}/y` }), before: [push([first])] },
  'good-line-capitals': { ...good('Two names that differ only in a capital are two lines.', 'so are `Main` and `main`', [first, second], { line: `${LINE}/main` }), before: [push([first], { line: `${LINE}/Main` })] },
  'good-line-parts': goodLine('A name in parts, with every sign that it may have.', 'Team/7a_b.c-/d', 'in parts between `/`'),

  // The request.
  'request-null': { what: 'The body is `null`.', rule: 'A body that is no JSON or no object, like `null`, is a `bad-push` too.', body: 'null', answer: bad },
  'request-list': { what: 'The body is a list.', rule: 'A body that is no JSON or no object, like `null`, is a `bad-push` too.', body: '[]', answer: bad },
  'request-no-json': { what: 'The body is no JSON.', rule: 'A body that is no JSON or no object, like `null`, is a `bad-push` too.', body: '{"whose": "shared"', answer: bad },
  'request-other-whose': request('A place that does not exist.', 'Any other word is a `bad-push` in a push', { whose: 'all' }),
  'request-no-to': request('Without the new end.', '| `to` | The new end.', { to: undefined }),
  'request-no-checkpoints': request('Without a list of checkpoints.', '| `checkpoints` | What the server lacks', { checkpoints: undefined }),
  'request-twice': request('The same checkpoint twice in one push.', 'parents before their children, each id once', { checkpoints: [first, second, second] }),
  'request-four-files': request('A fourth file.', '`files` has exactly the three files', { checkpoints: [first, { ...second, files: { ...second.files, 'run.sh': 'ls\n' } }] }),
  'request-two-files': request('A file is missing.', '`files` has exactly the three files', { checkpoints: [first, { ...second, files: { ...second.files, 'state.md': undefined } }] }),
  'request-51': { what: 'One more than a push may have.', rule: 'at most 50 checkpoints', push: push(plain(51)), answer: { status: 413, code: 'too-many' } },
  'request-too-large': { ...request('One byte more than a push may have.', 'at most 4 MB (4,194,304 bytes) for the body of the request', {}, { status: 413, code: 'too-large' }), bytes: 4_194_305 },
  'request-get-other-whose': { what: 'The list of a place that does not exist.', rule: 'and a `404` everywhere else', get: '?whose=all', answer: { status: 404 } },
  'request-get-no-such-id': { what: 'The files of a checkpoint that is not there.', rule: '`404` when it is not in this place', get: `/${'0'.repeat(40)}/files?whose=shared`, answer: { status: 404 } },

  'request-unknown-field': request('A field that no push has.', UNKNOWN, { more: 1 }),
  'request-capital-field': request('`WHOSE` in place of `whose`.', UNKNOWN, { whose: undefined, WHOSE: 'shared' }),
  'request-capital-field-beside': request('`WHOSE` beside `whose`.', UNKNOWN, { WHOSE: 'shared' }),
  'request-whose-null': request('`null` is no place.', 'Left out it means `own`, and `null` is a `bad-push`.', { whose: null }),
  'request-without-from': request('Without the end that the sender saw.', 'It is never left out.', { from: undefined }),
  // The ids are those of U+FFFD, as a language works them out that puts it there without a word.
  'request-half-pair': request('Half of a surrogate pair in the state.', 'A text with one is a `bad-push`.', { to: half.id, checkpoints: [first, half] }),
  'request-deep': { what: '100,000 brackets, one in the other.', rule: 'A body that is no JSON or no object, like `null`, is a `bad-push` too.', body: '[', bytes: 100_000, fill: '[', answer: bad },

  // The name of a line.
  'line-head': badLine('HEAD is no line.', 'HEAD', 'It is not `HEAD`.'),
  'line-two-dots': badLine('Two dots stand between two names.', 'a..b', 'It has no `..`'),
  'line-lock': badLine('The end is one that git keeps for itself.', 'a.lock/b', 'no part ends in `.` or `.lock`'),
  'line-dot-end': badLine('A dot at the end.', 'a.', 'no part ends in `.` or `.lock`'),
  'line-empty-part': badLine('Nothing between two `/`.', 'a//b', 'in parts between `/`'),
  'line-strange-letter': badLine('A letter that no name has.', 'té', 'Each part is a letter or digit out of `A-Z a-z 0-9`'),
  'line-begins-with-dash': badLine('It looks like an option.', '-a', 'Each part is a letter or digit out of `A-Z a-z 0-9`'),
  'line-line-feed-last': badLine('A line feed behind the name.', `${LINE}\n`, 'Each part is a letter or digit out of `A-Z a-z 0-9`'),
  'line-101-letters': badLine('One letter too many.', 'y'.repeat(101), 'It has 1 to 100 letters'),
  'line-40-digits': badLine('It reads like an id.', 'c'.repeat(40), 'It is not 40 to 64 digits'),
  'line-64-digits': badLine('It reads like a longer id.', 'c'.repeat(64), 'It is not 40 to 64 digits'),

  // The ids.
  'ids-other-commit': { ...request('The id is not that of the commit.', '5. **The id is the hash of the text.**', { to: 'a'.repeat(40), checkpoints: [first, { ...second, id: 'a'.repeat(40) }] }, { status: 422, code: 'not-whole' }), fetch: 'refuses' },
  'ids-other-file': (() => {
    const sent = changed(second, { 'state.md': words('This text was here.') });
    return { ...request('A file is not the one that the commit names.', 'It has to be the one behind `tree` in `commit`.', { to: sent.id, checkpoints: [first, { ...sent, files: { ...sent.files, 'state.md': 'This one is here now.\n' } }] }, { status: 422, code: 'not-whole' }), fetch: 'refuses' };
  })(),

  // The files.
  'form-state-601-words': refuses('A word too many.', 'The state has at most [600 words]', { 'state.md': words(Array(601).fill('tea').join(' ')) }),
  'form-state-1202-chinese-letters': refuses('Two Chinese letters are one word.', 'so there two letters count as one word', { 'state.md': words('茶'.repeat(1202)) }),
  'form-state-bell': refuses('A control character in the state.', 'It may have line feeds and tabs, and no other control characters.', { 'state.md': words('One.\u0007 Two.') }),
  'form-state-carriage-return': refuses('Line ends of Windows.', 'It may have line feeds and tabs, and no other control characters.', { 'state.md': words('One.\r\nTwo.') }),
  'form-state-blank-first': refuses('A blank before the state.', EDGES, { 'state.md': words(' One.') }),
  'form-state-feff-first': refuses('U+FEFF before the state. Not every language calls it white space.', 'U+202F, U+205F, U+3000 and U+FEFF', { 'state.md': words('\ufeffOne.') }),
  'form-state-two-line-feeds': refuses('Two line feeds behind the state.', EDGES, { 'state.md': words('One.\n') }),
  'form-state-no-line-feed': refuses('None behind it.', EDGES, { 'state.md': () => 'One.' }),
  'form-state-turned': refuses('A letter that turns the direction of the text.', 'characters that turn the direction', { 'state.md': words('One \u202eTwo.') }),
  'form-text-line-feed': refuses('A line feed in the text of an item.', INNER, { 'items.jsonl': item((i) => (i.text = 'One.\nTwo.')) }),
  'form-text-blank-last': refuses('A blank behind the text of an item.', INNER, { 'items.jsonl': item((i) => (i.text = 'One. ')) }),
  'form-text-line-feed-last': refuses('A line feed behind the text of an item.', INNER, { 'items.jsonl': item((i) => (i.text = 'Do 1.\n')) }),
  'form-text-501-letters': refuses('A text that is too long.', FORM, { 'items.jsonl': item((i) => (i.text = 'x'.repeat(501))) }),
  'form-unknown-field': refuses('A field that no item has.', 'An unknown field is an error', { 'items.jsonl': item((i) => (i.more = 1)) }),
  'form-unknown-status': refuses('A status that is none.', FORM, { 'items.jsonl': item((i) => (i.status = 'later')) }),
  'form-id-of-other-kind': refuses('The id of a task, and the kind is a goal.', 'The `id` of an item begins with its `kind`.', { 'items.jsonl': item((i) => (i.kind = 'goal')) }),
  'form-items-not-in-order': refuses('The items are not in order.', 'in the order of the bytes of their ids, each id once', { 'items.jsonl': (text) => `${text.trimEnd().split('\n').toReversed().join('\n')}\n` }),
  'form-item-twice': refuses('An item is there twice.', 'in the order of the bytes of their ids, each id once', { 'items.jsonl': (text) => `${text}${text.split('\n').at(-2)}\n` }),
  'form-changed-by-the-same': refuses('The same name in `who` and `changed_by`.', '`changed_by` is not the same as `who`', { 'items.jsonl': item((i) => (i.changed_by = i.who)) }),
  'form-supersedes-itself': refuses('An item takes the place of itself.', 'An item does not name itself in `supersedes`.', { 'items.jsonl': item((i) => (i.supersedes = [i.id])) }),
  'form-february-30': refuses('A day that does not exist.', 'so there is no February 30', { 'checkpoint.json': envelope((e) => (e.recorded = '2026-02-30T09:00:00Z')) }),
  'form-end-before-beginning': refuses('It ended before it began.', '`happened.from` is not after `happened.to`', { 'checkpoint.json': envelope((e) => (e.happened.from = '2026-01-06T09:00:00Z')) }),
  'form-branch-40-digits': refuses('The branch in the envelope reads like an id.', 'The `branch` in the envelope keeps the rules', { 'checkpoint.json': envelope((e) => (e.branch = 'c'.repeat(40))) }),
  'form-title-101-letters': refuses('A title that is too long.', FORM, { 'checkpoint.json': envelope((e) => (e.title = 'x'.repeat(101))) }),
  'form-json-in-one-line': refuses('The envelope is right, and not written in the one form.', 'each one is written [in the one form]', { 'checkpoint.json': (text) => `${JSON.stringify(JSON.parse(text))}\n` }),
  'form-letter-as-number': refuses('A letter is written as a number.', 'A letter is written as it is and never as `\\uXXXX`.', { 'items.jsonl': (text) => text.replace('"Do 1."', '"\\u0044o 1."') }),
  'form-key-twice': refuses('A key is there twice.', 'No key is there twice.', { 'items.jsonl': (text) => text.replace('{"id"', '{"reason":null,"id"') }),
  'form-no-json': refuses('A line is no JSON.', 'One JSON object per line', { 'items.jsonl': (text) => `${text}{\n` }),
  'form-due-in-the-old-form': refuses('An item has a date, and the envelope says 0.1.', 'The other pairing is a `bad-push`, either way.', { 'items.jsonl': item((i) => behind(i, 'valid_to', 'due', '2026-01-09Z')) }),
  'form-record-in-the-old-form': refuses('A seal, and the envelope says 0.1.', 'The other pairing is a `bad-push`, either way.', sealed({ rows: 14, seal: SEAL }, 'checkpoint/0.1')),
  'form-new-for-nothing': refuses('The envelope says 0.2, and nothing is new.', 'The other pairing is a `bad-push`, either way.', { 'checkpoint.json': newer }),
  'form-due-null': refuses('No date is written as `null`.', 'It is never `null`.', dated(null)),
  'form-due-other-clock': refuses('A date by another clock than UTC.', 'It is a minute in UTC', dated('2026-01-09T17:00:00+01:00')),
  'form-due-seconds': refuses('A date with seconds.', 'It is a minute in UTC with `:00Z` at its end', dated('2026-01-09T16:00:30Z')),
  'form-due-february-30': refuses('A date that does not exist.', 'The day exists, like every time', dated('2026-02-30Z')),
  'form-due-last-key': refuses('The date stands at the end of the item.', 'A `due` stands right behind `valid_to`', { 'checkpoint.json': newer, 'items.jsonl': item((i) => (i.due = '2026-01-09Z')) }),
  'form-due-of-a-fact': refuses('A fact has no date.', 'only in a task or a question', { 'checkpoint.json': newer, 'items.jsonl': otherKind('fact', 'holds') }),
  'form-due-day-alone': refuses('A day that does not say by which clock it ends.', 'or a day with the offset of its clock', dated('2026-01-09')),
  'form-due-plus-zero': refuses('The clock of UTC in other letters.', 'no `+00:00` and no `-00:00`', dated('2026-01-09+00:00')),
  'form-due-minus-zero': refuses('And in others.', 'no `+00:00` and no `-00:00`', dated('2026-01-09-00:00')),
  'form-due-too-far': refuses('A clock that nobody has.', 'No offset is more than `14:00`', dated('2026-01-09+14:01')),
  'form-record-null': refuses('No seal is written as `null`.', 'It is never `null` either.', sealed(null)),
  'form-record-without-rows': refuses('A seal that does not say of how many rows.', 'It has `rows`, a count, and `seal`', sealed({ seal: SEAL })),
  'form-record-short-seal': refuses('A seal that is too short.', '64 digits out of `0-9 a-f`', sealed({ rows: 14, seal: SEAL.slice(2) })),

  // The commit.
  'commit-format': refuses('The message says 0.2 too.', 'Its line `Format:` is always `checkpoint/0.1`', { ...dated('2026-01-09Z'), commit: (text) => text.replace('Format: checkpoint/0.1', 'Format: checkpoint/0.2') }),
  'commit-encoding': refuses('A line in the head that is not one of ours.', 'there is no `encoding` and no signature', { commit: (text) => text.replace('\n\n', '\nencoding latin1\n\n') }),
  'commit-author': refuses('A `<` in the name of the author.', 'without `<` and `>`', { commit: (text) => text.replace('author builder', 'author build<er') }),
  'commit-date': refuses('A date with a `0` in front.', '`<seconds>` has at most 11 digits, no sign and no `0` in front.', { commit: (text) => text.replace(/^(author .*>) \d+/m, '$1 05') }),
  'commit-counts': refuses('The message counts something else than the tree.', 'also in its counts', { commit: (text) => text.replace('1 new', '2 new') }),
  'commit-counts-due': refusesAll('The date of an item is another one, and the message does not count it.', 'A `due` that is another one, that is new or that is gone is a change', [dueFirst, changed(dueMoved, counting('0 changed, 0 closed'))]),
  'commit-title': refuses('The message has another title.', 'It says the same as the tree', { commit: (text) => text.replace('\n\nLong 1', '\n\nLong 2') }),
  'commit-parents-in-other-order': { what: 'The envelope names the parents in another order.', rule: 'The parents in the envelope are those of the commit, in the same order', push: push([first, second, side, joined([second, side], [side, second])]), answer: bad, fetch: 'refuses' },

  // The step from the parent.
  'step-open-item-gone': refuses('An open item is gone, and nobody closed it.', 'No item that was open or held there is gone without having been closed.', { 'items.jsonl': (text) => `${text.split('\n')[1]}\n` }),

  // Keys.
  'key-known': refuses('A key that says itself what it is.', KEY, { 'state.md': words(`It runs with ${token} now.`) }, 'secret'),
  'key-password': refuses('A password behind a colon.', KEY, { 'items.jsonl': item((i) => (i.text = `The password: ${word}`)) }, 'secret'),
  'key-in-title': refuses('One in the title.', 'In the envelope: `branch`, `title`', { 'checkpoint.json': envelope((e) => (e.title = `The password: ${word}`)) }, 'secret'),
  'key-in-two-lines': refuses('The word stands in one line and the key in the next.', 'each line, each paragraph', { 'state.md': words(`The password for the shop is\n${word}`) }, 'secret'),
  'key-in-two-texts': refuses('The word stands in one text of the item and the key in the next.', 'together with a blank between them', { 'items.jsonl': item((i) => Object.assign(i, { text: 'The new password', quote: word })) }, 'secret'),
  'key-hidden-letter': refuses('A letter that nobody sees stands inside.', 'then without the letters that nobody sees', { 'state.md': words(`It runs with ${token.replace('B3', 'B\u200b3')} now.`) }, 'secret'),
  'key-wide-letters': refuses('It is written with wide letters.', "Unicode's form NFKC", { 'state.md': words(`The password： ${word.replace('x', 'ｘ')}`) }, 'secret'),
  'key-random': refuses('Letters that look random, near a word for a key.', 'that looks random is a key', { 'state.md': words(`The credentials for the shop are here, on the page of the shop: ${RANDOM}`) }, 'secret'),
  'key-long-random': refuses('The same letters, and no pattern says so.', 'that looks random is a key', { 'state.md': words(`The key of the shop lies beside ${RANDOM} for now.`) }, 'secret'),
  'key-behind-a-letter': refuses('A known key right behind a letter that is not ASCII.', '`\\b` know only ASCII', { 'state.md': words(`It runs with 茶${token} now.`) }, 'secret'),
  'key-in-own': { ...request('In the own place a server does not look for keys. `fetch` does.', 'Only in the shared place.', { whose: 'own', to: inOwn.id, checkpoints: [first, inOwn] }, { status: 200, already: false, end: inOwn.id }), fetch: 'refuses' },

  // The order in which a server looks.
  'line-same-again': { ...request('The same push again, with an old `from`.', 'The same push twice is stored once.', {}, { status: 200, already: true, end: second.id }), before: [push([first, second])], fetch: 'takes' },
  'line-old-again': { ...request('An old push again, after the line went on.', 'After an `already` that can be further than `to`.', { to: first.id, checkpoints: [first] }, { status: 200, already: true, end: second.id }), before: [push([first, second])], fetch: 'takes' },
  'line-moved': { ...request('Somebody else moved the line.', 'Is `from` the end of the line as it is now', { from: first.id, to: side.id, checkpoints: [side] }, { status: 409, code: 'line-moved', end: second.id }), before: [push([first]), push([second], { from: first.id })] },
  'line-not-there': request('The sender saw a line that is not there.', 'or `null` when there is no such line', { from: first.id }, { status: 409, code: 'line-moved', end: null }),
  'line-not-after-end': { ...request('The new end is not built on the old one.', 'Is it built on `from`?', { from: second.id, to: side.id, checkpoints: [side] }, { status: 409, code: 'not-after-end', end: second.id }), before: [push([first, second])] },
  'line-parent-missing': (() => {
    const nowhere = changed(second, { 'state.md': words('This one is never sent.') });
    const child = builtOn(third, nowhere);
    return { ...request('A parent is not there.', 'Is every parent of every checkpoint here, or before it in the list?', { to: child.id, checkpoints: [child] }, { status: 422, code: 'parent-missing' }), fetch: 'refuses' };
  })(),
  'line-child-first': (() => {
    const parent = changed(first, { 'state.md': words('A parent that comes too late.') });
    const child = builtOn(second, parent);
    return request('A child stands before its parent.', 'parents before their children', { to: child.id, checkpoints: [child, parent] }, { status: 422, code: 'parent-missing' });
  })(),
  'line-end-not-there': request('The new end is nowhere.', 'Is `to` one of the `checkpoints`, or here?', { to: 'd'.repeat(40) }),
  'line-side-without-merge': (() => {
    const lost = changed(second, { 'state.md': words('No line would lead here.') });
    return request('One of the checkpoints does not lead to the new end.', 'no line would lead to the others, and nobody would find them', { checkpoints: [first, second, lost] });
  })(),
  // A right push that is refused for good.
  'good-merge-counts': good('A merge whose counts are others against its second parent.', FIRST, [first, second, poorer, merge]),
  'good-taken-back': takes('An item was wrong from the beginning.', TAKEN, takenBack('1 new, 0 changed, 0 closed, 1 taken back')),
  'good-closed-in-another-way': good('What was done is dropped now. It was closed before, so it is a change.', CLOSED, [first, closed, closedAgain('1 new, 1 changed, 0 closed, 0 taken back')]),
  'good-happened-milliseconds': takes('It took half a second. As text the end comes before the beginning.', 'with or without three digits of milliseconds', happened('2026-01-05T09:01:00Z', '2026-01-05T09:01:00.500Z')),
  'good-state-line-separator': takes('U+2028 in the state.', 'U+2028 and U+2029 are refused too, and the state may have them', state('One.\u2028Two.')),
  'good-state-thai-marks': takes('1200 Thai letters, each with a mark: 600 words.', MARKS, state('\u0e01\u0e34'.repeat(1200))),
  'good-state-letters-between': takes('Chinese letters end the words beside them: 400 words and 400 letters.', 'Such letters end what stands beside them', state(Array(200).fill('a茶b茶').join(' '))),
  'good-text-hidden-letter': takes('U+200F in a title and in a text. Nobody sees it, and some languages need it.', 'Other letters that nobody sees are taken', { ...itsEnvelope((e) => (e.title = 'One \u200fTwo')), ...itsItem((i) => (i.text = 'One \u200fTwo.')) }),
  'good-author-blanks': takes('Blanks around the name of the author.', 'Blanks around it are not looked at', { commit: (text) => text.replace('author builder ', 'author  builder  ') }),
  'good-date-11-digits': takes('The longest date of a commit.', '`<seconds>` has at most 11 digits', date('99999999999')),
  'good-key-word-far-behind': takes('The word for a key ends one letter too far behind.', 'a word that is cut there does not count', near(21)),
  'good-key-word-far-before': takes('The word for a key begins one letter too far before.', 'a word that is cut there does not count', far(61)),
  'good-key-two-paragraphs-on': takes('The word stands in one paragraph, and the rest two paragraphs further on.', NEXT, state(`The password for the shop is\n\nnow\n\n${word}`)),
  'good-key-title-and-line': takes('The word stands in the title and the rest in a line. These are not looked at together.', LINES, itsEnvelope((e) => Object.assign(e, { title: 'The password for the shop is', lines: [word] }))),
  'good-key-text-and-source': takes('The word stands in the text and the rest in a source of it.', '`id`, `text`, `quote`, `reason` and `who` together', itsItem((i) => Object.assign(i, { text: 'The new password', source: [word] }))),

  // What `fetch` refuses for everybody.
  'line-second-parent-missing': { ...refusesAll('A merge, and its second parent is not there.', 'Is every parent of every checkpoint here, or before it in the list?', [first, second, joined([second, nowhere])]), answer: { status: 422, code: 'parent-missing' } },
  'key-in-two-paragraphs': refuses('The word stands in one paragraph and the key in the next.', NEXT, state(`The password for the shop is\n\n${word}`), 'secret'),
  'key-in-two-sentences': refuses('The word stands in one of the `lines` and the key in the next.', LINES, itsEnvelope((e) => (e.lines = ['The password for the shop is', word])), 'secret'),
  'key-in-source': refuses('One in a source of an item.', 'every text in it alone', itsItem((i) => (i.source = [`password: ${word}`])), 'secret'),
  'key-in-envelope-source': refuses('One in the source of the envelope.', 'and each text in `source`', itsEnvelope((e) => (e.source = { kind: 'chat', session: null, from: `password: ${word}`, to: null })), 'secret'),
  'key-word-behind': refuses('The word for a key ends just near enough.', '`long.after` letters behind it', near(20), 'secret'),
  'key-word-before': refuses('The word for a key begins just near enough.', '`long.before` letters before it', far(60), 'secret'),
  'commit-counts-last-parent': refusesAll('A merge that counts against its second parent.', FIRST, [first, second, poorer, changed(merge, items('2 new, 0 changed, 0 closed, 0 taken back'))]),
  'commit-counts-taken-back': refuses('What was taken back is counted as closed.', TAKEN, takenBack('1 new, 0 changed, 1 closed, 0 taken back')),
  'commit-counts-closed-again': refusesAll('What was closed before is counted as closed again.', CLOSED, [first, closed, closedAgain('1 new, 0 changed, 1 closed, 0 taken back')]),
  'commit-branch': refuses('The message names another branch than the envelope.', 'It says the same as the tree', { commit: (text) => text.replace(/^Branch: .*/m, 'Branch: other') }),
  'commit-author-without-name': refuses('The author has no name.', '`<name>` is one line of at least one letter', { commit: (text) => text.replace('author builder ', 'author  ') }),
  'commit-date-12-digits': refuses('A date with a digit too many.', '`<seconds>` has at most 11 digits', date('100000000000')),
  'commit-parent-twice': refusesAll('The same parent twice.', 'and none is there twice', [first, second, joined([second, second])]),
  'form-happened-milliseconds': refuses('It ended half a second before it began. As text it did not.', '`happened.from` is not after `happened.to`', happened('2026-01-05T09:01:00.500Z', '2026-01-05T09:01:00Z')),
  'form-title-turned': refuses('A letter in the title that turns the direction of the text.', 'characters that turn the direction', itsEnvelope((e) => (e.title = 'One \u202eTwo'))),
  'form-text-line-separator': refuses('U+2028 in the text of an item.', 'In a text of one line U+2028 and U+2029 are refused too', itsItem((i) => (i.text = 'One.\u2028Two.'))),
  'form-text-next-line': refuses('U+0085 in the text of an item. Not every language calls it a control character.', INNER, itsItem((i) => (i.text = 'One.\u0085Two.'))),
  'form-state-600-words-and-a-letter': refuses('600 words and one Chinese letter: the half of it is rounded up.', 'the half of them is rounded up', state(`${'tea '.repeat(600)}茶`)),
  'form-state-1201-thai-letters': refuses('1201 Thai letters with a mark each are 601 words.', MARKS, state('\u0e01\u0e34'.repeat(1201))),
  'form-state-letters-between': refuses('The same with one word more.', 'Such letters end what stands beside them', state(`${Array(200).fill('a茶b茶').join(' ')} tea`)),
  'form-dropped-without-reason': refuses('A task was dropped, and nobody says why.', REASON, ended('dropped', null)),
  'form-task-holds': refuses('A task has the status of a fact.', FORM, itsItem((i) => (i.status = 'holds'))),
  'form-fact-open': refuses('A fact has the status of a task.', FORM, fact('open')),
  'form-supersedes-twice': refuses('The same id twice in `supersedes`.', 'none twice, as in the next two lists', itsItem((i) => (i.supersedes = ['task:old-1', 'task:old-1']))),
  'form-quote-1001-letters': refuses('A quote that is too long.', FORM, longest(1001, 200, 5, 150)),
  'form-session-201-letters': refuses('The name of a session that is too long.', FORM, longest(1000, 201, 5, 150)),
  'form-sentence-151-letters': refuses('One of the `lines` is too long.', FORM, longest(1000, 200, 5, 151)),
  'form-six-sentences': refuses('One more than `lines` may have.', FORM, longest(1000, 200, 6, 150)),
  'form-number-too-large': refuses('The next number behind the largest one.', NUMBER, use(2 ** 53)),
  'form-number-true': refuses('`true` is no number. In Python it is.', NUMBER, use(true)),
  'form-record-unknown-key': refuses('A key in the seal that no seal has.', 'An unknown field is an error', itsEnvelope((e) => Object.assign(e, { format: 'checkpoint/0.2', record: { rows: 14, seal: SEAL, salt: 'x' } }))),
  'form-since-february-30': refuses('An item holds since a day that does not exist.', 'so there is no February 30', since('2026-02-30')),

  // The right neighbours of these.
  'good-dropped': takes('A task was dropped, with a reason.', REASON, ended('dropped', 'Nobody needs it.')),
  'good-fact': takes('A fact that holds.', '| `holds` | decision, fact, rule, lesson |', fact('holds')),
  'good-supersedes-two': takes('An item takes the place of two.', 'Ids of items that this one takes the place of', itsItem((i) => (i.supersedes = ['task:old-1', 'task:old-2']))),
  'good-longest-texts': takes('The longest quote, session and `lines`.', FORM, longest(1000, 200, 5, 150)),
  'good-largest-number': takes('The largest number.', NUMBER, use(2 ** 53 - 1)),
  'good-since-february-29': takes('An item holds since a day of a leap year.', 'The day and the time have to exist.', since('2024-02-29')),

  // Looks odd, and harms nobody.
  'request-unknown-field-inside': request('A field that no entry of `checkpoints` has.', 'and so is one in an entry of `checkpoints`', { checkpoints: [first, { ...second, more: 1 }] }),
};
