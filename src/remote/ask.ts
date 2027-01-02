import { networkInterfaces } from 'node:os';
import { setTimeout as wait } from 'node:timers/promises';
import { CheckpointError } from '../errors.ts';
import { refuseUnsafe } from './address.ts';
import type { Whose } from './ends.ts';
import { quoted, readKey } from './key.ts';
import type { Remote } from './servers.ts';
import { readList, readPushAnswer, readRefusal, readSent, type ListAnswer, type PushAnswer, type PushRequest, type Refusal, type Sent } from './wire.ts';

/** What stands here is for tests. No command and no server can change it, only a program that calls `push`, `fetchFrom` or `pull`. */
export interface Limits {
  /** For one request, from its first byte to the last one of the answer. */
  timeoutMs: number;
  /** The same for a push, which carries up to 4 MB. */
  pushTimeoutMs: number;
  /** No answer is read further than this. */
  answerBytes: number;
  /** Before the second try, when the server does not say how long. */
  pauseMs: number;
  /** A server can ask for a longer pause, and not for any. */
  longestPauseMs: number;
  /** After a 429, when the server does not say how long. */
  minuteMs: number;
  /** A server that never stops gets no further than this in one `fetch`. */
  lines: number;
  rows: number;
  /** The list may come in small pieces, and not row by row: each piece is a request. */
  pages: number;
  parents: number;
  fetchBytes: number;
  /** So large `events.jsonl` gets by the lines of a server, and five times as large by the one that somebody waits for. Each `fetch` reads all of it, and behind 512 MB Node cannot do that any more. */
  eventBytes: number;
}
export const LIMITS: Limits = {
  timeoutMs: 60_000,
  pushTimeoutMs: 120_000,
  answerBytes: 5 * 1024 * 1024,
  pauseMs: 2000,
  longestPauseMs: 15_000,
  minuteMs: 60_000,
  lines: 10_000,
  rows: 200_000,
  pages: 5000,
  parents: 1_000_000,
  fetchBytes: 2 * 1024 * 1024 * 1024,
  eventBytes: 64 * 1024 * 1024,
};
/** So often a call waits at a 429 while nothing at all gets through. A server that asks for more minutes than that ends it at once. */
const MINUTES = 3;

/** When a call ends because of one request, the others on their way have so long to come. */
const LAST_MS = 2000;

/**
 * What comes without a network, and not only then: a name server that fails has the first code, and a server with one
 * address to which no way leads the second one. Only a computer without an address of its own has no network for certain.
 */
const PERHAPS_HERE = new Set(['EAI_AGAIN', 'ENETUNREACH', 'ENETDOWN']);
function hasNetwork(): boolean {
  try {
    return Object.values(networkInterfaces()).some((all) => all?.some(({ internal }) => !internal));
  } catch {
    // Some systems do not let a program look, and then nothing is certain.
    return true;
  }
}
const NOT_THERE = new Set(['ENOTFOUND', 'ECONNREFUSED', 'EHOSTUNREACH', 'UND_ERR_CONNECT_TIMEOUT']);

/** What happens while a long call runs, for whoever sits before it. `came`: the line that somebody waits for is here, and `pull` has moved the branch. */
export type News = { kind: 'waits'; seconds: number } | { kind: 'list'; rows: number } | { kind: 'far'; done: number; of: number } | { kind: 'came'; line: string };

const refuse = (what: string): never => {
  throw new CheckpointError('SERVER', what);
};

/** An answer that was not read to its end. */
class TooLong extends CheckpointError {
  readonly status: number;
  constructor(name: string, status: number) {
    super('SERVER', `The server "${name}" gives a longer answer than is allowed, so nothing of it was used.`);
    this.status = status;
  }
}

/** An answer that had begun to come when its time was over. A line that is down gives nothing of it. */
class TooSlow extends CheckpointError {
  readonly bytes: number;
  constructor(message: string, bytes: number) {
    super('SERVER', message);
    this.bytes = bytes;
  }
}

interface Answer {
  status: number;
  body: unknown;
  bytes: number;
  /** How long the server asks to wait. */
  after: number | null;
}

/** How much of an answer was here, also when the rest did not come. */
interface Came {
  bytes: number;
}

/** What a server gives for one checkpoint, and how long the answer was. All but the first keeps only its own line away. */
export type Given = { bytes: number } & (Sent | { gone: 'said' | 'perhaps' } | { unreadable: true } | { tooLong: true } | { tooSlow: true } | { noForm: true });

