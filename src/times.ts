/** Now, or the given moment, in the form of a checkpoint. */
export const utc = (at: Date | number = Date.now()): string => new Date(at).toISOString().replace('.000Z', 'Z');

const withOffset = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?(?:Z|[+-]\d{2}:\d{2})$/;

/** Turns a time with any offset into UTC. Everything else is left as it is, for the check of the form to refuse. */
export function toUtc(value: unknown): unknown {
  if (typeof value !== 'string' || !withOffset.test(value)) return value;
  const at = Date.parse(value);
  // A day like the 30th of February would silently become another one.
  const day = new Date(`${value.slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(at) || Number.isNaN(day.getTime()) || day.toISOString().slice(0, 10) !== value.slice(0, 10)) return value;
  return utc(at);
}

/** How far a clock is from UTC, like `-08:00`. It says how to show a time and is never a part of the time itself. */
export type Offset = string;
export const UTC: Offset = '+00:00';

/** No clock on earth is further away. */
const FURTHEST = 14 * 60;
const MINUTE = 60_000;
const two = (count: number): string => String(count).padStart(2, '0');

function minutesOf(offset: Offset): number {
  const [, sign, hours, minutes] = /^([+-])(\d{2}):?([0-5]\d)$/.exec(offset) ?? [];
  const all = Number(hours ?? 0) * 60 + Number(minutes ?? 0);
  return all > FURTHEST ? 0 : sign === '-' ? -all : all;
}

function offsetOf(minutes: number): Offset {
  const all = Math.abs(minutes);
  return `${minutes < 0 ? '-' : '+'}${two(Math.floor(all / 60))}:${two(all % 60)}`;
}

/** The offset at the end of a time or of a date of git. `Z`, and what is none, counts as UTC. */
export const offsetIn = (time: string): Offset => offsetOf(minutesOf(/[+-]\d{2}:?\d{2}$/.exec(time)?.[0] ?? ''));

/** The offset of the clock of this computer at a moment. */
export const offsetHere = (time: string): Offset => offsetOf(Math.round(-new Date(time).getTimezoneOffset()));

/** A time as git takes it for the date of a commit. */
export const gitDate = (time: string, offset: Offset): string => `@${Math.floor(Date.parse(time) / 1000)} ${offsetIn(offset).replace(':', '')}`;

const isMinute = (due: string): boolean => due[10] === 'T';

/** A day as a checkpoint has it: with the clock by which it ends, written in one way only. */
export const dayBy = (day: string, offset: Offset): string => `${day}${minutesOf(offset) === 0 ? 'Z' : offsetIn(offset)}`;

/** When a date is over: a minute when it comes, and a day at its end by the clock that it names. */
export const endOf = (due: string): number =>
  isMinute(due) ? Date.parse(due) : Date.parse(`${due.slice(0, 10)}T00:00:00Z`) + (24 * 60 - minutesOf(due.slice(10))) * MINUTE;

/** `UTC`, `UTC-8` or `UTC+5:30`. */
function nameOf(offset: Offset): string {
  const minutes = minutesOf(offset);
  const all = Math.abs(minutes);
  if (all === 0) return 'UTC';
  return `UTC${minutes < 0 ? '-' : '+'}${Math.floor(all / 60)}${all % 60 === 0 ? '' : `:${two(all % 60)}`}`;
}

/** What the clock with this offset showed, in the letters of a time in UTC. A day without a time stays as it is. */
function onClock(time: string, offset: Offset): string {
  const at = Date.parse(time);
  // A commit that somebody made by hand can hold a time that is none.
  return time.length <= 10 || Number.isNaN(at) ? time : new Date(at + minutesOf(offset) * MINUTE).toISOString();
}

/** The day of a time on the clock with this offset: `2026-03-02`. */
export const dayOn = (time: string, offset: Offset): string => onClock(time, offset).slice(0, 10);

/** A time for a line of a list: `2026-03-02 09:10 UTC-8`. A day without a time stays as it is. */
export function clock(time: string, offset: Offset, exact = false): string {
  const shown = onClock(time, offset);
  return shown.length <= 10 ? shown : `${shown.slice(0, exact ? 19 : 16).replace('T', ' ')} ${nameOf(offset)}`;
}

/** A date for a reader. A day names its clock when that is another one than theirs: `2026-03-05 UTC-8`. */
export function shownDue(due: string, offset: Offset, exact = false): string {
  if (isMinute(due)) return clock(due, offset, exact);
  const own = due.slice(10);
  return `${due.slice(0, 10)}${!exact && minutesOf(own) === minutesOf(offset) ? '' : ` ${nameOf(own)}`}`;
}

// Fixed words, so that the same store gives the same text on every computer.
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

function longDay(time: string, offset: Offset): string {
  const day = new Date(onClock(time, offset));
  return `${DAYS[day.getUTCDay()]}, ${MONTHS[day.getUTCMonth()]} ${day.getUTCDate()}, ${day.getUTCFullYear()}`;
}
const hourOn = (time: string, offset: Offset): string => onClock(time, offset).slice(11, 16);

/** `Monday, March 2, 2026, 09:10 to 10:30 (UTC-8)`, with both days when there are two. */
export function longSpan({ from, to }: { from: string; to: string }, offset: Offset): string {
  const end = dayOn(from, offset) === dayOn(to, offset) ? '' : `${longDay(to, offset)}, `;
  return `${longDay(from, offset)}, ${hourOn(from, offset)} to ${end}${hourOn(to, offset)} (${nameOf(offset)})`;
}

/** Behind a span, so without the offset: `at 10:38`, or with its day when that is another one than the span ended on. */
export const longMoment = (time: string, after: string, offset: Offset): string =>
  dayOn(time, offset) === dayOn(after, offset) ? `at ${hourOn(time, offset)}` : `on ${longDay(time, offset)}, at ${hourOn(time, offset)}`;
