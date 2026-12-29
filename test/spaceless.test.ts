import assert from 'node:assert/strict';
import { test } from 'node:test';
import { wordReader } from '../src/find/words.ts';
import { countWords } from '../src/form/check.ts';
import { brief, find, save, verify, type DraftItem, type Row } from '../src/index.ts';
import { at, draft, newStore, refusal } from './help.ts';

const fact = (name: string, text: string): DraftItem => ({ id: `fact:${name}`, text, who: 'Ingrid' });
const found = async (items: DraftItem[], question: string): Promise<string[]> => {
  const store = await newStore();
  await save(store, draft('First', items));
  return (await find(store, question)).items.map(({ item }) => item.id.slice('fact:'.length));
};

test('a text without spaces is cut into letters and pairs, and what stands between them stays whole', () => {
  const read = wordReader();
  assert.deepEqual(read('配送料'), ['配', '送', '配送', '料', '送料']);
  assert.deepEqual(read('茶'), ['茶']);
  assert.deepEqual(read('注文B-12は3.90円、teas.jsonに').toSorted(), ['b-12', '3.90', 'tea', 'json', '注', '文', '注文', 'は', '円', 'に'].toSorted());
  // Vowels and tones belong to their letter: water, in Thai, whose last vowel has two parts.
  assert.deepEqual(read('\u0e19\u0e49\u0e33'), ['\u0e19\u0e49\u0e4d', '\u0e32', '\u0e19\u0e49\u0e4d\u0e32']);
  // Korean has spaces.
  assert.deepEqual(read('배송료는 무료'), ['배송료는', '무료']);
});

test('a word in Chinese, Japanese, Thai, Lao, Khmer or Burmese is found inside a text', async () => {
  const texts: [string, string][] = [
    ['日本語の配送料は三百九十円です。', '配送料'],
    ['四十元以上的订单免运费。', '运费'],
    ['ค่าจัดส่งคือสี่สิบบาท', 'จัดส่ง'],
    ['ຄ່າຂົນສົ່ງແມ່ນສີ່ສິບ', 'ຂົນສົ່ງ'],
    ['ថ្លៃដឹកជញ្ជូនគឺសែសិប', 'ដឹកជញ្ជូន'],
    ['ပို့ဆောင်ခသည်လေးဆယ်ဖြစ်သည်', 'ပို့ဆောင်ခ'],
  ];
  const items = texts.map(([text], index) => fact(String(index), text));
  for (const [index, [, question]] of texts.entries()) assert.equal((await found(items, question))[0], String(index), question);
});

test('one letter is a question, and the whole word stands above one of its letters', async () => {
  const long = `配送料は${'店のお客様は紅茶と緑茶を好みます。'.repeat(25)}`;
  // Among many short texts a long one is held back so much that the points of its words alone are fewer.
  const short = Array.from({ length: 30 }, (_, n) => fact(`other-${n}`, '店は朝に開く。'));
  const items = [fact('one-letter', '送、送、送'), fact('whole', long), ...short];
  assert.deepEqual(await found(items, '配送料'), ['whole', 'one-letter']);
  assert.deepEqual(await found(items, '茶'), ['whole']);
  const store = await newStore();
  const rows = [...Array.from({ length: 20 }, () => '送'), '配送料は四百円です。'].map((text, n): Row => ({ n, time: at(n), kind: 'said', text }));
  await save(store, draft('First'), { record: rows });
  assert.ok((await find(store, '配送料', { limit: 1 })).rows.some(({ n }) => n === 20));
});

test('two letters of a script without spaces count as one word, also between other words', () => {
  const counts: [string, number][] = [['', 0], ['茶', 1], ['配送', 1], ['配送料', 2], ['配送料は3.90円です。', 5], ['Tシャツを3枚', 5], ['茶 と tea', 2], ['น้ำ', 1], ['배송료는 무료', 2], ['one - two', 3], ['One two。', 2]];
  for (const [text, words] of counts) assert.equal(countWords(text), words, text);
});

test('a state without spaces has a limit, and the brief keeps its own', async () => {
  const store = await newStore();
  const text = '配送料は三百九十円です。注文は四十から無料になります。';
  const { code, message } = await refusal(save(store, draft('First', [], {}, text.repeat(3000))));
  assert.deepEqual([code, /^The state has \d+ words, 600 are allowed\.$/.test(message)], ['FORM', true]);
  await save(store, draft('First', Array.from({ length: 200 }, (_, n) => fact(`j${n}`, text.repeat(18))), {}, text.repeat(40)));
  const made = await brief(store, { words: 3000 });
  const items = made.text.split('\nLeft out because')[0]!;
  assert.ok(countWords(made.text) <= 3000 && items.length < 7500, String(items.length));
  assert.ok(made.omitted.items > 150);
  assert.equal((await verify(store)).ok, true);
});