/** The doors of one server, for one of its two places. */
export interface Door {
  list(older: string | null): Promise<ListAnswer>;
  files(id: string): Promise<Given>;
  push(request: PushRequest): Promise<PushAnswer | Refusal>;
  /** For a call that is about to end: nothing waits or is tried again, and what is on its way still has a moment. */
  hurry(): void;
  /** Ends what still runs or waits. */
  close(): void;
}

export function openDoor(remote: Remote, whose: Whose, given: Partial<Limits> = {}, tell: (news: News) => void = () => {}): Door {
  const limits = { ...LIMITS, ...given };
  const closed = new AbortController();
  const hurried = new AbortController();
  const rest = (ms: number): Promise<void> => wait(ms, undefined, { signal: hurried.signal });
  refuseUnsafe(remote.address);
  const headers = { authorization: `Bearer ${readKey(remote.key_file)}`, accept: 'application/json', 'accept-encoding': 'identity', 'user-agent': 'checkpoint' };

  async function once(path: string, body: string | null, came: Came): Promise<Answer> {
    const response = await fetch(`${remote.address}${path}`, {
      // The key goes to the address that the person gave, and to no other one that a server names.
      redirect: 'manual',
      signal: AbortSignal.any([closed.signal, AbortSignal.timeout(body === null ? limits.timeoutMs : limits.pushTimeoutMs)]),
      ...(body === null ? { headers } : { method: 'POST', body, headers: { ...headers, 'content-type': 'application/json' } }),
    });
    const { status } = response;
    if (status === 0 || (status >= 300 && status < 400)) {
      void response.body?.cancel().catch(() => {});
      return refuse(`The server "${remote.name}" sends to another address, and your key is not taken there. If it has moved, take it away with \`checkpoint remote remove ${remote.name}\` and add it with the new address.`);
    }
    return { status, ...(await readBody(response, came)), after: readAfter(response.headers) };
  }

  /** Counts while it reads, because a server that never ends says nothing about it beforehand. */
  async function readBody(response: Response, came: Came): Promise<Pick<Answer, 'body' | 'bytes'>> {
    const parts: Uint8Array[] = [];
    let size = 0;
    for await (const part of (response.body ?? []) as AsyncIterable<Uint8Array>) {
      size += part.length;
      came.bytes = size;
      // Leaving the loop closes the line.
      if (size > limits.answerBytes) throw new TooLong(remote.name, response.status);
      parts.push(part);
    }
    try {
      return { body: JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(parts))), bytes: size };
    } catch {
      return { body: undefined, bytes: size };
    }
  }

  // All requests of a call wait at one gate, because the server counts them together: six that ask at once meet the limit
  // together, and that is one wait. `vain` counts the waits since something got through.
  let shutUntil = 0;
  let vain = 0;

  /** Closes the gate for as long as the server asks, and ends the call when that is too long. False when waiting has not helped. */
  function shutGate(after: number | null): boolean {
    const now = performance.now();
    if (shutUntil > now) return true;
    const ms = Math.max(after ?? limits.minuteMs, limits.pauseMs);
    if (ms > MINUTES * limits.minuteMs) {
      const minutes = Math.ceil(ms / 60_000).toLocaleString('en');
      return refuse(`The server "${remote.name}" lets this key ask only so often and wants a pause of ${minutes} ${minutes === '1' ? 'minute' : 'minutes'}. This call ends without waiting for it. Try again after that: it goes on where it was.`);
    }
    if (vain >= MINUTES) return false;
    vain++;
    shutUntil = now + ms;
    tell({ kind: 'waits', seconds: Math.max(1, Math.ceil(ms / 1000)) });
    return true;
  }

  async function onceOpen(path: string, body: string | null, came: Came): Promise<Answer> {
    for (;;) {
      for (let left = shutUntil - performance.now(); left > 0; left = shutUntil - performance.now()) await rest(left);
      const answer = await once(path, body, came);
      if (answer.status !== 429) {
        vain = 0;
        return answer;
      }
      if (!shutGate(answer.after)) return answer;
    }
  }

  /**
   * One more try after a 503 and after a broken line. That is safe for a push too: the server stores a push whole or not
   * at all, and the same one twice only once. The second one is the same to the byte.
   */
  async function ask(path: string, body: string | null = null): Promise<Answer> {
    for (let last = false; ; last = true) {
      let answer: Answer | null = null;
      const came: Came = { bytes: 0 };
      try {
        answer = await onceOpen(path, body, came);
        if (answer.status !== 503 || last) return answer;
      } catch (error) {
        if (error instanceof CheckpointError) throw error;
        // The same once more beside the same others takes as long again. Whoever asked can ask for it alone.
        if (came.bytes > 0 && (error as Error).name === 'TimeoutError' && (last || path.includes('/files'))) throw new TooSlow(sayBroken(error), came.bytes);
        if (last) return refuse(sayBroken(error));
      }
      await rest(Math.min(answer?.after ?? limits.pauseMs, limits.longestPauseMs));
    }
  }

  function sayBroken(error: unknown): string {
    const again = 'Try again later: it goes on where it was.';
    if ((error as Error).name === 'TimeoutError') return `The server "${remote.name}" did not answer in time, twice. ${again}`;
    const code = (error as { cause?: { code?: unknown } }).cause?.code;
    // Two versions of Node have two codes for an answer that is not closed at all.
    if (code === 'ERR_SSL_WRONG_VERSION_NUMBER' || code === 'ERR_SSL_PACKET_LENGTH_TOO_LONG') return `The server "${remote.name}" does not speak https at this address, most likely http. Nothing was sent. Look at the address and its port: \`checkpoint remote list\` shows them.`;
    if (typeof code === 'string' && /CERT|SIGNATURE|TLS|SSL|ALTNAME/.test(code)) return `The server "${remote.name}" cannot prove who it is: its certificate is not valid here. Nothing was sent.`;
    if (typeof code === 'string' && PERHAPS_HERE.has(code)) {
      return hasNetwork() ? `The server "${remote.name}" was not reached. This may be the network or the name server here. ${again}` : `This computer has no network at the moment, so the server "${remote.name}" was not reached. ${again}`;
    }
    if (typeof code === 'string' && NOT_THERE.has(code)) return `The server "${remote.name}" cannot be reached. ${again}`;
    return `The line to the server "${remote.name}" broke, twice. ${again}`;
  }

  const wrong = (): never => refuse(`The server "${remote.name}" gives an answer that does not keep the form, so nothing of it was used.`);

  return {
    hurry() {
      hurried.abort();
      setTimeout(() => closed.abort(), LAST_MS).unref();
    },
    close() {
      hurried.abort();
      closed.abort();
    },
    async list(older) {
      const { status, body } = await ask(`?whose=${whose}${older === null ? '' : `&older=${encodeURIComponent(older)}`}`);
      if (status !== 200) throw sayRefusal(readRefusal(status, body), remote, whose);
      return readList(body, whose) ?? wrong();
    },
    /** In a shared place anybody can have sent one that is too long, or that this server gives in no form, so neither ends the call. */
    async files(id) {
      const answer = await ask(`/${id}/files?whose=${whose}`).catch((error: unknown) => {
        if (error instanceof TooLong && error.status === 200) return null;
        if (error instanceof TooSlow) return error;
        throw error;
      });
      if (answer instanceof TooSlow) return { tooSlow: true, bytes: answer.bytes };
      if (answer === null) return { tooLong: true, bytes: limits.answerBytes };
      const { status, body, bytes } = answer;
      if (status === 422 && readRefusal(status, body).code === 'removed') return { gone: 'said', bytes };
      if (status === 404) return { gone: 'perhaps', bytes };
      // One text that is damaged there stays so, and it is no reason to do without the other lines.
      if (status === 503 && readRefusal(status, body).code === 'unreadable') return { unreadable: true, bytes };
      if (status !== 200) throw sayRefusal(readRefusal(status, body), remote, whose);
      return { ...(readSent(body) ?? { noForm: true }), bytes };
    },
    async push(request) {
      const { status, body } = await ask('', JSON.stringify(request));
      return status === 200 || status === 201 ? readPushAnswer(body) ?? wrong() : readRefusal(status, body);
    },
  };
}

