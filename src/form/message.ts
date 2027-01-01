import { checkFormat } from './check.ts';
import { CheckpointError } from '../errors.ts';
import { FORMAT, type Counts, type Envelope, type Span } from './types.ts';

/** What the commit message repeats of a checkpoint, so that a graph need not open the trees. */
export interface Summary {
  title: string;
  branch: string;
  happened: Span;
  recorded: string;
  counts: Counts;
}

export const writeCounts = (c: Counts): string => `${c.new} new, ${c.changed} changed, ${c.closed} closed, ${c.taken_back} taken back`;

/** `Format` names the form of the message itself. It is still the first one, so an older program can list a newer checkpoint. */
export function writeMessage(envelope: Envelope, counts: Counts): string {
  return [
    envelope.title,
    '',
    `Format: ${FORMAT}`,
    `Branch: ${envelope.branch}`,
    `Happened: ${envelope.happened.from}/${envelope.happened.to}`,
    `Recorded: ${envelope.recorded}`,
    `Items: ${writeCounts(counts)}`,
    '',
  ].join('\n');
}

/** git and people leave white space at the end of a message. It says nothing, so whoever reads or compares one passes over it. */
export const cutEnd = (message: string): string => message.trimEnd();

const shape =
  /^(.+)\n\nFormat: (\S+)\nBranch: (\S+)\nHappened: ([^\s/]+)\/(\S+)\nRecorded: (\S+)\nItems: (\d+) new, (\d+) changed, (\d+) closed, (\d+) taken back$/u;

export function readMessage(given: string): Summary {
  const message = cutEnd(given);
  // Titles are printed on terminals, and a commit can be put into a store by hand.
  if (/[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u2028-\u202e\u2066-\u2069]/u.test(message)) {
    throw new CheckpointError('FORM', 'The store holds a commit with control characters in its message; `checkpoint verify` names it.');
  }
  // Only the line behind the title and the blank one: the title itself can begin with this word.
  const format = /^[^\n]*\n\nFormat: (\S+)(?:\n|$)/.exec(message)?.[1];
  if (format === undefined) throw new CheckpointError('FORM', 'The store holds a commit that is not a checkpoint; `checkpoint verify` names it.');
  checkFormat(format);
  const m = shape.exec(message);
  if (!m) throw new CheckpointError('FORM', 'The store holds a commit whose message does not keep the form; `checkpoint verify` names it.');
  return {
    title: m[1]!,
    branch: m[3]!,
    happened: { from: m[4]!, to: m[5]! },
    recorded: m[6]!,
    counts: { new: Number(m[7]), changed: Number(m[8]), closed: Number(m[9]), taken_back: Number(m[10]) },
  };
}
