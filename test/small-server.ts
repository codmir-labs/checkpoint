import { createHash } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { after } from 'node:test';

// A server in memory, written from docs/SERVER.md alone: it takes nothing from `src`. It can also misbehave on purpose.

interface Sent {
  id: string;
  commit: string;
  files: Record<string, string>;
}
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
  | { do: 'endless'; with?: string }
  | { do: 'silent' };

const KEY_LIKE = /tok_[a-z0-9]{20,}/;
const LINE = /^[A-Za-z0-9][A-Za-z0-9._-]*(\/[A-Za-z0-9][A-Za-z0-9._-]*)*$/;
const ID = /^[0-9a-f]{40}$/;
const hash = (type: string, body: Buffer): string => createHash('sha1').update(`${type} ${body.length}\0`).update(body).digest('hex');
const now = (): string => new Date().toISOString();

export class SmallServer {
  readonly seen: Seen[] = [];
  /** Asked for each request, by its number from 0 on. Nothing means that all goes well. */
  trouble: (seen: Seen, count: number) => Trouble | null = () => null;
  most = { count: 50, bytes: 4 * 1024 * 1024 };
  rowsMost = 200;
  /** So many calls a key has in one minute, and how long a minute is here. */
  limit: { reads: number; pushes: number; minuteMs: number } | null = null;
  /** How often a call was refused because of it. */
  refused = 0;
  /** `Retry-After` as a number of seconds or as a date. */
  asDate = false;
  readonly #used = { reads: 0, pushes: 0, minute: 0 };
  readonly #places = new Map<string, Place>();
  readonly #server: Server;
  readonly #keys: Set<string>;

