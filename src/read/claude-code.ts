import { closeSync, openSync, readSync, statSync } from 'node:fs';
import { CheckpointError } from '../errors.ts';
import type { Source, Span, TimeSpent, Use } from '../form/types.ts';
import { toUtc } from '../times.ts';
import { readLines } from './lines.ts';

/** Where the next reading goes on. The id of the last turn shows whether the file is still the same one. */
export interface Bookmark {
  byte: number;
  turn: string | null;
  /** Where the line of that turn begins. */
  turn_byte: number;
  /** When the last line was written, so the pause until the next one is not lost. */
  at: string | null;
  /** The last message whose tokens were counted. Its lines can go on behind the bookmark. */
  message: string | null;
}

/** `source`, `happened`, `time` and `use` have the form of the envelope and can go straight into a draft. */
export interface ChatStretch {
  source: Source;
  happened: Span | null;
  time: Required<TimeSpent>;
  use: Required<Use>;
  models: string[];
  /** Messages that came in by themselves: schedules, background jobs, other agents, the program. */
  notes: number;
  /** How often Claude Code itself wrote down the work so far, because a context was full. */
  report_count: number;
  /** What it wrote then. Not filtered. Null when the texts were not wanted. */
  reports: { turn: string | null; at: string | null; text: string }[] | null;
  /** Lines in the middle that are not JSON. */
  broken_lines: number;
  /** Half a line at the end. It is read the next time. */
  unfinished_bytes: number;
  bookmark: Bookmark;
}

const PAUSE = 5 * 60 * 1000;

interface ChatLine {
  type?: unknown;
  uuid?: unknown;
  timestamp?: unknown;
  sessionId?: unknown;
  isMeta?: unknown;
  isSidechain?: unknown;
  isCompactSummary?: unknown;
  toolUseResult?: unknown;
  origin?: unknown;
  promptSource?: unknown;
  scheduledTaskId?: unknown;
  wakeupSource?: unknown;
  message?: { id?: unknown; model?: unknown; content?: unknown; usage?: Record<string, unknown> };
}
type Tokens = [input: number, output: number, cached: number];

/** Reads a chat file of Claude Code from a bookmark on, a line at a time. It stores nothing. */
export async function readClaudeCode(file: string, from: Bookmark | null = null, options: { reports?: boolean } = {}): Promise<ChatStretch> {
  const size = sizeOf(file);
  if (from) checkBookmark(file, size, from);
  const bookmark: Bookmark = from ? { ...from } : { byte: 0, turn: null, turn_byte: 0, at: null, message: null };
  const tokens = new Map<string, Tokens>();
  const models = new Set<string>();
  const source: Source = { kind: 'claude-code', session: null, from: null, to: null };
  const time = { worked_ms: 0, waited_ms: 0 };
  const reports: ChatStretch['reports'] = options.reports === false ? null : [];
  let last = from?.at ? Date.parse(from.at) : null;
  let [turns, notes, reportCount, brokenLines] = [0, 0, 0, 0];
  let happened: Span | null = null;

  for await (const { start, end, text } of readLines(file, bookmark.byte)) {
    bookmark.byte = end;
    const line = parseLine(text);
    if (line === 'empty') continue;
    if (line === null) {
      brokenLines++;
      continue;
    }
    const turn = typeof line.uuid === 'string' ? line.uuid : null;
    if (turn !== null) {
      source.from ??= turn;
      source.to = turn;
      bookmark.turn = turn;
      bookmark.turn_byte = start;
    }
    if (typeof line.sessionId === 'string') source.session = line.sessionId;

    const at = toUtc(line.timestamp);
    const moment = typeof at === 'string' ? Date.parse(at) : NaN;
    if (typeof at === 'string' && !Number.isNaN(moment)) {
      // Lines of helpers running side by side can be a little out of order. Time does not run backwards.
      if (last !== null && moment > last) time[moment - last > PAUSE ? 'waited_ms' : 'worked_ms'] += moment - last;
      if (last === null || moment >= last) {
        last = moment;
        bookmark.at = at;
      }
      const span: Span = happened ?? { from: at, to: at };
      if (moment < Date.parse(span.from)) span.from = at;
      if (moment > Date.parse(span.to)) span.to = at;
      happened = span;
    }

    if (line.isCompactSummary === true) {
      reportCount++;
      reports?.push({ turn, at: typeof at === 'string' ? at : null, text: textOf(line.message?.content) });
    } else {
      const asker = askedBy(line);
      if (asker === 'person') turns++;
      if (asker === 'note') notes++;
    }
    const { id, model, usage } = line.message ?? {};
    if (typeof model === 'string' && !model.startsWith('<')) models.add(model);
    if (typeof id === 'string' && typeof usage === 'object' && usage !== null) {
      if (id !== from?.message) tokens.set(id, larger(tokens.get(id), usage));
      bookmark.message = id;
    }
  }

  const total = (which: 0 | 1 | 2): number => [...tokens.values()].reduce((sum, entry) => sum + entry[which], 0);
  return {
    source,
    happened,
    time,
    use: { turns, input_tokens: total(0), output_tokens: total(1), cached_tokens: total(2) },
    notes,
    models: [...models],
    report_count: reportCount,
    reports,
    broken_lines: brokenLines,
    unfinished_bytes: Math.max(0, size - bookmark.byte),
    bookmark,
  };
}

