import type { Bitrate } from '../bitrate.ts';
import type { BlameEntry } from '../blame.ts';
import type { Item, Kind, LeftOut } from '../form/types.ts';
import type { Counts } from '../form/types.ts';
import { isLate, type Entry } from '../history.ts';
import { isClosed, LASTING } from '../items/compare.ts';
import { writeAge } from '../brief.ts';
import type { Due } from '../due.ts';
import type { Conflict } from '../items/merge.ts';
import type { Found } from '../find.ts';
import type { Saved } from '../save.ts';
import type { Seen } from '../seen.ts';
import type { Difference, Shown } from '../show.ts';
import type { Verified } from '../verify.ts';
import { clock, longSpan, offsetHere, shownDue, UTC, type Offset } from '../times.ts';

export const short = (id: string): string => id.slice(0, 10);

export function writeShortCounts(c: Counts): string {
  const parts = [`${c.new} new`, `${c.changed} changed`, `${c.closed} closed`, `${c.taken_back} taken back`];
  return parts.filter((part) => !part.startsWith('0 ')).join(', ') || 'no change';
}

export function writeEntry(e: Entry): string {
  const late = isLate(e) ? `  (written down ${clock(e.recorded, e.offset)})` : '';
  return `${short(e.id)}  ${clock(e.happened.to, e.offset)}  ${e.branch}  ${e.title}  (${writeShortCounts(e.counts)})${late}`;
}

export function writeLeftOut({ keys, rules }: LeftOut): string {
  if (keys + rules === 0) return '';
  const what = keys + rules === 1 ? '1 piece' : `${keys + rules} pieces`;
  return `The filter left out ${what}: ${keys} looked like a key, ${rules} by rules.json.\n`;
}

export const MOSTLY = 'The rules in rules.json took out more than is left. If you did not write them, whoever made this store did: look at that file.\n';
export const writeRules = (rules: number): string => `rules.json has ${many(rules, 'rule')}, and \`save\` leaves out what ${rules === 1 ? 'it matches' : 'they match'}. If you did not write ${rules === 1 ? 'it' : 'them'}, whoever made this store did: look at that file.\n`;

export function writeStillTakenBack(ids: string[]): string {
  if (ids.length === 0) return '';
  const [were, them] = ids.length === 1 ? ['1 item was taken back earlier and stays so', 'it'] : [`${ids.length} items were taken back earlier and stay so`, 'them'];
  return `${were}: ${ids.join(', ')}. Give ${them} other words to bring ${them} back.\n`;
}

export function writeStillSuperseded(items: Saved['still_superseded']): string {
  if (items.length === 0) return '';
  const [were, them] = items.length === 1 ? ['1 item was replaced earlier and stays so', 'it'] : [`${items.length} items were replaced earlier and stay so`, 'them'];
  const status = new Set(items.map(({ id }) => (LASTING.has(id.slice(0, id.indexOf(':')) as Kind) ? '"holds"' : '"open"')));
  return `${were}: ${items.map(({ id, by }) => (by ? `${id} by ${by}` : id)).join(', ')}. To bring ${them} back, save ${them} with --changes and "status": ${[...status].join(' or ')}.\n`;
}

/** A package in a big project may want a memory of its own, so this refuses nothing. */
export const writeStoreAbove = (above: string | null): string => (above === null ? '' : `A folder above has a store too: ${above}. In this folder and below it the commands now use the new one.\n`);

/** A hint and no refusal: an agent may quote a log too. */
export function writeQuotedAsInferred(ids: string[]): string {
  if (ids.length === 0) return '';
  const [are, them] = ids.length === 1 ? ['1 item has a quote and no "sure", so it is saved as concluded by the agent', 'it'] : [`${ids.length} items have a quote and no "sure", so they are saved as concluded by the agent`, 'them'];
  return `${are}: ${ids.join(', ')}. When a person said it, save ${them} again with --changes and "sure": "said".\n`;
}

export function writeRecord({ rows, left_out: { keys, rules } }: NonNullable<Saved['record']>): string {
  const left = keys + rules === 0 ? '' : ` The filter left out ${keys + rules}: ${keys} looked like a key, ${rules} by rules.json.`;
  return `Kept ${rows} ${rows === 1 ? 'row' : 'rows'} of the record on this computer.${left}\n`;
}

/** The items first, the best one on top. Then the rows, as they followed each other. */
export function writeFound({ items, rows, left_out }: Found): string {
  const lines = [
    ...items.map(({ checkpoint, time, offset, item }) => {
      const quote = item.quote === null ? '' : ` ${item.who}: "${item.quote}"`;
      return `${clock(time, offset)}  ${item.kind}  ${short(checkpoint)}  ${item.id} [${item.status}] ${item.text}${item.reason ? ` Why: ${item.reason}` : ''}${quote}\n`;
    }),
    ...(items.length > 0 && rows.length > 0 ? ['\n'] : []),
    ...rows.map(({ checkpoint, n, time, offset, kind, text }) => `${clock(time, offset)}  ${kind}  ${short(checkpoint)}  ${n}  ${text}\n`),
  ];
  return `${lines.join('') || 'Nothing was found.\n'}${writeLeftOut(left_out)}`;
}

