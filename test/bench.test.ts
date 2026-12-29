import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { folder, run, type Ran } from './help.ts';

const root = fileURLToPath(new URL('../..', import.meta.url));
const NOTES = 'door = green\nroof = blue\n';
const questions = [
  { kind: 'colour', question: 'door', answer: 'green' },
  { kind: 'colour', question: 'roof', answer: 'red' },
  { kind: 'other', question: 'sky', answer: 'blue' },
  { kind: 'other', question: 'price', answer: '3.90' },
];

async function measure(list: unknown, how: string[] = []): Promise<Ran & { prompts: string[] }> {
  const dir = folder();
  const [text, file, kept] = ['notes.txt', 'questions.json', 'prompts.jsonl'].map((name) => join(dir, name)) as [string, string, string];
  writeFileSync(text, NOTES);
  writeFileSync(file, JSON.stringify(list));
  const ran = await run(process.execPath, [join(root, 'bench/handover.mjs'), text, file, '--', process.execPath, join(root, 'test/fake-model.mjs'), kept, ...how]);
  const prompts = existsSync(kept) ? readFileSync(kept, 'utf8').trim().split('\n').map((line) => JSON.parse(line) as string) : [];
  return { ...ran, prompts };
}

test('it counts by kind, with the text and always without it, and prints nothing else', async () => {
  const { code, out, err } = await measure(questions);
  assert.deepEqual([code, err], [0, '']);
  assert.equal(out, `With the text
  colour          right 1, does not know 0, wrong 1
  other           right 1, does not know 1, wrong 0
  all             right 2, does not know 1, wrong 1

No text at all
  colour          right 0, does not know 2, wrong 0
  other           right 1, does not know 1, wrong 0
  all             right 1, does not know 3, wrong 0
`);
});

test('the grader is not told where an answer came from, and who answers does not see the right one', async () => {
  const { prompts } = await measure(questions);
  const grading = prompts.filter((prompt) => prompt.includes('Given answer:'));
  const asking = prompts.filter((prompt) => !prompt.includes('Given answer:'));
  assert.deepEqual([asking.length, grading.length], [8, 8]);
  for (const prompt of grading) assert.doesNotMatch(prompt, /notes|text|checkpoint|door = /i);
  assert.equal(asking.filter((prompt) => prompt.includes(NOTES)).length, 4);
  for (const prompt of asking) assert.doesNotMatch(prompt, /Right answer|3\.90/);
  // The same answer to the same question gives the grader the same prompt, with the text and without it.
  assert.equal(new Set(grading.filter((prompt) => prompt.includes('Question: sky'))).size, 1);
});

test('half a measurement is not printed: a silent model, a grader without a verdict, a wrong file, a wrong call', async () => {
  for (const [list, how, said] of [
    [questions, ['silent'], /gave no answer\. Nothing was counted/],
    [questions, ['chatty'], /one of its three words\. Nothing was counted/],
    [[{ question: 'door' }], [], /must be a list of/],
    [[], [], /must be a list of/],
  ] as [unknown, string[], RegExp][]) {
    const { code, out, err } = await measure(list, how);
    assert.deepEqual([code, out], [1, ''], how.join());
    assert.match(err, said);
  }
  const { code, err } = await run(process.execPath, [join(root, 'bench/handover.mjs'), 'notes.txt', 'questions.json']);
  assert.deepEqual([code, /^Use: /.test(err)], [1, true]);
});
