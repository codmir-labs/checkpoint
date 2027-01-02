import { createHash } from 'node:crypto';
import { CheckpointError } from './errors.ts';
import { makeFilter } from './filter/filter.ts';
import { together } from './filter/rules.ts';
import { envelopeFault, formatFault, itemFault, itemsFault, stateFault } from './form/check.ts';
import { cutEnd, readMessage, writeMessage } from './form/message.ts';
import { readEnvelope, readItems } from './form/read.ts';
import type { Content, Item, LeftOut } from './form/types.ts';
import { writeEnvelope, writeItem, writeState } from './form/write.ts';
import { compareItems, countChanges, isClosed } from './items/compare.ts';
import { remember } from './walk.ts';

/** The files of a checkpoint, in the order in which git keeps them. */
export const FILES = ['checkpoint.json', 'items.jsonl', 'state.md'] as const;

export interface Commit {
  id: string;
  parents: string[];
  tree: string;
  message: string;
}
/** A text of a file with the id that git gives it. */
export interface Text {
  id: string;
  text: string;
}
/** The same three in the order of `FILES`. */
export type Texts = [envelope: Text, items: Text, state: Text];
/** `whole`: its texts and its ids do not belong together. `form`: it does not keep the form. `filter`: something in it should not be there. */
export interface Problem {
  kind: 'whole' | 'form' | 'filter';
  problem: string;
}
/**
 * Gives what is wrong with one checkpoint. `before` is the `items.jsonl` of its first parent, or null when it has none.
 * Without it nobody knows what the parent held, and the counts and what is gone are not looked at.
 */
export type Checker = (commit: Commit, texts: Texts, before: string | null | undefined) => Problem[];

interface Look {
  item: Item;
  fault: string | null;
  hits: number;
  oneForm: boolean;
}

/** What `verify` looks at in each checkpoint, and what one has to pass before it leaves the computer or comes in. */
export function makeChecker(rules: RegExp[]): Checker {
  const count = (draft: object): number => sum(filterOnce(rules, draft));
  // Most lines stay the same through many checkpoints, so each different one is looked at once.
  const lines = remember((text) => lookAtLine(text, count), 50_000);
  const items = (text: string): Item[] => readItems(text, (line) => lines(line).item);
  const inState = remember((text) => count({ state: text }));
  /** The items of the checkpoint before. Somebody can have put anything in their place by hand, and then there is nothing to compare with. */
  const itemsBefore = (text: string): Item[] => {
    try {
      const found = items(text);
      if (text.split('\n').slice(0, -1).every((line) => lines(line).fault === null)) return found;
    } catch (error) {
      if (!(error instanceof CheckpointError) || isOfRules(error)) throw error;
    }
    throw new CheckpointError('FORM', 'The items of the checkpoint before it do not keep the form, so nobody can tell what this one changed.');
  };

  const look: Checker = (commit, texts, before) => {
    const [envelope, list, state] = texts;
    const problems: Problem[] = [];
    if (treeId(texts.map(({ id }) => id)) !== commit.tree) problems.push({ kind: 'whole', problem: 'The tree holds more than the three files, or a file with other rights.' });
    try {
      const content: Content = { envelope: readEnvelope(envelope.text), state: state.text, items: items(list.text) };
      const looks = list.text.split('\n').slice(0, -1).map((line) => lines(line));
      const wrong = envelopeFault(content.envelope) ?? stateFault(content.state) ?? itemsFault(content.items, () => looks.find((look) => look.fault)?.fault ?? null) ?? formatFault(content);
      if (wrong) throw new CheckpointError('FORM', wrong);
      const parentItems = before === undefined ? undefined : commit.parents[0] && before !== null ? itemsBefore(before) : [];
      const fault = against(content, commit, parentItems, envelope.text) ?? (looks.every((look) => look.oneForm) ? null : 'items.jsonl is not written in the one form.');
      if (fault) problems.push({ kind: 'form', problem: fault });
      const found = count({ envelope: content.envelope }) + inState(state.text) + looks.reduce((all, look) => all + look.hits, 0);
      if (found > 0) problems.push({ kind: 'filter', problem: `The filter finds ${found} ${found === 1 ? 'piece' : 'pieces'} in it that should not be there.` });
    } catch (error) {
      if (!(error instanceof CheckpointError) || isOfRules(error)) throw error;
      problems.push({ kind: 'form', problem: error.message });
    }
    return problems;
  };
  return (commit, texts, before) => together(rules, texts.reduce((all, { text }) => all + text.length, 0), () => look(commit, texts, before));
}

function lookAtLine(line: string, count: (draft: object) => number): Look {
  const item = readItems(`${line}\n`)[0]!;
  const fault = itemFault(item, 'An item');
  return { item, fault, hits: count({ items: [item] }), oneForm: fault === null && writeItem(item) === line };
}

function against(content: Content, commit: Commit, parentItems: Item[] | undefined, written: string): string | null {
  const { envelope, state, items } = content;
  if (envelope.parents.join() !== commit.parents.join()) return 'The envelope names other parents than the commit.';
  if (writeEnvelope(envelope) !== written) return 'checkpoint.json is not written in the one form.';
  if (writeState(state) !== state) return 'state.md is not written in the one form.';
  const comparison = compareItems(parentItems ?? [], items);
  const counts = parentItems ? countChanges(comparison) : readMessage(commit.message).counts;
  if (Object.values(counts).some((many) => !Number.isSafeInteger(many)) || cutEnd(writeMessage(envelope, counts)) !== cutEnd(commit.message)) return 'The commit message does not say the same as the tree.';
  const lost = comparison.gone.filter((item) => !isClosed(item)).length;
  return lost > 0 ? `${lost} ${lost === 1 ? 'item' : 'items'} of the parent disappeared without being closed.` : null;
}

/** The bytes of a tree with exactly these three files, whose ids are in the order of `FILES`. */
export const treeBytes = (ids: string[]): Buffer => Buffer.concat(FILES.flatMap((name, index) => [Buffer.from(`100644 ${name}\0`), Buffer.from(ids[index]!, 'hex')]));

/** The id that git gives to an object. */
export function objectId(type: 'blob' | 'tree' | 'commit', body: Buffer, kind: 'sha1' | 'sha256' = 'sha1'): string {
  return createHash(kind).update(`${type} ${body.length}\0`).update(body).digest('hex');
}

const treeId = (ids: string[]): string => objectId('tree', treeBytes(ids), ids[0]!.length === 64 ? 'sha256' : 'sha1');

function filterOnce(rules: RegExp[], draft: object): LeftOut {
  const filter = makeFilter(rules);
  try {
    filter.draft(draft);
  } catch (error) {
    if (isOfRules(error)) throw error;
    filter.leftOut.rules += 1; // the name of the branch
  }
  return filter.leftOut;
}

/** Rules that take too long are no fault of a checkpoint. */
export const isOfRules = (error: unknown): boolean => error instanceof CheckpointError && error.code === 'RULES';

const sum = ({ keys, rules }: LeftOut): number => keys + rules;