const writeChanged = (item: Item): string => (item.changed_by === null ? '' : ` (words last changed by ${item.changed_by})`);

function writeItem(item: Item, offset: Offset): string {
  const lines = [`${item.id}  [${item.status}]  ${item.text}`];
  lines.push(`    ${item.who}${writeChanged(item)}, ${item.sure}, since ${clock(item.valid_from, offset)}${item.valid_to ? ` until ${clock(item.valid_to, offset)}` : ''}`);
  if (item.due !== undefined) lines.push(`    due ${shownDue(item.due, offset)}`);
  if (item.quote !== null) lines.push(`    "${item.quote}"`);
  if (item.reason !== null) lines.push(`    why: ${item.reason}`);
  if (item.supersedes.length > 0) lines.push(`    takes the place of ${item.supersedes.join(', ')}`);
  if (item.contradicts.length > 0) lines.push(`    contradicts ${item.contradicts.join(', ')}`);
  if (item.source.length > 0) lines.push(`    see ${item.source.join(', ')}`);
  return lines.join('\n');
}

export function writeCheckpoint({ id, envelope: e, state, items, offset, record_rows: rows }: Shown): string {
  const head = [
    e.title,
    ...e.lines.map((line) => `  ${line}`),
    `checkpoint ${id} on ${e.branch}`,
    ...(e.parents.length > 0 ? [`parents    ${e.parents.map(short).join(', ')}`] : []),
    `agent      ${e.agent.name}${e.agent.model ? ` (${e.agent.model})` : ''}`,
    `happened   ${longSpan(e.happened, offset)}`,
    `recorded   ${clock(e.recorded, offset)}`,
    ...(rows === null && e.record ? [`record     ${many(e.record.rows, 'row')}, not on this computer`] : []),
    ...(rows === null ? [] : [`record     ${rows} ${rows === 1 ? 'row' : 'rows'}, only on this computer`]),
  ];
  return `${head.join('\n')}\n\n${state || '(no state)\n'}\n${items.map((item) => writeItem(item, offset)).join('\n')}${items.length > 0 ? '\n' : ''}`;
}

export function writeDiff(d: Difference): string {
  const lines = [
    ...d.new.map((item) => `new         ${item.id}  ${item.text}`),
    ...d.changed.flatMap(({ id, fields, old, now }) => [
      `changed     ${id}`,
      ...fields.flatMap((field) => [`    - ${field}: ${writeField(old, field, d.offset)}`, `    + ${field}: ${writeField(now, field, d.offset)}`]),
    ]),
    ...d.closed.map((item) => `closed      ${item.id}  [${item.status}]  ${item.text}${item.reason ? ` (${item.reason})` : ''}`),
    ...d.taken_back.map((item) => `taken back  ${item.id}  ${item.text} (${item.reason})`),
    ...d.by_source.flatMap(({ old, now, source }) => [`same source ${old.id} and ${now.id}  (${source.join(', ')})`, `    - text: ${old.text}`, `    + text: ${now.text}`]),
    ...d.gone.map((item) => `gone        ${item.id}  ${isClosed(item) ? `[${item.status}]  ${item.text}${item.reason ? ` (${item.reason})` : ''}` : item.text}`),
    ...(d.state ? ['state.md was written anew'] : []),
  ];
  return lines.length > 0 ? `${lines.join('\n')}\n` : 'No difference.\n';
}

function writeField(item: Item, field: keyof Item, offset: Offset): string {
  const value = item[field];
  if (Array.isArray(value)) return value.join(', ') || 'none';
  // To the second, so that two times of one minute do not look the same. Milliseconds are only in `--json`.
  if (field === 'due' && item.due !== undefined) return shownDue(item.due, offset, true);
  return typeof value === 'string' && (field === 'valid_from' || field === 'valid_to') ? clock(value, offset, true) : (value ?? 'none');
}

export function writeBlame(entries: BlameEntry[]): string {
  return entries.map(({ id, did, agent, recorded, offset, branch, title, item }) => {
    const quote = item.quote === null ? '' : `: "${item.quote}"`;
    return `${short(id)}  ${clock(recorded, offset)}  ${branch}  ${did} by ${agent}  (${title})\n    ${item.text}${item.due ? ` Due ${shownDue(item.due, offset)}.` : ''}${item.reason ? ` Why: ${item.reason}` : ''}\n    ${item.who}${writeChanged(item)}, ${item.sure}${quote}\n`;
  }).join('');
}

