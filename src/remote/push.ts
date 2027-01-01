import { CheckpointError } from '../errors.ts';
import { loadRules } from '../filter/rules.ts';
import { commitsHere, loadCheckpoint } from '../git/objects.ts';
import { comesAfter } from '../git/refs.ts';
import type { Store } from '../git/store.ts';
import { tipOf } from '../seen.ts';
import { listCommits } from '../walk.ts';
import { openDoor, sayReadOnly, sayRefusal, type Door, type Limits, type News } from './ask.ts';
import { NO_SUCH_NAME, type Whose } from './ends.ts';
import { firstNewer, sayNewer } from './newer.ts';
import { isSideOf, planRequests, type Request, type Step } from './plan.ts';
import { remember, type Said } from './remember.ts';
import { loadSent, makeLook } from './sent.ts';
import { findRemote, type Remote } from './servers.ts';
import { FRAME, roomOf, wayAround, writeSize } from './size.ts';
import { PUSH_BYTES, PUSH_MOST, type Sent } from './wire.ts';

/** What is about to be sent, said before the first request. */
export interface Before {
  remote: string;
  address: string;
  branch: string;
  whose: Whose;
  checkpoints: number;
}
export interface PushOptions {
  /** Not needed when the store knows only one server. */
  remote?: string;
  /** Default: main. */
  branch?: string;
  /** Everybody in the project can read it there. Otherwise only the owner can. */
  shared?: boolean;
  /** Only asks what the server has, and sends nothing. */
  dryRun?: boolean;
  /** Called once, before anything is sent. */
  tell?: (about: Before) => void;
  /** Called while it runs: when it has to wait, and after each request. */
  during?: (news: News) => void;
  limits?: Partial<Limits>;
}
export interface Pushed {
  /** `behind`: the server has something newer on this line, and `pull` comes first. */
  result: 'sent' | 'nothing to send' | 'would send' | 'behind';
  remote: string;
  branch: string;
  whose: Whose;
  /** How many checkpoints the server took, or would get. */
  checkpoints: number;
  /** Lines of their own on which parts of a merge went, because they did not fit into its request. */
  side_lines: string[];
  /** Checkpoints whose text the server does not keep any more. The store still has it. */
  no_text: string[];
}

/** Everything went, or would go, and only the store cannot remember where a line ends at the server. */
export class NotRemembered extends CheckpointError {
  /** What `push` would have given back. */
  readonly pushed: Pushed;
  constructor(message: string, pushed: Pushed) {
    super('STORE', message);
    this.pushed = pushed;
  }
}

/** So many looks at the server are enough: each one after the first means that somebody else was at work. */
const LOOKS = 20;
/** A server that says the same so often, and refuses each time, does not keep its own rules. */
const SAME = 3;
const PORTION = 50;

const NOTHING_SENT = { result: 'nothing to send' as const, checkpoints: 0, side_lines: [], no_text: [] };

/** Sends what the server lacks of one branch. Throws `NotRemembered` at the end when the store cannot remember where it ends there. */
export async function push(store: Store, options: PushOptions = {}): Promise<Pushed> {
  const branch = options.branch ?? 'main';
  const whose: Whose = options.shared ? 'shared' : 'own';
  const remote = findRemote(store, options.remote);
  const tip = await tipOf(store, branch);
  if (tip === null) return { ...NOTHING_SENT, remote: remote.name, branch, whose };
  const door = openDoor(remote, whose, options.limits, options.during);
  try {
    return await pushThrough(store, door, remote, whose, branch, tip, options);
  } finally {
    door.close();
  }
}

