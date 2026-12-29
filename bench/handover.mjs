// Asks a model questions about a text, lets a second call grade the answers, and prints only counts.
//   node bench/handover.mjs <text> <questions.json> -- <program that asks a model> [its arguments]
// bench/README.md says how good questions are made and how to read the numbers.
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';

const AT_ONCE = 4;
const LONGEST = 5 * 60 * 1000;
const results = { RIGHT: 'right', UNKNOWN: 'does not know', WRONG: 'wrong' };

const asking = (text, question) => `You take over a piece of work from somebody else. ${text === null ? 'They left no notes.' : `These are all their notes:

<notes>
${text}
</notes>`}

Answer the question in one to three sentences. Do not guess. When you cannot know it, answer "I do not know."

Question: ${question}
`;

// The grader does not learn whether there were notes, or whose. Otherwise it could favour one side.
const grading = ({ question, answer }, given) => `Compare a given answer with the right one. Reply with one word and nothing else:
RIGHT, when the given answer says the same as the right one. Other words and further details do not matter.
UNKNOWN, when it says that it does not know.
WRONG, when it says something else or leaves out a part that was asked for.

Question: ${question}
Right answer: ${answer}
Given answer: ${given}
`;

/** Starts the program without a shell. The prompt goes to its stdin, its stdout is the answer. */
function ask([program, ...args], prompt) {
  return new Promise((resolve, reject) => {
    const child = spawn(program, args, { stdio: ['pipe', 'pipe', 'inherit'], timeout: LONGEST });
    let out = '';
    child.stdout.setEncoding('utf8').on('data', (chunk) => (out += chunk));
    child.on('error', () => reject(new Error('The program that asks the model could not be started.')));
    child.on('close', (code) => (code === 0 && out.trim() ? resolve(out.trim()) : reject(new Error('The program that asks the model gave no answer. Nothing was counted.'))));
    child.stdin.on('error', () => {});
    child.stdin.end(prompt);
  });
}

async function grade(command, item, given) {
  for (let tries = 0; tries < 2; tries++) {
    const words = new Set((await ask(command, grading(item, given))).match(/\b(RIGHT|UNKNOWN|WRONG)\b/g));
    if (words.size === 1) return [...words][0];
  }
  throw new Error('The grader did not answer with one of its three words. Nothing was counted.');
}

function readQuestions(file) {
  const list = JSON.parse(readFileSync(file, 'utf8'));
  const isWord = (value) => typeof value === 'string' && value.trim() !== '';
  if (!Array.isArray(list) || list.length === 0 || !list.every((item) => [item?.kind, item?.question, item?.answer].every(isWord))) {
    throw new Error('The file of questions must be a list of {"kind", "question", "answer"}.');
  }
  return list;
}

function writeCounts(name, kinds, graded) {
  const row = (kind, list) => `  ${kind.padEnd(16)}${Object.entries(results).map(([word, title]) => `${title} ${list.filter((entry) => entry.word === word).length}`).join(', ')}`;
  return [name, ...kinds.map((kind) => row(kind, graded.filter((entry) => entry.kind === kind))), row('all', graded)].join('\n');
}

async function main(args) {
  const end = args.indexOf('--');
  const command = args.slice(end + 1);
  if (end !== 2 || command.length === 0) throw new Error('Use: node bench/handover.mjs <text> <questions.json> -- <program that asks a model> [its arguments]');
  const text = readFileSync(args[0], 'utf8');
  const questions = readQuestions(args[1]);
  // Always both: a question that is answered without the text measures nothing.
  const sides = { 'With the text': text, 'No text at all': null };
  const waiting = Object.entries(sides).flatMap(([side, notes]) => questions.map((item) => ({ side, notes, item })));
  const graded = [];
  const work = async () => {
    for (let next = waiting.shift(); next; next = waiting.shift()) {
      const given = await ask(command, asking(next.notes, next.item.question));
      graded.push({ side: next.side, kind: next.item.kind, word: await grade(command, next.item, given) });
    }
  };
  await Promise.all(Array.from({ length: AT_ONCE }, work));
  const kinds = [...new Set(questions.map((item) => item.kind))];
  console.log(Object.keys(sides).map((side) => writeCounts(side, kinds, graded.filter((entry) => entry.side === side))).join('\n\n'));
}

main(process.argv.slice(2)).catch((error) => {
  console.error(error.message);
  process.exit(1);
});
