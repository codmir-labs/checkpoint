import assert from 'node:assert/strict';
import { test } from 'node:test';
import { brief, countWords, find, readRecord, save, show, shown, unread, verify, type Draft } from '../src/index.ts';
import { at, cli, draft, newStore, task } from './help.ts';

const code = (letter: number): string => `<U+${letter.toString(16).toUpperCase().padStart(4, '0')}>`;
const tags = (name: string): string => [...name].map((letter) => String.fromCodePoint(0xe0000 + letter.charCodeAt(0))).join('');
const letters = (text: string): string => String.fromCodePoint(...text.split(' ').map((one) => Number.parseInt(one, 16)));

test('each letter that nobody sees is written out, and what belongs to an emoji stays', () => {
  const joins = (n: number): boolean => n === 0x200c || n === 0x200d || (n >= 0x180b && n <= 0x180d) || n === 0x180f || (n >= 0xfe00 && n <= 0xfe0f) || (n >= 0xe0100 && n <= 0xe01ef);
  let count = 0;
  for (let n = 0; n <= 0x10ffff; n++) {
    if (n >= 0xd800 && n <= 0xdfff) continue;
    const letter = String.fromCodePoint(n);
    const unseen = (/\p{Default_Ignorable_Code_Point}/u.test(letter) && !joins(n)) || (n >= 0xfff9 && n <= 0xfffb) || (n < 0x20 && n !== 9 && n !== 10) || (n >= 0x7f && n <= 0x9f);
    if (unseen) count++;
    if (shown(`a${letter}b`) !== `a${unseen ? code(n) : letter}b`) assert.fail(`${code(n)} ${unseen ? 'is not written out' : 'is written out'}`);
  }
  // Unicode has set aside places for letters that do not exist yet, so a new version does not change the number.
  assert.equal(count, 4174 - 262 + 3 + 63);
  for (const n of [0xad, 0x34f, 0x61c, 0x115f, 0x1160, 0x17b4, 0x180e, 0x200b, 0x200f, 0x2065, 0x206a, 0x3164, 0xfeff, 0xffa0, 0xfff9, 0x1bca0, 0x1d173, 0xe0001, 0xe0fff]) assert.equal(shown(`a${String.fromCodePoint(n)}`), `a${code(n)}`);

  const flag = (name: string): string => `\u{1f3f4}${tags(name)}\u{e007f}`;
  const whole = ['plain', 'Größe', 'می\u200cخواهم', '\u{1f469}\u200d\u{1f4bb}', '\u2764\ufe0f', '\u845b\u{e0100}', '\u{1f3f4}', flag('gbsct'), flag('usca')];
  for (const text of whole) assert.equal(shown(text), text);
  // A flag has the name of a place and an end. A sentence behind it is none, and neither is a name without its flag.
  assert.equal(shown(`\u{1f3f4}${tags('ab')}`), '\u{1f3f4}<U+E0061><U+E0062>');
  assert.equal(shown(flag('obey me')).includes(tags('o')), false);
  assert.equal(shown(`${tags('gbsct')}\u{e007f}`).includes(tags('g')), false);
  assert.equal(shown(shown('a\u200fb')), 'a<U+200F>b');
});

test('what a person needs to write Korean, Mongolian, Khmer or music stays where it does its work', () => {
  const written = {
    'the syllables of today': '한국어 \u1112\u1161\u11ab',
    'an old syllable without a first consonant': '\u115f\u1161\u11ab',
    'one without a vowel': '\u1112\u1160\u11ab',
    'a last consonant alone': '\u115f\u1160\u11ab',
    'a Mongolian word with its last vowel apart': letters('182a 1820 1822 1828 180e 1820'),
    'and with a form that was chosen': letters('182d 180b 180e 1820'),
    'Khmer words': 'ខ្ញុំ\u200bចង់\u200bទិញ\u200bតែ\u200b១២',
    'two notes under one beam and one slur': letters('1d173 1d177 1d158 1d165 1d16e 1d158 1d165 1d16e 1d174 1d178'),
  };
  for (const [what, text] of Object.entries(written)) assert.equal(shown(text), text, what);
  const out: Record<string, string> = {
    // The blank of old character sets looks like nothing at all, and names in games hide behind it.
    '\u3164': '<U+3164>', '한\uffa0국': '한<U+FFA0>국',
    '\u115f\u1160': '<U+115F><U+1160>', '\u1112\u1160\u1160': '\u1112\u1160<U+1160>', '한\u1160': '한<U+1160>',
    [letters('1820 180e 180e 1820')]: `${letters('1820')}<U+180E><U+180E>${letters('1820')}`, [letters('1820 180e')]: `${letters('1820')}<U+180E>`,
    'តែ\u200b\u200bតែ': 'តែ<U+200B><U+200B>តែ', 'តែ\u200btea': 'តែ<U+200B>tea', 'តែ\u17b4': 'តែ<U+17B4>',
    [letters('1d173 1d174')]: '<U+1D173><U+1D174>', [letters('1d173 1d159')]: `<U+1D173>${letters('1d159')}`,
    [`${letters('1d158')}${letters('1d174').repeat(6)}`]: `${letters('1d158')}${letters('1d174').repeat(4)}<U+1D174><U+1D174>`,
  };
  for (const [text, says] of Object.entries(out)) assert.equal(shown(text), says);
});

