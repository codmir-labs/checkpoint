import { CheckpointError } from '../errors.ts';
import { denseLetters, isDense, withoutDense } from './letters.ts';
import { fault } from './schema.ts';
import { FORMAT, NEWEST_FORMAT, type Content, type Draft, type Envelope, type Item } from './types.ts';

export const STATE_WORDS = 600;

// What makes a word of the rest of a piece: a digit or a letter of a script with spaces. Fixed ranges, for the reason in letters.ts.
const WORDLIKE = /[0-9A-Za-z\u00c0-\u1fff\uac00-\ud7a3\uff10-\uff19\uff21-\uff3a\uff41-\uff5a]/u;

/** A word stands between white space. Where a script has no spaces, two letters count as one word, rounded up. */
export function countWords(text: string): number {
  const pieces = text.match(/\S+/gu) ?? [];
  if (!isDense(text)) return pieces.length;
  let words = 0;
  let letters = 0;
  for (const piece of pieces) {
    const found = denseLetters(piece).length;
    letters += found;
    words += found === 0 ? 1 : withoutDense(piece).split(/\s+/u).filter((rest) => WORDLIKE.test(rest)).length;
  }
  return words + Math.ceil(letters / 2);
}

/** Refuses a form that is newer than this program. It looks at nothing else, because all else may have changed. */
export function checkFormat(format: unknown): void {
  if (format === FORMAT || format === NEWEST_FORMAT) return;
  const parts = typeof format === 'string' ? /^checkpoint\/(\d{1,4})\.(\d{1,4})$/.exec(format) : null;
  if (!parts) throw new CheckpointError('FORM', `The format is not "${FORMAT}", so this is not a checkpoint that can be read.`);
  const newer = Number(parts[1]) > 0 || Number(parts[2]) > 2;
  if (newer) {
    throw new CheckpointError('NEWER_FORMAT', `This checkpoint has the form ${parts[0]}, and this program reads up to ${NEWEST_FORMAT}: a newer Checkpoint is needed.`);
  }
  throw new CheckpointError('FORM', `This checkpoint has the form ${parts[0]}, which was never released.`);
}

/** A checkpoint without anything new keeps the old form, to the byte, so that every older program and server takes it. */
export const formatOf = ({ record }: Pick<Envelope, 'record'>, items: Item[]): string =>
  record !== undefined || items.some(({ due }) => due !== undefined) ? NEWEST_FORMAT : FORMAT;

/** One content has one form, so the higher number stands only where it is needed. */
export function formatFault({ envelope, items }: Pick<Content, 'envelope' | 'items'>): string | null {
  const right = formatOf(envelope, items);
  if (envelope.format === right) return null;
  return right === FORMAT ? `The envelope names the form ${envelope.format}, and nothing in this checkpoint needs it.` : `The envelope names the form ${envelope.format}, which knows no "due" and no "record".`;
}

export function isRealTime(time: string): boolean {
  const day = new Date(`${time.slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(day.getTime()) || day.toISOString().slice(0, 10) !== time.slice(0, 10)) return false;
  return !Number.isNaN(Date.parse(time));
}

export function envelopeFault(envelope: unknown): string | null {
  const found = fault('envelope', envelope, 'envelope');
  if (found) return found;
  const { happened, recorded, branch } = envelope as Envelope;
  if (!isRealTime(happened.from) || !isRealTime(happened.to) || !isRealTime(recorded)) return 'envelope has a time that does not exist.';
  if (Date.parse(happened.from) > Date.parse(happened.to)) return 'envelope.happened ends before it begins.';
  return branchFault(branch);
}

export function branchFault(name: unknown): string | null {
  const found = fault('branch', name, 'The name of the branch');
  if (found) return found;
  const text = name as string;
  if (text === 'HEAD' || text.includes('..') || /\.(\/|$)|\.lock(\/|$)/.test(text) || /^[0-9a-f]{40,64}$/.test(text)) {
    return 'The name of the branch cannot be used in git.';
  }
  return null;
}

export function itemFault(item: unknown, where: string): string | null {
  const found = fault('item', item, where);
  if (found) return found;
  const { id, kind, who, changed_by, valid_from, valid_to, due, supersedes } = item as Item;
  if (!id.startsWith(`${kind}:`)) return `${where}.id must begin with the kind of the item.`;
  if (!isRealTime(valid_from) || (valid_to !== null && !isRealTime(valid_to)) || (due !== undefined && !isRealTime(due.slice(0, 10)))) return `${where} has a time that does not exist.`;
  if (changed_by === who) return `${where}.changed_by names the same as "who".`;
  if (supersedes.includes(id)) return `${where} supersedes itself.`;
  return null;
}

export function itemsFault(items: Item[], look: typeof itemFault = itemFault): string | null {
  let before = '';
  for (const [index, item] of items.entries()) {
    const found = look(item, `items[${index}]`);
    if (found) return found;
    if (item.id === before) return `items[${index}] has the same id as the one before.`;
    if (item.id < before) return `items[${index}] is not in the order of the ids.`;
    before = item.id;
  }
  return null;
}

export function stateFault(state: string): string | null {
  if (!state.isWellFormed() || /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/u.test(state)) {
    return 'The state holds control characters.';
  }
  const words = countWords(state);
  return words > STATE_WORDS ? `The state has ${words} words, ${STATE_WORDS} are allowed.` : null;
}

export function checkContent(content: Content, look: typeof envelopeFault = envelopeFault): void {
  const found = look(content.envelope) ?? stateFault(content.state) ?? itemsFault(content.items) ?? formatFault(content);
  if (found) throw new CheckpointError('FORM', found);
}

export function checkDraft(draft: unknown): asserts draft is Draft {
  const format = (draft as { envelope?: { format?: unknown } } | null)?.envelope?.format;
  if (format !== undefined) checkFormat(format);
  const found = fault('draft', draft, 'draft');
  if (found) throw new CheckpointError('FORM', found);
  const ids = (draft as Draft).items.map((item) => item.id);
  if (new Set(ids).size < ids.length) throw new CheckpointError('FORM', 'draft.items has the same id twice.');
}