/** How long a server asks to wait, in milliseconds: it says a number of seconds or a date. The date is by its own clock, so that of its answer counts. */
export function readAfter(headers: Headers): number | null {
  const text = headers.get('retry-after')?.trim() ?? '';
  if (/^\d{1,9}$/.test(text)) return Number(text) * 1000;
  const until = /^[A-Z][a-z]{2}, /.test(text) ? Date.parse(text) : Number.NaN;
  const now = Date.parse(headers.get('date') ?? '');
  return Number.isNaN(until) ? null : Math.max(0, until - (Number.isNaN(now) ? Date.now() : now));
}

const named = (ids: string[]): string => (ids.length === 0 ? 'a checkpoint' : `the checkpoint ${ids[0]!.slice(0, 10)}${ids.length > 1 ? ` and ${ids.length - 1} more` : ''}`);

/** What a person can do about a refusal, by its code. */
export function sayRefusal({ status, code, ids, yours }: Refusal, { name, key_file }: Remote, whose: Whose): CheckpointError {
  const server = `The server "${name}"`;
  const again = 'Try again later: it goes on where it was.';
  const sentences: Record<string, string> = {
    'too-large': `${server} does not take a request of this size, so nothing of it was stored. Ask whoever runs it for its limit.`,
    'too-many': `${server} does not take so many checkpoints at once, so nothing of this request was stored. Ask whoever runs it for its limit.`,
    'place-full': yours
      ? `${server} lets one person bring only so much into the shared place, and your share is used up, so nothing of this request was stored: ask whoever runs the server for more room, or push without --shared into your own place.`
      : `${server} has no room left for this project, so nothing of this request was stored. Make room there, then push again.`,
    'too-many-lines': `${server} lets one person make only so many lines in the shared place, and you have made that many. Nothing of this request was stored. Push to a line that is there already, or ask whoever runs the server.`,
    'too-many-pushes': `${server} lets one person push only so many times into one place, and yours are used up. Nothing of this request was stored, and \`checkpoint fetch\` goes on as before. Ask whoever runs the server.`,
    'parent-missing': `${server} lacks a checkpoint that comes before those of this request, so nothing of it was stored. Its list says otherwise: tell whoever runs it.`,
    removed: `The text of ${named(ids)} was taken out at the server "${name}", and it does not take it again. Nothing of this request was stored.`,
    'bad-push': `${server} says that the request does not keep the form. Nothing of it was stored. The server or this program is of another version.`,
    'not-whole': `${server} says that the text and the id of ${named(ids)} do not belong together. Nothing of this request was stored. \`checkpoint verify\` looks whether your store is whole.`,
    secret: `${server} finds something like a key in ${named(ids)}, and everybody in the project could read it. Nothing of this request was stored.`,
    shut: `${server} has shut your checkpoints, because somebody else changed how you sign in there. Open them there again yourself, with a key that you have. Every other key can end with that. A computer for which there is nothing at this address then needs a new one: write it into ${quoted(key_file)} there. To keep it in another file, take the server away with \`checkpoint remote remove ${name}\` and add it again with the new path behind --key-file.`,
    away: `${server} cannot store or read anything at the moment. ${again}`,
    busy: `${server} is busy. ${again}`,
    'not-known': `${server} does not know whether it stored the last request. Push again: nothing is stored twice.`,
    unreadable: `${server} cannot read what it holds at the moment. ${again}`,
  };
  if (code !== null && Object.hasOwn(sentences, code)) return new CheckpointError('SERVER', sentences[code]!);
  if (status === 404 && whose === 'shared') return new CheckpointError('SERVER', `${server} has nothing shared at this address for your key. Look at the address with \`checkpoint remote list\`, or leave out --shared: then it is your own place.`);
  if (status === 429) return new CheckpointError('SERVER', `${server} lets this key ask only so often, and waiting did not help. Try again in some minutes: it goes on where it was.`);
  if (status === 404 || status === 401 || status === 403) return new CheckpointError('SERVER', `${server} has nothing at this address for your key. Look at the address and at the key file: \`checkpoint remote list\` shows both. A key can also have ended, and then you need a new one.`);
  if (status === 503) return new CheckpointError('SERVER', `${server} is not there for anybody at the moment. ${again}`);
  return new CheckpointError('SERVER', `${server} answers with ${status}, and this program does not know what that means there.`);
}

export const sayReadOnly = ({ name, key_file }: Remote, whose: Whose): CheckpointError =>
  new CheckpointError('SERVER', `The server "${name}" lets your key read ${whose === 'shared' ? 'the shared place' : 'your checkpoints'} and not write there, so nothing was stored. Ask whoever runs it for a key that may write, and put it into ${quoted(key_file)}.`);