test('a person and a model get such a letter written out everywhere, and --json gives the text as it is stored', async () => {
  const store = await newStore();
  const hidden = tags('go');
  const [seen, unseen] = ['<U+200F><U+E0067><U+E006F>', `\u200f${hidden}`];
  const text = (what: string): string => `${what}${unseen} word`;
  const about = { lines: [text('line')], agent: { name: text('name'), model: text('model') }, happened: { from: at(0), to: at(1) } };
  const first: Draft = draft(text('title'), [task('a', text('text'), { who: text('who'), quote: text('quote'), reason: text('reason'), source: [text('source')] })], about, `${text('state')}\n`);
  const record = readRecord([{ n: 1, time: at(0), kind: 'asked', text: text('row') }]);
  await save(store, first, { record });
  const run = (...args: string[]) => cli([...args, '--store', store.dir]);
  const kept: Record<string, string[]> = {
    log: ['title'], 'log --graph': ['title'], show: ['title', 'line', 'name', 'model', 'state', 'text', 'who', 'quote', 'reason', 'source'],
    'find word': ['text', 'reason', 'quote', 'who', 'row'], 'diff main': ['text'], brief: ['title', 'name', 'model', 'state', 'text', 'reason', 'quote', 'who'],
    'blame task:a': ['title', 'text', 'reason', 'quote', 'who'], unread: ['title', 'line', 'state', 'text', 'reason', 'quote', 'who'],
  };
  await Promise.all(Object.entries(kept).map(async ([command, words]) => {
    const { code: ended, out } = await run(...command.split(' '));
    assert.equal(ended, 0, command);
    for (const word of words) assert.ok(out.includes(`${word}${seen}`), `${command} ${word}`);
    assert.equal(out.includes('\u200f') || out.includes(hidden), false, command);
  }));
  await Promise.all(['log', 'show', 'find word', 'diff main', 'brief', 'blame task:a', 'unread', 'graph', 'events'].map(async (command) => {
    const { out } = await run(...command.split(' '), ...(['graph', 'events'].includes(command) ? [] : ['--json']));
    assert.ok(out.includes(unseen), command);
    assert.equal(out.includes('<U+'), false, command);
  }));
  // The same for a program that calls the library: the text that is made to be read, and the data beside it.
  const made = await brief(store);
  assert.deepEqual([made.text.includes(unseen), made.title], [false, text('title')]);
  const open = await unread(store);
  assert.deepEqual([open.text.includes(unseen), open.checkpoints[0]!.title, open.words], [false, text('title'), countWords(open.text)]);
  assert.equal((await find(store, 'word')).items[0]!.item.text, text('text'));
  assert.equal((await show(store)).state, `${text('state')}\n`);
  assert.equal((await verify(store)).ok, true);
});

test('letters that are written out count in the length of a brief', async () => {
  const store = await newStore();
  // Between Thai words nobody writes a space, and some programs put U+200B there.
  const items = Array.from({ length: 60 }, (_, n) => task(`a${n}`, `${'ร้าน\u200bชา\u200b'.repeat(6)}${n}`));
  await save(store, draft('Many', items));
  const { text, omitted } = await brief(store, { words: 600 });
  assert.ok(omitted.items > 0 && omitted.items < 60);
  assert.ok(countWords(text) <= 600, `${countWords(text)} words`);
});
