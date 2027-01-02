#!/usr/bin/env node
import { existsSync, readFileSync, unlinkSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { parseArgs } from 'node:util';
import * as print from './cli/print.ts';
import * as told from './cli/server.ts';
import { USAGE } from './cli/usage.ts';
import { countRules, hasRules, NO_RULES } from './filter/rules.ts';
import { shown } from './form/shown.ts';
import { foreignPiece, isOfAnother, isOnPurpose, isTimeToSay, OPEN_ON_PURPOSE, whoseIs, writeForeign, writeOpen } from './git/rights.ts';
import { shownName } from './git/store.ts';
import * as checkpoint from './index.ts';
import { CheckpointError, type Store } from './index.ts';
import { spanOf } from './record/rows.ts';

class UsageError extends Error {}

const options = {
  store: { type: 'string' },
  json: { type: 'boolean' },
  help: { type: 'boolean', short: 'h' },
  version: { type: 'boolean' },
  changes: { type: 'boolean' },
  'delete-draft': { type: 'boolean' },
  branch: { type: 'string' },
  graph: { type: 'boolean' },
  limit: { type: 'string' },
  words: { type: 'string' },
  for: { type: 'string' },
  into: { type: 'string' },
  take: { type: 'string', multiple: true },
  both: { type: 'boolean' },
  title: { type: 'string' },
  state: { type: 'string' },
  agent: { type: 'string' },
  reason: { type: 'string' },
  since: { type: 'string' },
  follow: { type: 'boolean' },
  rebuild: { type: 'boolean' },
  from: { type: 'string' },
  'no-reports': { type: 'boolean' },
  record: { type: 'string' },
  'no-seal': { type: 'boolean' },
  written: { type: 'string' },
  items: { type: 'boolean' },
  rows: { type: 'boolean' },
  back: { type: 'boolean' },
  ahead: { type: 'string' },
  speed: { type: 'string' },
  within: { type: 'string' },
  'key-file': { type: 'string' },
  shared: { type: 'boolean' },
  'dry-run': { type: 'boolean' },
} as const;
type Values = ReturnType<typeof parseArgs<{ options: typeof options; allowPositionals: true }>>['values'];

interface Command {
  /** How many words may stand behind the command. */
  words: [least: number, most: number];
  flags: (keyof Values)[];
  /** Gives the exit code, or nothing for 0. */
  run(words: string[], flags: Values): Promise<number | void>;
}

/** For people, and for a model that reads along. */
const out = (text: string): void => void process.stdout.write(shown(text));
const note = (text: string): void => void process.stderr.write(shown(text));
/** For programs: every text as it is stored. JSON writes out the signs below U+0020 by itself, and a terminal obeys these too. */
const data = (text: string): void => void process.stdout.write(text.replace(/[\u007f-\u009f]/g, (sign) => `\\u${sign.charCodeAt(0).toString(16).padStart(4, '0')}`));
const json = (value: unknown): void => data(`${JSON.stringify(value, null, 2)}\n`);

function store(flags: Values): Store {
  const dir = flags.store ?? (process.env['CHECKPOINT_STORE'] || checkpoint.findStore(process.cwd()));
  if (dir === null) throw new CheckpointError('STORE', 'There is no store here. `checkpoint init` makes one.');
  return checkpoint.openStore(dir);
}

/** The store that the commands took here until now. One with another name is found only by who names it, so it takes the place of none. */
function storeAbove(dir: string): string | null {
  const above = basename(dir) === checkpoint.STORE_NAME ? checkpoint.findStore(dirname(dirname(dir))) : null;
  // Above the root of the disk there is only the root again.
  return above === dir ? null : above;
}

/** For `verify`: what keeps a store from being read can be the piece of another account, and then it says so first. */
async function verified(flags: Values): Promise<[Store, Awaited<ReturnType<typeof checkpoint.verify>>]> {
  try {
    const where = store(flags);
    return [where, await checkpoint.verify(where)];
  } catch (error) {
    const dir = flags.store ?? (process.env['CHECKPOINT_STORE'] || checkpoint.findStore(process.cwd()));
    const piece = dir === null || !existsSync(join(dir, 'store.json')) ? null : foreignPiece({ dir });
    if (piece !== null) note(whoseIs(shownName(piece)));
    throw error;
  }
}

function number(text: string | undefined, flag: string): number | undefined {
  if (text === undefined) return undefined;
  if (!/^[1-9]\d{0,8}$/.test(text)) throw new UsageError(`--${flag} needs a whole number.`);
  return Number(text);
}

const UNITS: Record<string, number> = { m: 60_000, h: 3_600_000, d: 86_400_000, w: 604_800_000 };

/** `30m`, `1h`, `2d` or `1w`, in milliseconds. */
function span(text: string | undefined): number | undefined {
  if (text === undefined) return undefined;
  const [, count, unit] = /^([1-9]\d{0,4})([mhdw])$/.exec(text) ?? [];
  if (unit === undefined) throw new UsageError('--within needs a time like 30m, 1h, 2d or 1w.');
  return Number(count) * UNITS[unit]!;
}

function readInput(file: string | undefined): string {
  if (file === undefined || file === '-') return readFileSync(0, 'utf8');
  // Somebody may give the draft itself in the place of its file, and a message holds no piece of a draft.
  if (!existsSync(file)) throw new CheckpointError('NOT_FOUND', /^\s*[[{]/.test(file) ? 'This is no name of a file. Give the name of one, or the text itself on stdin.' : `There is no file at this place: ${file}`);
  return readFileSync(file, 'utf8');
}

/** The checkpoint is there by now, so a file that stays is no fault. Of a link only the link goes. */
function deleteDraft(file: string): void {
  try {
    unlinkSync(file);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') note('The checkpoint is saved, but the file of the draft could not be deleted.\n');
  }
}

function readRecordFile(file: string): string {
  try {
    return readFileSync(file, 'utf8');
  } catch {
    throw new CheckpointError('RECORD', 'The file of the record cannot be read, so nothing was saved.');
  }
}

/** The first Ctrl-C ends a call in good order, so that what came is stored. The second one ends the program at once. */
function onStop(): AbortSignal {
  const stop = new AbortController();
  process.once('SIGINT', () => stop.abort());
  return stop.signal;
}

/** Only for a person who looks on: beside the answer, and not when a program reads. */
const during = (flags: Values): Pick<checkpoint.FetchOptions, 'during'> => (process.stderr.isTTY && !flags.json ? { during: told.makeTeller(note) } : {});

/** The same for a call that a slow server can hold for long. Without a terminal it says at least every half a minute that it is at work. */
async function keeping<T>(flags: Values, work: (more: Pick<checkpoint.FetchOptions, 'during'>) => Promise<T>): Promise<T> {
  if (flags.json) return work({});
  const [teller, keeper] = [during(flags).during, told.makeKeeper(note)];
  const both = (news: checkpoint.News): void => {
    teller?.(news);
    keeper.during(news);
  };
  try {
    return await work({ during: both });
  } finally {
    keeper.stop();
  }
}

/** The exit code when the agent has to wait. No fault has it: 1 is a refusal, 2 is wrong use. */
const WAIT = 3;

const agent = (flags: Values): { agent?: { name: string } } => (flags.agent === undefined ? {} : { agent: { name: flags.agent } });
const given = <K extends string, V>(key: K, value: V | undefined): { [key in K]?: V } => (value === undefined ? {} : ({ [key]: value } as { [key in K]?: V }));

/** Tells what was written. The checkpoint is there by now, so nothing in here may fail because of a server. */
async function said(flags: Values, where: Store, value: checkpoint.Written & Pick<checkpoint.Saved, 'left_out' | 'record'> & Partial<Pick<checkpoint.Saved, 'mostly_left_out' | 'kept' | 'still_taken_back' | 'still_superseded' | 'quoted_as_inferred'>>, more: object = {}): Promise<void> {
  const large = await checkpoint.tooLargeToPush(where, value.id).catch(() => null);
  if (flags.json) return json({ ...value, ...more, ...(large && { too_large_to_push: { bytes: large.bytes, most: large.most } }) });
  out(`Saved ${print.short(value.id)} on ${value.branch}: ${value.title} (${print.writeShortCounts(value.counts)})\n`);
  if (value.kept) out(`${value.kept} ${value.kept === 1 ? 'item was' : 'items were'} not in the list and still ${value.kept === 1 ? 'holds' : 'hold'}, so ${value.kept === 1 ? 'it was' : 'they were'} kept.\n`);
  out(print.writeStillTakenBack(value.still_taken_back ?? []));
  out(print.writeStillSuperseded(value.still_superseded ?? []));
  out(print.writeQuotedAsInferred(value.quoted_as_inferred ?? []));
  out(print.writeLeftOut(value.left_out));
  if (value.mostly_left_out) out(print.MOSTLY);
  if (value.record) out(print.writeRecord(value.record));
  if (large) out(told.writeTooLarge(value.id, large));
}

const commands: Record<string, Command> = {
  init: {
    words: [0, 1],
    flags: [],
    async run([folder], flags) {
      const made = await checkpoint.initStore(folder ?? flags.store ?? (process.env['CHECKPOINT_STORE'] || checkpoint.STORE_NAME));
      const open = checkpoint.isOpenToOthers(made);
      const above = storeAbove(made.dir);
      if (flags.json) json({ store: made.dir, id: made.id, open_to_others: open, store_above: above });
      else out(`Made a store in ${folder ?? flags.store ?? (process.env['CHECKPOINT_STORE'] || checkpoint.STORE_NAME)}.\n${print.writeStoreAbove(above)}`);
      if (open) note(`Other accounts on this computer can open this store: its folder ${isOfAnother(made) ? 'belongs to one of them' : 'could not be closed to them'}. Nothing is wrong with the store, but keep nothing private in it.\n`);
    },
  },
  save: {
    words: [0, 1],
    flags: ['changes', 'delete-draft', 'branch', 'record', 'no-seal', 'written', 'agent'],
    async run([file], flags) {
      if (flags.written === undefined && flags.agent !== undefined) throw new UsageError('--agent goes with --written. A draft names its agent itself.');
      if (flags.written !== undefined && file !== undefined) throw new UsageError('--written takes the place of the draft, so only one file can be read.');
      if (flags['no-seal'] && flags.record === undefined) throw new UsageError('--no-seal goes with --record.');
      if (flags['delete-draft'] && (!flags.changes || flags.written !== undefined || file === undefined || file === '-')) throw new UsageError('--delete-draft goes with --changes and the file of a draft.');
      const text = flags.record === undefined ? undefined : readRecordFile(flags.record);
      const record = text === undefined ? undefined : checkpoint.readRecord(text);
      const written = flags.written === undefined ? undefined : checkpoint.readWritten(readInput(flags.written), { envelope: { agent: { name: flags.agent ?? 'agent' }, ...given('happened', text === undefined ? undefined : spanOf(text)) }, ...given('record', record) });
      // The prompt asks only for what is new, changed or ended.
      const changes = written !== undefined || (flags.changes ?? false);
      const where = store(flags);
      const saved = await checkpoint.save(where, written ?? readInput(file), { changes, seal: !flags['no-seal'], ...given('branch', flags.branch), ...given('record', record) });
      // Before the answer, because a reader that closes the pipe ends the program.
      if (flags['delete-draft']) deleteDraft(file!);
      const open = checkpoint.isOpenToOthers(where) && !isOnPurpose(where);
      // With --json it stands in the answer and nowhere else: whoever reads both channels as one still gets JSON.
      await said(flags, where, saved, open ? { open_to_others: true } : {});
      if (open && !flags.json && isTimeToSay(where)) note(writeOpen(where));
    },
  },
  log: {
    words: [0, 1],
    flags: ['graph', 'limit'],
    async run([ref], flags) {
      const wanted = { ...given('ref', ref), ...given('limit', number(flags.limit, 'limit')) };
      if (flags.graph && !flags.json) {
        for (const { lines, entry } of await checkpoint.drawnLog(store(flags), wanted)) out(`${lines}${entry ? ` ${print.writeEntry(entry)}` : ''}\n`);
        return;
      }
      const entries = await (flags.graph ? checkpoint.graph : checkpoint.log)(store(flags), wanted);
      if (flags.json) json(entries);
      else out(entries.map((entry) => `${print.writeEntry(entry)}\n`).join('') || 'There is no checkpoint yet.\n');
    },
  },
  show: {
    words: [0, 1],
    flags: [],
    async run([ref], flags) {
      const found = await checkpoint.show(store(flags), ref);
      if (flags.json) json(found);
      else out(print.writeCheckpoint(found));
    },
  },
  find: {
    words: [1, 100],
    flags: ['limit', 'branch', 'items', 'rows'],
    async run(words, flags) {
      if (flags.items && flags.rows) throw new UsageError('Use one of --items and --rows, or none for both.');
      const only = flags.items ? ('items' as const) : flags.rows ? ('rows' as const) : undefined;
      const found = await checkpoint.find(store(flags), words.join(' '), { ...given('limit', number(flags.limit, 'limit')), ...given('branch', flags.branch), ...given('only', only) });
      if (flags.json) return json(found);
      out(print.writeFound(found));
      if (found.broken_records > 0) note(print.writeBroken(found.broken_records));
    },
  },
  diff: {
    words: [1, 2],
    flags: [],
    async run([a, b], flags) {
      const found = await checkpoint.diff(store(flags), a!, b);
      if (flags.json) json(found);
      else out(print.writeDiff(found));
    },
  },
  brief: {
    words: [0, 1],
    flags: ['words', 'for'],
    async run([ref], flags) {
      const where = store(flags);
      // A script may call this before the first piece of work.
      if ((ref ?? 'main') === 'main' && (await checkpoint.branches(where)).length === 0) {
        const sentence = 'There is no checkpoint yet, so there is nothing to hand over.';
        return flags.json ? json({ note: sentence, checkpoint: null }) : out(`${sentence}\n`);
      }
      const { text, ...data } = await checkpoint.brief(where, { ...given('ref', ref), ...given('words', number(flags.words, 'words')), ...given('for', flags.for) });
      if (flags.json) json(data);
      else out(text);
    },
  },
  due: {
    words: [0, 1],
    flags: ['within'],
    async run([ref], flags) {
      const withinMs = span(flags.within);
      const where = store(flags);
      if ((ref ?? 'main') === 'main' && (await checkpoint.branches(where)).length === 0) return flags.json ? json({ checkpoint: null, items: [] }) : out('There is no checkpoint yet.\n');
      const found = await checkpoint.due(where, { ...given('ref', ref), ...given('withinMs', withinMs) });
      if (flags.json) json(found);
      else out(print.writeDue(found));
    },
  },
  branch: {
    words: [0, 2],
    flags: [],
    async run([name, from], flags) {
      if (name === undefined) {
        const all = await checkpoint.branches(store(flags));
        return flags.json ? json(all) : out(all.map((branch) => `${print.short(branch.id)}  ${branch.name}\n`).join(''));
      }
      const made = await checkpoint.startBranch(store(flags), name, given('from', from));
      if (flags.json) json(made);
      else out(`Started the branch ${made.name} at ${print.short(made.id)}. Save on it with --branch ${made.name}.\n`);
    },
  },
  merge: {
    words: [1, 1],
    flags: ['into', 'take', 'both', 'title', 'state', 'agent'],
    async run([other], flags) {
      const { take, takeItems } = readTake(flags);
      const where = store(flags);
      const merged = await checkpoint.merge(where, other!, {
        ...agent(flags),
        ...given('into', flags.into),
        ...given('take', take),
        ...given('takeItems', takeItems),
        ...given('title', flags.title),
        ...given('state', flags.state === undefined ? undefined : readInput(flags.state)),
      });
      if (merged.result === 'conflicts') {
        if (flags.json) json(merged);
        else note(print.writeConflicts(merged.conflicts));
        return 1;
      }
      if (merged.result === 'merged') await said(flags, where, merged);
      else if (flags.json) json(merged);
      else out('There is nothing to merge.\n');
    },
  },
  blame: {
    words: [1, 2],
    flags: [],
    async run([item, ref], flags) {
      const entries = await checkpoint.blame(store(flags), item!, ref);
      if (flags.json) json(entries);
      else out(print.writeBlame(entries));
    },
  },
  unread: {
    words: [0, 0],
    flags: ['branch'],
    async run(_, flags) {
      const { text, ...data } = await checkpoint.unread(store(flags), given('branch', flags.branch));
      if (flags.json) json(data);
      else out(text);
    },
  },
  seen: {
    words: [0, 1],
    flags: ['branch', 'back'],
    async run([ref], flags) {
      const read = await checkpoint.seen(store(flags), ref, { ...given('branch', flags.branch), back: flags.back ?? false });
      if (flags.json) json(read);
      else out(print.writeSeen(read));
    },
  },
  bitrate: {
    words: [0, 0],
    flags: ['branch', 'ahead', 'speed'],
    async run(_, flags) {
      const ahead = flags.ahead === 'none' ? null : flags.ahead === '0' ? 0 : number(flags.ahead, 'ahead');
      const found = await checkpoint.bitrate(store(flags), { ...given('branch', flags.branch), ...given('ahead', ahead), ...given('speed', number(flags.speed, 'speed')) });
      if (flags.json) json(found);
      else out(print.writeBitrate(found));
      if (found.broken_records > 0) note(print.writeBroken(found.broken_records));
      return found.wait ? WAIT : 0;
    },
  },
  'take-back': {
    words: [1, 1],
    flags: ['reason', 'branch', 'agent'],
    async run([item], flags) {
      if (flags.reason === undefined) throw new UsageError('take-back needs --reason.');
      const where = store(flags);
      await said(flags, where, await checkpoint.takeBack(where, item!, { ...agent(flags), reason: flags.reason, ...given('branch', flags.branch) }));
    },
  },
  events: {
    words: [0, 0],
    flags: ['since', 'follow', 'rebuild'],
    async run(_, flags) {
      const where = store(flags);
      if (flags.rebuild) return out(`Built ${await checkpoint.rebuildEvents(where)} events.\n`);
      const trouble: checkpoint.Trouble = ({ message }) => note(`Dates that have passed cannot be told now: ${message}\n`);
      if (!flags.follow) return data((await checkpoint.readEventsNow(where, flags.since, trouble)).map((event) => `${JSON.stringify(event)}\n`).join(''));
      for await (const event of checkpoint.followEvents(where, { ...given('since', flags.since), trouble })) data(`${JSON.stringify(event)}\n`);
    },
  },
  graph: {
    words: [0, 0],
    flags: ['limit'],
    async run(_, flags) {
      data(`${JSON.stringify(await checkpoint.graph(store(flags), given('limit', number(flags.limit, 'limit'))))}\n`);
    },
  },
  verify: {
    words: [0, 0],
    flags: [],
    async run(_, flags) {
      const [where, found] = await verified(flags);
      const [open, piece] = [checkpoint.isOpenToOthers(where), foreignPiece(where)];
      const [ruled, rules] = [hasRules(where), countRules(where)];
      // No fault: the store is whole, and the exit code says only that.
      if (flags.json) json({ ...found, open_to_others: open || piece !== null, rules_file: ruled, rules });
      else {
        // Where others can write, one of them could have made that file, so it does not end the message here.
        if (open) out(isOnPurpose(where) ? OPEN_ON_PURPOSE : writeOpen(where));
        if (piece !== null) out(writeForeign(where, shownName(piece)));
        out(found.problems.map(({ checkpoint: id, problem }) => `${id ? `${print.short(id)}  ` : ''}${problem}\n`).join(''));
        out(print.writeRecordStates(found.records));
        if (found.without_event > 0) out(`${print.many(found.without_event, 'checkpoint')} ${found.without_event === 1 ? 'has' : 'have'} no event. \`checkpoint events --rebuild\` adds what is missing.\n`);
        if (!ruled) out(NO_RULES);
        if (rules > 0) out(print.writeRules(rules));
        const there = print.many(found.checkpoints, 'checkpoint');
        out(found.ok ? `The store is whole: ${there}.\n` : `${print.many(found.problems.length, 'problem')} in ${there}.\n`);
      }
      return found.ok ? 0 : 1;
    },
  },
  remote: {
    words: [1, 3],
    flags: ['key-file'],
    async run([what, name, address], flags) {
      const where = store(flags);
      if (what !== 'add' && flags['key-file'] !== undefined) throw new UsageError('--key-file goes with remote add.');
      if (what === 'list' && name === undefined) {
        const all = checkpoint.remotes(where);
        return flags.json ? json(all) : out(told.writeRemotes(all));
      }
      if (what === 'remove' && name !== undefined && address === undefined) {
        await checkpoint.removeRemote(where, name);
        return flags.json ? json({ removed: name }) : out(`Removed the server ${name}. Your key file and all checkpoints stay.\n`);
      }
      // What stands in the wrong place could be the key, so nothing of it is repeated.
      if (what !== 'add' || name === undefined || address === undefined || flags['key-file'] === undefined) throw new UsageError('Use remote add <name> <address> --key-file <file>, remote list, or remote remove <name>.');
      const added = checkpoint.addRemote(where, name, address, flags['key-file']);
      if (flags.json) json(added);
      else out(told.writeAdded(added));
    },
  },
  push: {
    words: [0, 1],
    flags: ['branch', 'shared', 'dry-run'],
    async run([remote], flags) {
      // With --json the sentence goes beside the data, because it is a must before anything leaves.
      const tell = (about: checkpoint.Before): void => (flags.json ? note : out)(told.writeBefore(about));
      let complaint: checkpoint.NotRemembered | undefined;
      const pushed = await checkpoint.push(store(flags), { ...given('remote', remote), ...given('branch', flags.branch), shared: flags.shared ?? false, dryRun: flags['dry-run'] ?? false, tell, ...during(flags) }).catch((error: unknown) => {
        if (!(error instanceof checkpoint.NotRemembered)) throw error;
        complaint = error;
        return error.pushed;
      });
      if (flags.json) json(pushed);
      else (pushed.result === 'behind' ? note : out)(told.writePushed(pushed));
      if (complaint) throw complaint;
      return pushed.result === 'behind' ? 1 : 0;
    },
  },
  fetch: {
    words: [0, 1],
    flags: ['shared'],
    async run([remote], flags) {
      const fetched = await keeping(flags, (more) => checkpoint.fetchFrom(store(flags), { ...given('remote', remote), shared: flags.shared ?? false, signal: onStop(), ...more }));
      if (flags.json) json(fetched);
      else {
        out(told.writeFetched(fetched));
        note(told.writeIncomplete(fetched) + told.writeRefused(fetched) + told.writeOthers(fetched));
      }
      return fetched.not_looked_at > 0 || fetched.lines.some(({ state }) => state === 'incomplete' || state === 'refused') ? 1 : 0;
    },
  },
  pull: {
    words: [0, 1],
    flags: ['branch', 'shared'],
    async run([remote], flags) {
      let complaint: checkpoint.PulledInPart | undefined;
      const pulled = await keeping(flags, (more) => checkpoint.pull(store(flags), { ...given('remote', remote), ...given('branch', flags.branch), shared: flags.shared ?? false, signal: onStop(), ...more })).catch((error: unknown) => {
        if (!(error instanceof checkpoint.PulledInPart)) throw error;
        complaint = error;
        return error.pulled;
      });
      const stopped = ['apart', 'incomplete', 'refused'].includes(pulled.result);
      if (flags.json) json(pulled);
      else (stopped ? note : out)(told.writePulled(pulled));
      if (complaint) throw complaint;
      return stopped ? 1 : 0;
    },
  },
  read: {
    words: [2, 2],
    flags: ['from', 'no-reports'],
    async run([kind, file], flags) {
      if (kind !== 'claude-code') throw new UsageError('Only chats of claude-code can be read.');
      json(await checkpoint.readClaudeCode(file!, flags.from === undefined ? null : readBookmark(flags.from), { reports: !flags['no-reports'] }));
    },
  },
};

/** `--take ours:<id>` is for one item, `--take ours` for all others. */
function readTake({ take = [], both }: Values): Pick<checkpoint.MergeOptions, 'take' | 'takeItems'> {
  const takeItems: Record<string, 'ours' | 'theirs'> = {};
  const rest = new Set<'ours' | 'theirs' | 'both'>(both ? ['both'] : []);
  for (const text of take) {
    const [, side, id] = /^(ours|theirs)(?::(.+))?$/.exec(text) ?? [];
    if (side === undefined) throw new UsageError('Use --take ours or --take theirs, and :<id> behind it for a single item.');
    if (id === undefined) rest.add(side as 'ours' | 'theirs');
    else if ((takeItems[id] ??= side as 'ours' | 'theirs') !== side) throw new UsageError('One item is taken from both sides.');
  }
  if (rest.size > 1) throw new UsageError('Use one of --take ours, --take theirs and --both.');
  const [all] = rest;
  return { ...given('take', all), ...given('takeItems', Object.keys(takeItems).length > 0 ? takeItems : undefined) };
}

/** The bookmark itself, or a file that holds it, also as a part of what `read` gave. */
function readBookmark(from: string): checkpoint.Bookmark {
  let value: unknown;
  try {
    value = JSON.parse(from.trimStart().startsWith('{') ? from : readInput(from));
  } catch (error) {
    if (error instanceof CheckpointError) throw error;
  }
  const inside = (value as { bookmark?: unknown } | undefined)?.bookmark ?? value;
  if (!checkpoint.isBookmark(inside)) throw new CheckpointError('FORM', 'This is not a bookmark that `checkpoint read` gave.');
  return inside;
}

async function main(args: string[]): Promise<number> {
  let parsed;
  try {
    parsed = parseArgs({ args, options, allowPositionals: true });
  } catch (error) {
    throw new UsageError((error as Error).message.split('. ')[0]!.replace(/\.?$/, '.'));
  }
  const { values, positionals } = parsed;
  const [name, ...words] = positionals;
  if (values.version && name === undefined) {
    out(`${checkpoint.VERSION}\n`);
    return 0;
  }
  if (values.help || name === undefined || name === 'help') {
    out(USAGE);
    return name === undefined && !values.help ? 2 : 0;
  }
  const command = Object.hasOwn(commands, name) ? commands[name]! : null;
  if (!command) throw new UsageError('There is no such command.');
  const [least, most] = command.words;
  if (words.length < least || words.length > most) throw new UsageError(`${name} takes ${least === most ? least : `${least} to ${most}`} words behind it.`);
  const strange = Object.keys(values).find((flag) => !['store', 'json', ...command.flags].includes(flag));
  if (strange) throw new UsageError(`${name} has no --${strange}.`);
  return (await command.run(words, values)) ?? 0;
}

// A reader like `head` may close the pipe early. That is no fault, and it changes no answer: "wait" stays "wait".
process.stdout.on('error', (error: NodeJS.ErrnoException) => process.exit(error.code === 'EPIPE' ? (process.exitCode ?? 0) : 1));
// A message that nobody can read is no success.
process.stderr.on('error', () => process.exit(process.exitCode ?? 1));

try {
  process.exitCode = await main(process.argv.slice(2));
} catch (error) {
  if (error instanceof CheckpointError) note(`${error.message}\n`);
  else if (error instanceof UsageError) note(`${error.message} \`checkpoint help\` shows all commands.\n`);
  else {
    // An unforeseen message could hold a piece of the draft, so it is shown only on request.
    note('Something went wrong inside checkpoint. CHECKPOINT_DEBUG=1 shows what.\n');
    if (process.env['CHECKPOINT_DEBUG']) note(`${(error as Error).stack}\n`);
  }
  process.exitCode = error instanceof UsageError ? 2 : error instanceof CheckpointError && error.code === 'STOPPED' ? 130 : 1;
}