/** What is late first, because that is the order of the dates. By the clock of this computer: "in 3 hours" is said to whoever sits here. */
export function writeDue({ items, now }: Due): string {
  if (items.length === 0) return 'Nothing is due.\n';
  const rows = items.map(({ item, ends, late }) => {
    const away = writeAge(Math.abs(Date.parse(ends) - Date.parse(now)));
    return [late ? `late by ${away}` : `in ${away}`, shownDue(item.due!, offsetHere(ends)), `${item.id}  ${item.text} (${item.who})`] as const;
  });
  const [first, second] = [0, 1].map((column) => Math.max(...rows.map((row) => row[column]!.length))) as [number, number];
  return rows.map(([when, date, what]) => `${when.padEnd(first)}  ${date.padEnd(second)}  ${what}\n`).join('');
}

export const many = (count: number, one: string): string => `${count.toLocaleString('en-US')} ${one}${count === 1 ? '' : 's'}`;

/** Only what is a fault has a line of its own. The others are counted. */
export function writeRecordStates(records: Verified['records']): string {
  const count = (state: string): number => records.filter(({ record }) => record === state).length;
  const [whole, away, without] = [count('whole'), count('not on this computer'), count('without a seal')];
  const are = (number: number): string => `${many(number, 'record')} ${number === 1 ? 'is' : 'are'}`;
  const lines = records.filter(({ record }) => record === 'changed' || record === 'cannot be told').map(({ checkpoint, record }) => `${short(checkpoint)}  record ${record}\n`);
  return `${lines.join('')}${whole === 0 ? '' : `${are(whole)} whole.\n`}${away === 0 ? '' : `${are(away)} not on this computer.\n`}${without === 0 ? '' : `${many(without, 'checkpoint')} without a seal.\n`}`;
}

export const writeBroken = (records: number): string => `${many(records, 'record')} could not be read. \`checkpoint verify\` says which.\n`;

export function writeSeen({ branch, checkpoint, unread }: Seen): string {
  const rest = unread === 0 ? 'Nothing is unread.' : `${many(unread, 'checkpoint')} ${unread === 1 ? 'is' : 'are'} still unread.`;
  return `You have read ${branch} up to ${short(checkpoint)}. ${rest}\n`;
}

/** The last line says whether the agent can go on. */
export function writeBitrate(b: Bitrate): string {
  const toRead = ({ words, minutes }: { words: number; minutes: number }): string =>
    `${many(words, 'word')}, ${words / b.speed < 0.5 ? 'less than half a minute' : many(minutes, 'minute')} to read`;
  const one = b.checkpoints === 1;
  const lines: string[] = [];
  if (b.counted_as_read !== undefined) {
    const there = b.counted_as_read === 0 ? '' : ` ${many(b.counted_as_read, 'checkpoint')} that you had not read ${b.counted_as_read === 1 ? 'counts' : 'count'} as read.`;
    lines.push(`The limit counts from now on.${there}`);
  }
  lines.push(b.checkpoints === 0 ? `${b.branch}: nothing is unread.` : `${b.branch}: ${many(b.checkpoints, 'checkpoint')} ${one ? 'is' : 'are'} unread, ${toRead(b)}.`);
  if (b.record) lines.push(`The record behind ${one ? 'it' : 'them'} has ${many(b.record.rows, 'row')} and ${toRead(b.record)}.`);
  if (b.ahead === null) lines.push('There is no limit, so the agent never has to wait. `checkpoint bitrate --ahead 15` sets one.');
  else if (!b.wait) lines.push(`The agent may be ${many(b.ahead, 'minute')} ahead of you. It can go on.`);
  else {
    lines.push(
      `The agent has to wait: ${many(b.minutes, 'minute')} ${b.minutes === 1 ? 'is' : 'are'} unread, and ${b.ahead} ${b.ahead === 1 ? 'is' : 'are'} allowed. ` +
        '`checkpoint unread` shows them, `checkpoint seen` says that you have read them.',
    );
  }
  return `${lines.join('\n')}\n`;
}

export function writeConflicts(conflicts: Conflict[]): string {
  const side = (item: Item | null): string => (item === null ? '(not there)' : `[${item.status}] ${item.text}${item.due ? ` Due ${shownDue(item.due, UTC, true)}.` : ''}${item.reason ? ` (${item.reason})` : ''}`);
  const count = conflicts.length === 1 ? '1 item was' : `${conflicts.length} items were`;
  return (
    `Nothing was written. ${count} changed on both sides:\n\n` +
    conflicts.map(({ id, ours, theirs }) => `${id}\n    ours:   ${side(ours)}\n    theirs: ${side(theirs)}\n`).join('') +
    '\nSettle them with --take ours, --take theirs or --both, or a single one with --take ours:<id>, as often as needed.\n'
  );
}
