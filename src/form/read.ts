import { CheckpointError } from '../errors.ts';
import { parseJson } from '../json.ts';
import { checkContent, checkFormat, envelopeFault, itemFault } from './check.ts';
import { storedFault } from './schema.ts';
import type { Checkpoint, Envelope, Item } from './types.ts';

function parse(text: string, what: string): unknown {
  try {
    return parseJson(text);
  } catch {
    // The message of JSON.parse quotes the text, so it is not passed on.
    throw new CheckpointError('FORM', `${what} is not valid JSON.`);
  }
}

export function readEnvelope(text: string): Envelope {
  const envelope = parse(text, 'checkpoint.json') as Envelope | null;
  checkFormat(envelope?.format);
  return envelope as Envelope;
}

export function readItems(text: string, readLine: (line: string) => Item | null = () => null): Item[] {
  const lines = text.split('\n');
  if (lines.pop() !== '') throw new CheckpointError('FORM', 'items.jsonl does not end with a line feed.');
  return lines.map((line, index) => readLine(line) ?? (parse(line, `Line ${index + 1} of items.jsonl`) as Item));
}

/** One line of the items of a history, where it is only compared. The rest of its form counts when it is shown. */
export function itemOf(line: string): Item {
  const item = readItems(`${line}\n`)[0]!;
  if (typeof item?.id !== 'string') throw new CheckpointError('FORM', 'The history holds an item that does not keep the form; `checkpoint verify` names it.');
  return item;
}

/** An item of the history that will be shown. Somebody can have written it by hand, with letters that a terminal obeys. */
export function shownItem(from: Item | string): Item {
  const item = typeof from === 'string' ? parseOrNull(from) : from;
  if (itemFault(item, 'The item')) throw new CheckpointError('FORM', 'The history holds an item that does not keep the form; `checkpoint verify` names it.');
  return item as Item;
}

function parseOrNull(line: string): unknown {
  try {
    return parseJson(line);
  } catch {
    return null;
  }
}

export function readCheckpoint(id: string, files: { envelope: string; state: string; items: string }): Checkpoint {
  const content = { envelope: readEnvelope(files.envelope), state: files.state, items: readItems(files.items) };
  checkContent(content, (envelope) => storedFault(envelopeFault, envelope));
  return { id, ...content };
}
