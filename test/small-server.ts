import { createHash } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after } from 'node:test';
import type { Sent } from '../src/index.ts';

// The server of examples/server, with a line in front of it that can misbehave on purpose.

interface Push {
  whose: string;
  line: string;
  from: string | null;
  to: string;
  checkpoints: Sent[];
}
export interface Place {
  lines: Map<string, { end: string; moved: string }>;
  /** In the order in which they came, so a parent always stands before its children. */
  all: Map<string, Sent & { parents: string[]; stored: string; removed: string | null }>;
}
interface Answer {
  status: number;
  body: unknown;
}
interface Real {
  most: { count: number; bytes: number };
  rows: number;
  addKey(key: string, project: string, person: string, write?: boolean): void;
  place(project: string, whose: string, person: string): Place;
  answer(request: { method: string; url: string; authorization?: string | undefined; body?: Buffer }): Answer;
}
const { CheckpointServer } = (await import(new URL('../../examples/server/server.mjs', import.meta.url).href)) as { CheckpointServer: new (folder: string) => Real };

export interface Seen {
  method: string;
  /** What stands behind the address. */
  path: string;
  headers: IncomingMessage['headers'];
  body: string;
}
/** What a server can do wrong, or a line on the way. */
export type Trouble =
  | { do: 'cut before' } // the request is lost
  | { do: 'cut after' } // everything is done, and the answer is lost
  | { do: 'cut inside' } // half of the answer comes
  | { do: 'answer'; status: number; body: unknown; headers?: Record<string, string> }
  | { do: 'change'; body: (body: any) => unknown } // the right answer, changed
  | { do: 'bytes'; of: (text: string) => Buffer } // the right answer, in other bytes
  | { do: 'late'; until: Promise<unknown> } // the right answer, and not before that
  | { do: 'half'; rest: Promise<unknown> } // half of the right answer comes, and the rest behind that
  | { do: 'endless'; with?: string }
  | { do: 'silent' };

