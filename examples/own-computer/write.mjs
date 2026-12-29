// Lets a model on this computer write a checkpoint from a record. README.md beside this file says how and what for.
//   node examples/own-computer/write.mjs <record.jsonl> --store <folder> [--address http://127.0.0.1:11434] [--model <name>] [--words 3000]
// Needs `npm run build` first.
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { countWords, log, openStore, readRecord, save, show } from '../../dist/index.js';
import { ask, Hopeless, localAddress, onlyModel } from './ask.mjs';
import { makeChecks } from './check.mjs';
import { checkpointForm, misfit, NOTES_PROMPT, notesForm, PROMPT } from './forms.mjs';
import { toDraft } from './to-draft.mjs';

const USE = 'Use: node examples/own-computer/write.mjs <record.jsonl> --store <folder> [--address http://127.0.0.1:11434] [--model <name>] [--words 3000]';
/** So many rows of a piece stand at the head of the next one, because a matter does not end where a piece ends. */
const SHARED = 6;

const writeRow = ({ n, time, kind, text }) => `${n}  ${time}  ${kind}  ${text}`;

/** Cuts the record into pieces of about so many words. A row is never cut, and each piece has at least one new row. */
function cut(rows, words) {
  const pieces = [];
  let piece = [];
  let length = 0;
  let fresh = 0;
  for (const row of rows) {
    const more = countWords(writeRow(row));
    if (fresh > 0 && length + more > words) {
      pieces.push(piece);
      piece = piece.slice(-SHARED);
      length = piece.reduce((sum, entry) => sum + countWords(writeRow(entry)), 0);
      fresh = 0;
    }
    piece.push(row);
    length += more;
    fresh++;
  }
  return [...pieces, piece];
}

/** Notes of one piece. An empty answer is a fault: a checkpoint with a hole looks like a whole one. */
async function takeNotes(model, piece, name) {
  const numbers = new Set(piece.map(({ n }) => n));
  const messages = [{ role: 'system', content: NOTES_PROMPT }, { role: 'user', content: `THE PIECE\n\n${piece.map(writeRow).join('\n')}` }];
  let why = '';
  for (const temperature of [0, 0.3]) {
    try {
      const answer = await ask(model, { messages, name: 'notes', schema: notesForm, tokens: 10_000, temperature });
      const wrong = misfit(notesForm, answer, 'the answer');
      if (wrong) throw new Error(wrong);
      if (answer.notes.length === notesForm.properties.notes.maxItems) throw new Error('its list of notes is full, so some may be missing. Try a smaller --words');
      const proven = answer.notes.filter((note) => note.rows.some((n) => numbers.has(n)));
      if (proven.length > 0) return proven.map((note) => ({ ...note, rows: note.rows.filter((n) => numbers.has(n)) }));
      why = 'it gave no note that names a row of the piece';
    } catch (error) {
      if (error instanceof Hopeless) throw new Error(`${name}: ${error.message}`);
      why = error.message;
    }
  }
  throw new Error(`${name} has no notes after a second try: ${why}`);
}

async function writeCheckpoint(model, rows, memory, notes) {
  const checks = makeChecks(rows, memory);
  const given = [
    'The record was too long to give it whole. You get notes that were made from all of it, piece by piece, each with the numbers of its rows, and every row of the kind asked as it stands. The pieces overlap a little, so a matter can stand in the notes twice. Copy a quote only from an asked row. Here the state has at most 250 words.',
    `THE MEMORY\n\n${memory ? JSON.stringify(memory) : 'There is none yet. This is the first checkpoint.'}`,
    `THE NOTES\n\n${notes.map((note) => JSON.stringify(note)).join('\n')}`,
    `THE ASKED ROWS\n\n${rows.filter(({ kind }) => kind === 'asked').map(writeRow).join('\n') || 'There are none.'}`,
  ];
  const messages = [{ role: 'system', content: PROMPT }, { role: 'user', content: given.join('\n\n') }];
  const request = async () => {
    try {
      return await ask(model, { messages, name: 'checkpoint', schema: checkpointForm, tokens: 20_000 });
    } catch (error) {
      throw new Error(`The checkpoint: ${error.message}`);
    }
  };
  let answer = await request();
  const faults = checks.faults(answer);
  if (faults.length > 0) {
    console.error(`The checks found ${faults.length} ${faults.length === 1 ? 'fault' : 'faults'}. The model gets them once.`);
    messages.push({ role: 'assistant', content: JSON.stringify(answer) }, { role: 'user', content: `Your answer has these faults:\n${faults.map((fault) => `- ${fault}`).join('\n')}\n\nWrite the whole answer again without them. When the words of a person are private or say nothing that is needed again, leave them out.` });
    answer = await request();
  }
  const settled = checks.settle(answer);
  if (!settled.answer) throw new Error(`The checkpoint cannot be used after a second try: ${settled.why}`);
  if (settled.left.length > 0) console.error(`Left out, because they failed the checks twice: ${settled.left.join(', ')}.`);
  if (settled.uncovered.length > 0) console.error(`No item names these rows with the words of a person: ${settled.uncovered.join(', ')}.`);
  return settled.answer;
}

async function main(args) {
  const { values, positionals } = parseArgs({ args, allowPositionals: true, options: { store: { type: 'string' }, address: { type: 'string', default: 'http://127.0.0.1:11434' }, model: { type: 'string' }, words: { type: 'string', default: '3000' } } });
  if (positionals.length !== 1 || !values.store || !/^[1-9]\d{0,6}$/.test(values.words)) throw new Error(USE);
  // All that can be refused is refused before the model has worked for an hour.
  const address = localAddress(values.address);
  const store = openStore(values.store);
  const rows = readRecord(readFileSync(positionals[0], 'utf8'));
  const last = (await log(store, { limit: 1 })).length > 0 ? await show(store) : null;
  const memory = last && { title: last.envelope.title, state: last.state, items: last.items };
  const model = { address, model: values.model ?? (await onlyModel(address)) };

  const notes = [];
  // The prompt was tried without the agent's thoughts. They stay in the record, where `find` looks through them.
  const read = rows.filter(({ kind }) => kind !== 'thought');
  if (read.length === 0) throw new Error('The record has only thoughts, and this program does not give them to the model.');
  const pieces = cut(read, Number(values.words));
  for (const [index, piece] of pieces.entries()) {
    const name = `Piece ${index + 1} of ${pieces.length} (rows ${piece[0].n} to ${piece.at(-1).n})`;
    const made = await takeNotes(model, piece, name);
    console.error(`${name}: ${made.length} ${made.length === 1 ? 'note' : 'notes'}`);
    notes.push(...made);
  }
  const answer = await writeCheckpoint(model, read, memory, notes);

  const times = rows.map(({ time }) => time).toSorted((a, b) => Date.parse(a) - Date.parse(b));
  const envelope = { agent: { name: 'writer', model: model.model }, happened: { from: times[0], to: times.at(-1) } };
  const saved = await save(store, toDraft(answer, rows, envelope), { changes: true, record: rows });
  console.log(`Saved ${saved.id.slice(0, 10)}: ${saved.title} (${answer.items.length} items, ${saved.record.rows} rows of record)`);
}

try {
  await main(process.argv.slice(2));
} catch (error) {
  // `save` itself says when the checkpoint is there and only something beside it failed.
  const more = error.message.startsWith('Use:') || error.message.includes(' is saved, but ') ? '' : ' Nothing was saved.';
  console.error(`${error.message.replace(/\.$/, '')}.${more}`);
  process.exitCode = 1;
}