async function pushThrough(store: Store, door: Door, remote: Remote, whose: Whose, branch: string, tip: string, options: PushOptions): Promise<Pushed> {
  const pushed: Pushed = { ...NOTHING_SENT, remote: remote.name, branch, whose };
  const sizes = new Map<string, number>();
  const most = { count: PUSH_MOST, bytes: PUSH_BYTES };
  const taken = new Set<string>();
  const gone = new Set<string>();
  const sides = new Set<string>();
  const unheld = new Set<string>();
  const behind = (): Pushed => ({ ...pushed, result: 'behind', checkpoints: taken.size, side_lines: [...sides], no_text: [...gone] });
  const end = (result: Pushed['result'], checkpoints = taken.size): Pushed => {
    const done = { ...behind(), result, checkpoints };
    if (unheld.size > 0) throw new NotRemembered(sayUnheld(done, [...unheld]), done);
    return done;
  };

  let seen = '';
  for (let look = 0, same = 0; look < LOOKS && same < SAME; look++) {
    const { lines, bad } = await door.list(null);
    const broken = bad.find(({ line }) => line === branch);
    if (broken) throw new CheckpointError('SERVER', `The list of the server "${remote.name}" is wrong about the line ${branch}, so nothing ${taken.size > 0 ? 'more ' : ''}was sent. ${broken.problem} Whoever runs the server can look why.`);
    const here = await commitsHere(store, lines.map((line) => line.end));
    const ends = new Map(lines.map((line) => [line.name, line.end]));
    const from = ends.get(branch) ?? null;
    if (from !== null && !here.has(from)) return behind();
    // A side that went in an earlier call does not go again, so this is the only place that hears of it.
    const known = lines.filter(({ name, end }) => name === branch || (here.has(end) && isSideOf(branch, name, end)));
    await keepEnds(store, door, remote, whose, known.map(({ name, end }) => ({ line: name, end })), unheld);
    if (from !== null) {
      // The server can also be further than this branch, for example when the branch was not pulled yet.
      if (await comesAfter(store, from, tip)) return end(taken.size > 0 ? 'sent' : 'nothing to send');
      if (!(await comesAfter(store, tip, from))) return behind();
    }
    const lacking = await listCommits(store, [tip, ...[...here].map((id) => `^${id}`)]);
    const now = `${from} ${lacking.length} ${most.count} ${most.bytes}`;
    same = now === seen ? same + 1 : 0;
    seen = now;
    if (look === 0) options.tell?.({ remote: remote.name, address: remote.address, branch, whose, checkpoints: lacking.length });
    if (options.dryRun) return end('would send', lacking.length);
    await measure(store, lacking, sizes);
    const of = taken.size + lacking.length;
    const { requests, stuck } = await planRequests({
      line: branch,
      from,
      to: tip,
      lacking,
      size: (id) => sizes.get(id)!,
      most: { count: most.count, bytes: most.bytes - FRAME },
      after: (id, before) => comesAfter(store, id, before),
      // An end that is not here belongs to somebody else, so that name is taken: no part of ours comes after our own end.
      endOf: (line) => (ends.has(line) ? (here.has(ends.get(line)!) ? ends.get(line)! : tip) : bad.some((one) => one.line === line) ? tip : null),
    });
    const answer = await sendAll(store, door, remote, whose, requests, { taken, gone, sides, unheld, branch, most, sent: () => options.during?.({ kind: 'far', done: taken.size, of }) });
    if (answer === 'look again') continue;
    if (stuck !== null) throw await sayStuck(store, stuck, sizes.get(stuck)! + FRAME, most.bytes);
    return end('sent');
  }
  throw new CheckpointError('BUSY', `The line at the server "${remote.name}" was somewhere else each time. Push again.`);
}

/** Said when everything before it has gone. Its title has passed the filter, like the rest of it. */
async function sayStuck(store: Store, id: string, bytes: number, most: number): Promise<CheckpointError> {
  const { envelope } = await loadCheckpoint(store, id);
  const first = envelope.parents.length === 0;
  const before = first ? '' : ' Everything before it is on the server.';
  return new CheckpointError('SERVER', `The checkpoint ${id.slice(0, 10)} "${envelope.title}" takes ${writeSize(bytes)}, and the server takes at most ${writeSize(most)} at once. So it stays here, with all that comes after it.${before} ${wayAround(id, first)}`);
}

interface Counted {
  taken: Set<string>;
  gone: Set<string>;
  sides: Set<string>;
  unheld: Set<string>;
  branch: string;
  most: { count: number; bytes: number };
  /** Said after each request. */
  sent: () => void;
}