export class SmallServer {
  readonly seen: Seen[] = [];
  /** Asked for each request, by its number from 0 on. Nothing means that all goes well. */
  trouble: (seen: Seen, count: number) => Trouble | null = () => null;
  /** So many calls a key has in one minute, and how long a minute is here. */
  limit: { reads: number; pushes: number; minuteMs: number } | null = null;
  /** How often a call was refused because of it. */
  refused = 0;
  /** `Retry-After` as a number of seconds or as a date. */
  asDate = false;
  readonly #used = { reads: 0, pushes: 0, minute: 0 };
  readonly #folder = mkdtempSync(join(tmpdir(), 'checkpoint-server-'));
  readonly real = new CheckpointServer(this.#folder);
  readonly #server: Server;
  readonly #keys: string[];

  constructor(keys: string[]) {
    this.#keys = keys;
    keys.forEach((key, n) => this.real.addKey(key, 'tea-shop', `person-${n}`));
    this.#server = createServer((request, response) => void this.#take(request, response));
  }
  async start(): Promise<this> {
    await new Promise<void>((resolve) => this.#server.listen(0, '127.0.0.1', resolve));
    return this;
  }
  stop(): void {
    this.#server.close();
    this.#server.closeAllConnections();
    rmSync(this.#folder, { recursive: true, force: true, maxRetries: 3 });
  }
  get most(): Real['most'] {
    return this.real.most;
  }
  set most(most: Real['most']) {
    this.real.most = most;
  }
  set rowsMost(rows: number) {
    this.real.rows = rows;
  }
  get port(): number {
    return (this.#server.address() as AddressInfo).port;
  }
  get address(): string {
    return `http://127.0.0.1:${this.port}/api/v1/project/tea-shop/checkpoints`;
  }
  /** The place of a person, or the one that everybody in the project reads. */
  place(whose: string, key: string): Place {
    return this.real.place('tea-shop', whose, `person-${this.#keys.indexOf(key)}`);
  }
  pushes(): Push[] {
    return this.seen.filter(({ method }) => method === 'POST').map(({ body }) => JSON.parse(body) as Push);
  }

  async #take(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const parts: Buffer[] = [];
    try {
      for await (const part of request) parts.push(part as Buffer);
    } catch {
      return; // The sender was killed.
    }
    const base = new URL(this.address).pathname;
    const seen: Seen = { method: request.method!, path: request.url!.startsWith(base) ? request.url!.slice(base.length) : `?? ${request.url}`, headers: request.headers, body: Buffer.concat(parts).toString() };
    const trouble = this.trouble(seen, this.seen.push(seen) - 1);
    if (trouble?.do === 'silent') return;
    if (trouble?.do === 'cut before') return void request.socket.destroy();
    if (trouble?.do === 'endless') return endless(response, trouble.with ?? ' ');
    const wait = this.#overLimit(seen.method);
    if (wait !== null) {
      this.refused++;
      const after = this.asDate ? new Date(Math.ceil((Date.now() + wait) / 1000) * 1000).toUTCString() : String(Math.ceil(wait / 1000));
      return void response.writeHead(429, { 'content-type': 'application/json', 'retry-after': after }).end('{"message":"Too often."}');
    }
    // A changed answer can have had a cursor of its own, which the real one never gave.
    const url = trouble?.do === 'change' ? request.url!.replace(/&older=(?!\d+$).*/, '') : request.url!;
    let { status, body } = trouble?.do === 'answer' ? trouble : this.real.answer({ method: seen.method, url, authorization: request.headers.authorization, body: Buffer.concat(parts) });
    if (trouble?.do === 'change') body = trouble.body(structuredClone(body));
    const text = JSON.stringify(body) ?? '';
    const bytes = trouble?.do === 'bytes' ? trouble.of(text) : Buffer.from(text);
    if (trouble?.do === 'late') await trouble.until;
    if (trouble?.do === 'cut after') return void request.socket.destroy();
    response.writeHead(status, { 'content-type': 'application/json', 'content-length': bytes.length, ...(trouble?.do === 'answer' && trouble.headers) });
    if (trouble?.do === 'cut inside') return void response.write(text.slice(0, text.length / 2), () => request.socket.destroy());
    if (trouble?.do === 'half') {
      response.write(bytes.subarray(0, bytes.length / 2));
      await trouble.rest;
      return void response.end(bytes.subarray(bytes.length / 2));
    }
    response.end(bytes);
  }

  /** How many milliseconds are left of the minute when this key has used it up, or null. */
  #overLimit(method: string): number | null {
    if (this.limit === null) return null;
    const { minuteMs } = this.limit;
    const minute = Math.floor(Date.now() / minuteMs);
    if (minute !== this.#used.minute) Object.assign(this.#used, { reads: 0, pushes: 0, minute });
    const kind = method === 'POST' ? 'pushes' : 'reads';
    return ++this.#used[kind] > this.limit[kind] ? (minute + 1) * minuteMs - Date.now() : null;
  }
}

function endless(response: ServerResponse, text: string): void {
  response.writeHead(200, { 'content-type': 'application/json' });
  const part = text.repeat(Math.ceil(65_536 / text.length));
  const more = (): void => {
    while (!response.destroyed && response.write(part));
    if (!response.destroyed) response.once('drain', more);
  };
  more();
}

/** Made up for each run, so that no key of a test stands in the source. */
export const madeUpKey = (): string => `k-${createHash('sha256').update(String(Math.random())).digest('hex')}`;

export async function smallServer(...keys: string[]): Promise<SmallServer> {
  const server = await new SmallServer(keys).start();
  after(() => server.stop());
  return server;
}

/** A key file as a person has it. */
export function keyFile(folder: string, key: string, name = 'key'): string {
  const file = join(folder, name);
  writeFileSync(file, `${key}\n`, { mode: 0o600 });
  return file;
}