function sizeOf(file: string): number {
  try {
    const about = statSync(file);
    if (about.isFile()) return about.size;
  } catch {
    // The sentence below says it for both.
  }
  throw new CheckpointError('NOT_FOUND', 'There is no chat file at this place.');
}

function parseLine(text: string | null): ChatLine | null | 'empty' {
  if (text === null) return null;
  if (text.trim() === '') return 'empty';
  try {
    const value: unknown = JSON.parse(text);
    return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as ChatLine) : null;
  } catch {
    return null;
  }
}

/** How the text of a note begins in older chats, whose lines do not say where they come from. */
const NOTE_BEGINS = ['<task-notification>', '<cross-session-message', '<system-reminder>', '<command-name>', '<local-command', '[SYSTEM NOTIFICATION', 'Another Claude session'];

const isGiven = (value: unknown): boolean => value !== undefined && value !== null;

/** Many lines come as "user". A person wrote some of them, others are notes, and results of tools are neither. */
function askedBy(line: ChatLine): 'person' | 'note' | null {
  if (line.type !== 'user' || line.isMeta === true || line.isSidechain === true || isGiven(line.toolUseResult)) return null;
  const content = line.message?.content;
  if (typeof content === 'string' ? content === '' : !Array.isArray(content) || content.length === 0) return null;
  if (Array.isArray(content) && content.some((block: { type?: unknown } | null) => block?.type === 'tool_result')) return null;

  if (isGiven(line.scheduledTaskId) || isGiven(line.wakeupSource) || line.promptSource === 'system') return 'note';
  // More kinds will come. Only this one is a person.
  if (isGiven(line.origin)) return (line.origin as { kind?: unknown }).kind === 'human' ? 'person' : 'note';
  if (line.promptSource === 'typed') return 'person';
  const text = textOf(content).trimStart();
  return NOTE_BEGINS.some((begin) => text.startsWith(begin)) ? 'note' : 'person';
}

function textOf(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content.map((block: { text?: unknown } | null) => (typeof block?.text === 'string' ? block.text : '')).filter(Boolean).join('\n');
}

/** Every line of a message repeats its usage. The numbers can still grow, so the largest count. */
function larger(old: Tokens = [0, 0, 0], usage: Record<string, unknown>): Tokens {
  const number = (name: string): number => (typeof usage[name] === 'number' && usage[name] > 0 ? usage[name] : 0);
  const input = number('input_tokens') + number('cache_creation_input_tokens');
  return [Math.max(old[0], input), Math.max(old[1], number('output_tokens')), Math.max(old[2], number('cache_read_input_tokens'))];
}

export function isBookmark(value: unknown): value is Bookmark {
  if (typeof value !== 'object' || value === null) return false;
  const { byte, turn, turn_byte, at, message } = value as Record<string, unknown>;
  const place = (number: unknown): number is number => Number.isSafeInteger(number) && (number as number) >= 0;
  const word = (entry: unknown): boolean => entry === null || typeof entry === 'string';
  return place(byte) && place(turn_byte) && turn_byte <= byte && word(turn) && word(message) && (at === null || (typeof at === 'string' && !Number.isNaN(Date.parse(at))));
}

/** The byte before the bookmark must end a line, and the last turn must still stand where it stood. */
function checkBookmark(file: string, size: number, { byte, turn, turn_byte }: Bookmark): void {
  const lost = new CheckpointError('BOOKMARK_LOST', 'The chat file was cut or written anew since this bookmark. Read it from the beginning.');
  if (byte > size) throw lost;
  if (byte === 0) return;
  const handle = openSync(file, 'r');
  try {
    const one = Buffer.alloc(1);
    readSync(handle, one, 0, 1, byte - 1);
    if (one[0] !== 10) throw lost;
    if (turn !== null && !findIn(handle, turn_byte, byte, `"${turn}"`)) throw lost;
  } finally {
    closeSync(handle);
  }
}

function findIn(handle: number, from: number, to: number, wanted: string): boolean {
  const chunk = Buffer.alloc(1024 * 1024);
  // Neighbouring pieces overlap, so the text cannot hide on a seam.
  for (let at = from; at < to; at += chunk.length - wanted.length) {
    const read = readSync(handle, chunk, 0, Math.min(chunk.length, to - at), at);
    if (chunk.subarray(0, read).includes(wanted)) return true;
  }
  return false;
}