/** Sends one request after the other. `look again` when the server stands somewhere else than the plan says. */
async function sendAll(store: Store, door: Door, remote: Remote, whose: Whose, requests: Request[], counted: Counted): Promise<'done' | 'look again'> {
  for (const { line, from, to, ids } of requests) {
    // `measure` has looked at each of them.
    const checkpoints = (await loadSent(store, ids)) as Sent[];
    const answer = await door.push({ whose, line, from, to, checkpoints });
    if ('status' in answer) {
      const { code, most } = answer;
      if (code === 'line-moved' || code === 'not-after-end') return 'look again';
      // A server may take less than the form allows, and says how much.
      if (code === 'too-many' && most !== null && most < Math.min(counted.most.count, ids.length)) {
        counted.most.count = most;
        return 'look again';
      }
      if (code === 'too-large' && most !== null && most < counted.most.bytes) {
        counted.most.bytes = most;
        return 'look again';
      }
      // The list was given to the same key a moment ago, so it is not the address and not the key that is wrong.
      if (code === null && [401, 403, 404].includes(answer.status) && counted.taken.size === 0) throw sayReadOnly(remote, whose);
      const newer = code === 'bad-push' ? firstNewer(checkpoints) : undefined;
      throw newer ? sayNewer(remote.name, newer) : sayRefusal(answer, remote, whose);
    }
    // It is stored there, so a push that is cut off from now on goes on behind it.
    await keepEnds(store, door, remote, whose, [{ line, end: to }], counted.unheld);
    ids.forEach((id) => counted.taken.add(id));
    answer.noText.forEach((id) => counted.gone.add(id));
    if (line !== counted.branch) counted.sides.add(line);
    counted.sent();
    if (answer.end !== to) return 'look again';
  }
  return 'done';
}

/** Each one has to be whole before the first one leaves, and the filter of today must find nothing in it. */
async function measure(store: Store, lacking: Step[], sizes: Map<string, number>): Promise<void> {
  const look = makeLook(loadRules(store));
  const open = lacking.filter(({ id }) => !sizes.has(id));
  let items = new Map<string, string>();
  for (let at = 0; at < open.length; at += PORTION) {
    const part = open.slice(at, at + PORTION);
    const before = items;
    const inside = new Set(part.map(({ id }) => id));
    const outside = new Set(part.flatMap(({ parents }) => parents.slice(0, 1)).filter((id) => !inside.has(id) && !before.has(id)));
    const loaded = await loadSent(store, [...inside, ...outside]);
    items = new Map(loaded.flatMap((sent) => ('files' in sent ? [[sent.id, sent.files['items.jsonl']] as const] : [])));
    for (const [index, { id, parents }] of part.entries()) {
      const sent = loaded[index]!;
      const looked = 'files' in sent ? look(sent, parents[0] === undefined ? null : items.get(parents[0]) ?? before.get(parents[0]) ?? null) : sent;
      if ('problem' in looked) throw new CheckpointError('SERVER', `The checkpoint ${id.slice(0, 10)} does not leave this computer, and nothing was sent. ${looked.problem} \`checkpoint verify\` shows all of them.`);
      sizes.set(id, roomOf(sent as Sent));
    }
  }
}

/** No later request of this call needs what is written here, so a line that the store cannot remember stops none. */
async function keepEnds(store: Store, door: Door, remote: Remote, whose: Whose, said: Said[], unheld: Set<string>): Promise<void> {
  const found = await remember(store, door, remote, whose, said);
  for (const { line } of said) {
    if (found.unheld.has(line)) unheld.add(line);
    else unheld.delete(line);
  }
}

function sayUnheld({ result, branch, checkpoints, no_text }: Pushed, unheld: string[]): string {
  const some = (count: number): string => `${count.toLocaleString('en')} checkpoint${count === 1 ? '' : 's'}`;
  const there = result === 'would send' ? `${some(checkpoints)} would go to the line ${branch}.` : `All of the line ${branch} is on the server${no_text.length > 0 ? `, but for the text of ${some(no_text.length)} that it does not keep any more` : ''}.`;
  const [first, ...more] = unheld.toSorted((a, b) => Number(b === branch) - Number(a === branch));
  return `${there} But this store cannot remember where ${first === branch ? 'it' : `the line ${first}, with a part of a merge,`} ends there. ${NO_SUCH_NAME}${more.length > 0 ? ` The same goes for ${more.join(', ')}, with a part of a merge.` : ''}`;
}
