// Stands for a model in test/bench.test.ts. It gets a prompt on stdin and answers on stdout.
//   node fake-model.mjs <file that keeps the prompts> [how it grades]
// It knows what stands in the notes as "door = green", and that the sky is blue.
import { appendFileSync, readFileSync } from 'node:fs';

const [, , file, how] = process.argv;
const prompt = readFileSync(0, 'utf8');
appendFileSync(file, `${JSON.stringify(prompt)}\n`);

const after = (name) => new RegExp(`^${name}: (.*)$`, 'm').exec(prompt)?.[1];
const question = after('Question');
const given = after('Given answer');
if (given === undefined) {
  const known = new RegExp(`^${question} = (.*)$`, 'm').exec(prompt)?.[1];
  console.log(known ?? (question === 'sky' ? 'blue' : 'I do not know.'));
} else if (how === 'chatty') {
  console.log('It could be RIGHT, but also WRONG.');
} else if (how !== 'silent') {
  console.log(given === 'I do not know.' ? 'UNKNOWN' : given === after('Right answer') ? 'RIGHT' : 'WRONG');
}