  constructor(keys: string[]) {
    this.#keys = new Set(keys);
    this.#server = createServer((request, response) => void this.#take(request, response));
  }
  async start(): Promise<this> {
    await new Promise<void>((resolve) => this.#server.listen(0, '127.0.0.1', resolve));
    return this;
  }
  stop(): void {
    this.#server.close();
    this.#server.closeAllConnections();
  }
  get port(): number {
    return (this.#server.address() as AddressInfo).port;
  }
  get address(): string {
    return `http://127.0.0.1:${this.port}/api/v1/project/tea-shop/checkpoints`;
  }
  /** The place of a person, or the one that everybody in the project reads. */
  place(whose: string, key: string): Place {
    const name = whose === 'shared' ? 'shared' : `own ${key}`;
    if (!this.#places.has(name)) this.#places.set(name, { lines: new Map(), all: new Map() });
    return this.#places.get(name)!;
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
    let { status, body } = trouble?.do === 'answer' ? trouble : this.#answer(seen);
    if (trouble?.do === 'change') body = trouble.body(structuredClone(body));
    const text = JSON.stringify(body) ?? '';
    const bytes = trouble?.do === 'bytes' ? trouble.of(text) : Buffer.from(text);
    if (trouble?.do === 'late') await trouble.until;
    if (trouble?.do === 'cut after') return void request.socket.destroy();
    response.writeHead(status, { 'content-type': 'application/json', 'content-length': bytes.length, ...(trouble?.do === 'answer' && trouble.headers) });
    if (trouble?.do === 'cut inside') return void response.write(text.slice(0, text.length / 2), () => request.socket.destroy());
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

  #answer({ method, path, headers, body }: Seen): { status: number; body: unknown } {
    const nothing = { status: 404, body: { message: 'There is nothing here.' } };
    const key = /^Bearer (\S+)$/.exec(headers.authorization ?? '')?.[1];
    if (key === undefined || !this.#keys.has(key)) return nothing;
    const url = new URL(path, 'http://here/');
    if (method === 'POST') return path === '' ? this.#push(body, key) : nothing;
    const whose = url.searchParams.get('whose') ?? 'own';
    if (whose !== 'own' && whose !== 'shared') return nothing;
    const place = this.place(whose, key);
    if (/^(\?|$)/.test(path)) return this.#list(place, whose, url.searchParams.get('older'));
    const id = /^\/([0-9a-f]{40})\/files$/.exec(url.pathname)?.[1];
    const found = id === undefined ? undefined : place.all.get(id);
    if (!found) return nothing;
    if (found.removed !== null) return { status: 422, body: { code: 'removed', message: 'Its text was taken out.', ids: [found.id] } };
    return { status: 200, body: { id: found.id, commit: found.commit, files: found.files } };
  }

  #list(place: Place, whose: string, older: string | null): { status: number; body: unknown } {
    const all = [...place.all.values()];
    const end = older === null ? all.length : Number(older);
    const rows = all.slice(Math.max(0, end - this.rowsMost), end).reverse().map((one) => {
      const envelope = JSON.parse(one.files['checkpoint.json']!) as Record<string, unknown>;
      const [, ...counts] = /Items: (\d+) new, (\d+) changed, (\d+) closed, (\d+) taken back/.exec(one.commit)!.map(Number);
      const about = { title: envelope['title'], lines: envelope['lines'], agent: envelope['agent'], counts: { new: counts[0], changed: counts[1], closed: counts[2], taken_back: counts[3] } };
      return { id: one.id, parents: one.parents, line: envelope['branch'], happened: envelope['happened'], recorded: envelope['recorded'], stored: one.stored, about: one.removed ? null : about, removed: one.removed };
    });
    const lines = [...place.lines].map(([name, { end: id, moved }]) => ({ name, end: id, moved }));
    return { status: 200, body: { whose, total: all.length, lines, rows, older: end > this.rowsMost ? String(end - this.rowsMost) : null, gaps: false } };
  }

  /** The steps of the page, in their order. */
  #push(body: string, key: string): { status: number; body: unknown } {
    const refuse = (status: number, code: string, more: object = {}) => ({ status, body: { code, message: `Refused: ${code}.`, ...more } });
    if (Buffer.byteLength(body) > this.most.bytes) return refuse(413, 'too-large', { most: this.most.bytes });
    let push: Push;
    try {
      push = JSON.parse(body) as Push;
    } catch {
      return refuse(422, 'bad-push');
    }
    const { whose = 'own', line, from, to, checkpoints } = push;
    const sound = ['own', 'shared'].includes(whose) && LINE.test(line) && (from === null || ID.test(from)) && ID.test(to) && Array.isArray(checkpoints);
    if (!sound || Object.keys(push).length !== 5 || checkpoints.some((one) => Object.keys(one).join() !== 'id,commit,files')) return refuse(422, 'bad-push');
    if (checkpoints.length > this.most.count) return refuse(413, 'too-many', { most: this.most.count });
    for (const one of checkpoints) {
      if (!isWhole(one)) return refuse(422, 'not-whole', { ids: [one.id] });
      if (whose === 'shared' && KEY_LIKE.test(one.commit + Object.values(one.files).join())) return refuse(422, 'secret', { ids: [one.id] });
    }

    const place = this.place(whose, key);
    const end = place.lines.get(line)?.end ?? null;
    const added = new Map(checkpoints.map((one) => [one.id, { ...one, parents: parentsOf(one), stored: now(), removed: null }]));
    const parents = (id: string): string[] => (place.all.get(id) ?? added.get(id))?.parents ?? [];
    const leadsTo = (old: string, last: string): boolean => {
      const [open, looked] = [[last], new Set<string>()];
      for (let id = open.pop(); id !== undefined; id = open.pop()) {
        if (id === old) return true;
        if (looked.has(id)) continue;
        looked.add(id);
        open.push(...parents(id));
      }
      return false;
    };
    const noText = checkpoints.map(({ id }) => id).filter((id) => place.all.get(id)?.removed);
    if (end !== null && checkpoints.every(({ id }) => place.all.has(id)) && leadsTo(to, end)) return { status: 200, body: { stored: true, already: true, end, noText } };
    if (from !== end) return refuse(409, 'line-moved', { end });
    const before = new Set<string>();
    for (const { id } of checkpoints) {
      if (parents(id).some((parent) => !place.all.has(parent) && !before.has(parent))) return refuse(422, 'parent-missing', { ids: [id] });
      before.add(id);
    }
    if (!place.all.has(to) && !added.has(to)) return refuse(422, 'bad-push');
    if (from !== null && !leadsTo(from, to)) return refuse(409, 'not-after-end', { end });
    if (checkpoints.some(({ id }) => !place.all.has(id) && !leadsTo(id, to))) return refuse(422, 'bad-push');
    for (const [id, one] of added) if (!place.all.has(id)) place.all.set(id, one);
    place.lines.set(line, { end: to, moved: now() });
    return { status: 200, body: { stored: true, already: false, end: to, noText } };
  }
}

const parentsOf = ({ commit }: Sent): string[] => [...commit.split('\n\n')[0]!.matchAll(/^parent ([0-9a-f]{40})$/gm)].map((found) => found[1]!);

/** Works out all ids from the texts, as the page says. */
function isWhole({ id, commit, files }: Sent): boolean {
  const names = ['checkpoint.json', 'items.jsonl', 'state.md'];
  if (Object.keys(files).toSorted().join() !== names.join()) return false;
  const tree = hash('tree', Buffer.concat(names.flatMap((name) => [Buffer.from(`100644 ${name}\0`), Buffer.from(hash('blob', Buffer.from(files[name]!)), 'hex')])));
  return commit.startsWith(`tree ${tree}\n`) && hash('commit', Buffer.from(commit)) === id;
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
