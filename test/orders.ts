// Goes through every order in which several `init` can take their steps, with the real code of `initStore`.
//
// The file system is a small one in memory, and each call on it is one step. To let a process take its next step, its
// code runs again from the start: the calls it has made before get the answers they had, the next one is carried out,
// and at the one behind it the process stops. So the state of a process is the list of its answers, and two orders that
// lead to the same files and the same answers are one state, which is looked at once. Four things keep them few:
// - Answers that the code does not remember any more do not count: those before a new try, before the next piece and
//   before the next look at the folder (see `forget`).
// - What lies in a folder that was taken away does not count, nor what lies in the own folder of a killed one.
// - Ids are numbered by where they stand, so that a new try with a new id is no new state, and neither is a state in
//   which the processes have changed places.
// - What a process does in its own folder is one step with what comes before it. Others can only take away the folder
//   as a whole, and to its owner it is the same whether that happened before the first file in it or before the third.
import childProcess from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { initStore } from '../src/index.ts';

const ROOT = '/model';
export const PLACE = `${ROOT}/store`;
const OWN = /^init\.new\./;

type Node = { folder: Record<string, number> } | { text: string; mode?: number | undefined } | { link: string };
type Disk = Node[];
interface Answer {
  gives?: unknown;
  throws?: string;
}
type Program = { does: 'init'; alone?: boolean } | { does: 'git'; dir: string; from: number };
interface Process {
  name: string;
  program: Program;
  answers: Answer[];
  /** The number of the first answer that it still remembers, and what it had done then. */
  since: number;
  /** The id of the folder that it made last, or is about to make. */
  own: string;
  /** What it waits to do next, or what it said at its end. */
  next: string;
  end?: 'killed' | { id: string } | { says: string } | undefined;
}
interface State {
  disk: Disk;
  all: Process[];
}
/** Files by their path below the store. A name that ends with "/" is a folder, and "->" begins a link. */
export type Files = Record<string, string>;

const fault = (code: string): Error => Object.assign(new Error(code), { code });
const copy = (disk: Disk): Disk => disk.map((node) => ('folder' in node ? { folder: { ...node.folder } } : { ...node }));
const isFolder = (node: Node | undefined): node is { folder: Record<string, number> } => node !== undefined && 'folder' in node;

function find(disk: Disk, path: string): number | undefined {
  let at: number | undefined = 0;
  for (const name of path.slice(ROOT.length).split('/').filter(Boolean)) {
    const node: Node = disk[at!]!;
    if (!isFolder(node)) throw fault('ENOTDIR');
    at = node.folder[name];
    if (at === undefined) return undefined;
  }
  return at;
}
function parent(disk: Disk, path: string): [Record<string, number>, string] {
  const cut = path.lastIndexOf('/');
  const at = find(disk, path.slice(0, cut));
  if (at === undefined) throw fault('ENOENT');
  const node = disk[at]!;
  if (!isFolder(node)) throw fault('ENOTDIR');
  return [node.folder, path.slice(cut + 1)];
}
function there(disk: Disk, path: string): number {
  const at = find(disk, path);
  if (at === undefined) throw fault('ENOENT');
  return at;
}

// --- one step each

const steps = {
  exists: (disk: Disk, path: string) => {
    try {
      return find(disk, path) !== undefined;
    } catch {
      return false;
    }
  },
  mkdir(disk: Disk, path: string) {
    const [folder, name] = parent(disk, path);
    if (folder[name] !== undefined) throw fault('EEXIST');
    folder[name] = disk.push({ folder: {} }) - 1;
  },
  list(disk: Disk, path: string) {
    const node = disk[there(disk, path)]!;
    if (!isFolder(node)) throw fault('ENOTDIR');
    return Object.entries(node.folder).toSorted(([one], [two]) => (one < two ? -1 : 1)).map(([name, at]) => [name, isFolder(disk[at]) ? 'folder' : 'link' in disk[at]! ? 'link' : 'file']);
  },
  read(disk: Disk, path: string) {
    const node = disk[there(disk, path)]!;
    if (!('text' in node)) throw fault('EISDIR');
    return node.text;
  },
  readlink: (disk: Disk, path: string) => (disk[there(disk, path)] as { link: string }).link,
  open(disk: Disk, path: string, mode?: number) {
    const [folder, name] = parent(disk, path);
    folder[name] ??= disk.push({ text: '', mode }) - 1;
    (disk[folder[name]] as { text: string }).text = '';
    return folder[name];
  },
  write(disk: Disk, at: number, text: string) {
    (disk[at] as { text: string }).text += text;
  },
  link(disk: Disk, from: string, to: string) {
    const at = there(disk, from);
    const [folder, name] = parent(disk, to);
    if (folder[name] !== undefined) throw fault('EEXIST');
    folder[name] = at;
  },
  rename(disk: Disk, from: string, to: string) {
    const at = there(disk, from);
    const [folder, name] = parent(disk, to);
    if (folder[name] !== undefined && isFolder(disk[at]) !== isFolder(disk[folder[name]])) throw fault('EISDIR');
    const [old, oldName] = parent(disk, from);
    delete old[oldName];
    folder[name] = at;
  },
  remove(disk: Disk, path: string) {
    const node = disk[there(disk, path)]!;
    if (isFolder(node) && Object.keys(node.folder).length > 0) throw fault('ENOTEMPTY');
    const [folder, name] = parent(disk, path);
    delete folder[name];
  },
};

// --- the process whose turn it is

class Stop extends Error {}
let turn: { disk: Disk; answers: Answer[]; at: number; next: string; name: string; made: number; since: number; own: boolean; id: string } | null = null;
/** Behind this place the code knows nothing of what it was told before. */
function forget(): void {
  if (turn && turn.next === '') turn.since = turn.at;
}
const PIECE = /^(?:rules\.json|\.gitignore|events\.jsonl|HEAD|config)$/;
/** Whether the file that is open now lies in the own folder. */
let wrote = false;
/** What nobody else can see, or what comes out the same whenever it is done: a folder that is there stays there. */
function isQuiet({ disk, name }: NonNullable<typeof turn>, what: string, path: unknown): boolean {
  if (typeof path !== 'string') return wrote;
  if (path.startsWith(`${PLACE}/init.new.${name}0`)) return !['rename', 'link', 'exists'].includes(what) && path.length > `${PLACE}/init.new.`.length + 36;
  return what === 'mkdir' && steps.exists(disk, path);
}
let hardLinks = true;

function step<Name extends keyof typeof steps>(what: Name, ...how: unknown[]): any {
  const now = turn!;
  if (now.next !== '') throw new Stop();
  if (now.own && ((what === 'list' && how[0] === PLACE) || (what === 'read' && PIECE.test((how[0] as string).slice(PLACE.length + 1))))) forget();
  if (what === 'open') wrote = isQuiet(now, what, how[0]);
  const at = now.at++;
  if (at === now.answers.length && now.answers.length >= limit && !isQuiet(now, what, how[0])) {
    now.next = [what, ...how].join(' ');
    throw new Stop();
  }
  if (at === now.answers.length) {
    try {
      now.answers.push({ gives: (steps[what] as (...all: unknown[]) => unknown)(now.disk, ...how) });
    } catch (error) {
      if (!(error as { code?: string }).code) throw error;
      now.answers.push({ throws: (error as { code: string }).code });
    }
  }
  const { gives, throws } = now.answers[at]!;
  if (what === 'mkdir' && !throws && OWN.test((how[0] as string).slice(PLACE.length + 1))) now.own = true;
  if (throws) throw fault(throws);
  return gives;
}
/** With how many answers the process stops: one more than it had, and those of the quiet steps behind it. */
let limit = 0;

const entries = (path: string, names: [string, string][]): unknown[] =>
  names.map(([name, kind]) => ({ name, parentPath: path, isFile: () => kind === 'file', isDirectory: () => kind === 'folder', isSymbolicLink: () => kind === 'link' }));
function listAll(path: string): unknown[] {
  const names = step('list', path) as [string, string][];
  return [...entries(path, names), ...names.filter(([, kind]) => kind === 'folder').flatMap(([name]) => listAll(`${path}/${name}`))];
}
function removeAll(path: string): void {
  try {
    if (!OWN.test(path.slice(PLACE.length + 1))) return void step('remove', path);
    for (const [name, kind] of step('list', path) as [string, string][]) kind === 'folder' ? removeAll(`${path}/${name}`) : step('remove', `${path}/${name}`);
    step('remove', path);
  } catch (error) {
    if ((error as { code?: string }).code !== 'ENOENT') throw error;
  }
}

const model: Record<string, (...how: any[]) => unknown> = {
  existsSync: (path: string) => step('exists', path),
  accessSync: () => undefined,
  mkdirSync(path: string, how?: { recursive?: boolean }) {
    if (!how?.recursive) return step('mkdir', path);
    for (let end = path.indexOf('/', ROOT.length + 1); ; end = path.indexOf('/', end + 1)) {
      try {
        step('mkdir', end < 0 ? path : path.slice(0, end));
      } catch (error) {
        if ((error as { code?: string }).code !== 'EEXIST') throw error;
      }
      if (end < 0) return;
    }
  },
  readdirSync: (path: string, how?: { recursive?: boolean }) => (how?.recursive ? listAll(path) : entries(path, step('list', path))),
  // No step of its own: only a named pipe is no file, and there is none here. All else the reading right behind it sees too.
  // And all of it is ours and closed to others.
  statSync: () => ({ isFile: () => true, isDirectory: () => true, mode: 0o40700, uid: process.geteuid?.() }),
  lstatSync: () => ({ isDirectory: () => true, isSymbolicLink: () => false, mode: 0o40700, uid: process.geteuid?.() }),
  readFileSync: (path: string) => step('read', path),
  readlinkSync: (path: string) => step('readlink', path),
  writeFileSync: (path: string, text: string, how?: { mode?: number }) => step('write', step('open', path, how?.mode), text),
  linkSync(from: string, to: string) {
    if (!hardLinks) throw fault('EPERM');
    step('link', from, to);
  },
  renameSync: (from: string, to: string) => step('rename', from, to),
  rmSync: (path: string) => removeAll(path),
};

const CONFIG = '[core]\n\trepositoryformatversion = 0\n\tfilemode = true\n\tbare = true\n';
/** What git does in its folder. It can outlive the `init` that started it, and it makes the folder again when that is gone. */
const gitWrites = (dir: string, name: string, text: string): void => {
  try {
    step('mkdir', dir);
  } catch (error) {
    if ((error as { code?: string }).code !== 'EEXIST') throw error;
  }
  step('write', step('open', `${dir}/${name}`), text);
};
const GIT: ((dir: string) => void)[] = [
  (dir) => step('mkdir', `${dir}/objects`),
  (dir) => gitWrites(dir, 'config', CONFIG),
  (dir) => gitWrites(dir, 'HEAD', 'ref: refs/heads/main\n'),
];
let gitAt: { dir: string; from: number } | null = null;
function gitDoes(dir: string, from = 0): number {
  try {
    for (let at = from; at < GIT.length; at++) {
      gitAt = { dir, from: at };
      GIT[at]!(dir);
    }
    gitAt = null;
    return 0;
  } catch (error) {
    if (!(error instanceof Stop)) gitAt = null;
    return 128;
  }
}
function spawn(_program: string, words: string[], { cwd }: { cwd: string }): unknown {
  const code = words[0] === '--version' ? 0 : gitDoes(cwd);
  const silent = { on: () => undefined };
  return { stdout: silent, stderr: silent, stdin: { ...silent, end: () => undefined }, on: (what: string, then: (code: number) => void) => what === 'close' && queueMicrotask(() => then(code)) };
}

/** Lets the calls of the library that go to the model's place go there, and all others where they went. */
function withModel(): () => void {
  const real = Object.fromEntries(Object.keys(model).map((name) => [name, (fs as unknown as Record<string, unknown>)[name]])) as typeof model;
  const [realSpawn, realId] = [childProcess.spawn, crypto.randomUUID];
  for (const [name, does] of Object.entries(model)) (fs as unknown as typeof model)[name] = (...how) => (turn ? does : real[name]!)(...how);
  (childProcess as { spawn: unknown }).spawn = (...how: Parameters<typeof spawn>) => (turn ? spawn(...how) : (realSpawn as unknown as typeof spawn)(...how));
  (crypto as { randomUUID: unknown }).randomUUID = () => {
    if (!turn) return realId();
    forget();
    turn.own = turn.made % 2 === 1;
    const id = `${turn.name}0000000-0000-4000-8000-${`${turn.made++}`.padStart(12, '0')}`;
    // The other one is the id of the store.
    if (!turn.own) turn.id = id;
    return id;
  };
  syncBuiltinESMExports();
  return () => {
    Object.assign(fs, real);
    Object.assign(childProcess, { spawn: realSpawn });
    Object.assign(crypto, { randomUUID: realId });
    syncBuiltinESMExports();
  };
}

/** What somebody does with a new store at once: other rules, a setting, no `.gitignore`, a checkpoint and its event, with the lock that git holds while it moves a branch, and a packing. */
function use(): void {
  forget();
  model['writeFileSync']!(`${PLACE}/HEAD.lock`, '');
  model['writeFileSync']!(`${PLACE}/rules.json`, 'My rules.');
  model['writeFileSync']!(`${PLACE}/config`, '[my]\n');
  model['rmSync']!(`${PLACE}/.gitignore`);
  model['mkdirSync']!(`${PLACE}/objects/aa`);
  model['writeFileSync']!(`${PLACE}/objects/aa/bb`, 'A checkpoint.');
  model['writeFileSync']!(`${PLACE}/events.jsonl`, 'An event.');
  model['rmSync']!(`${PLACE}/HEAD.lock`);
  model['rmSync']!(`${PLACE}/objects/aa/bb`);
  model['rmSync']!(`${PLACE}/objects/aa`);
}

/** The disk and the process after one more step. */
async function goOn(disk: Disk, process: Process): Promise<[Disk, Process]> {
  const after = copy(disk);
  const answers = [...process.answers];
  limit = answers.length + 1;
  turn = { disk: after, answers, at: 0, next: '', name: process.name, made: 0, since: 0, own: false, id: '' };
  let end: Process['end'];
  const { program } = process;
  try {
    if (program.does === 'git') {
      gitDoes(program.dir, program.from);
      end = { says: '' };
    } else {
      const { id } = await initStore(PLACE);
      if (turn.next === '') {
        end = { id };
        if (!program.alone) use();
      }
    }
  } catch (error) {
    if (!(error instanceof Stop) && turn.next === '') end = { says: (error as Error).message };
  }
  const { next, since, id: own } = turn;
  turn = null;
  return [after, { ...process, answers, since, own, next, end: next === '' ? end : undefined, ...(end && typeof end === 'object' && 'id' in end ? { madeIt: end.id } : {}) } as Process];
}
const madeIt = (process: Process): string | undefined => (process as { madeIt?: string }).madeIt;

/** The files as text, with a sign at those that are the same file under two names. What nobody reads any more is left out: what was taken away, and what lies in the own folder of one that is gone. */
function draw(disk: Disk, skipOwn: boolean, living?: string[]): string {
  const lines: string[] = [];
  const seen = new Map<number, number>();
  const isDrawn = (path: string, name: string): boolean => {
    if (!path.includes('init.new.')) return !(skipOwn && OWN.test(name));
    return WHOLE.some((line) => line.startsWith(`/${name}`)) && (!living || living.some((id) => path.endsWith(id)));
  };
  const walk = (at: number, path: string): void => {
    const node = disk[at]!;
    if (!isFolder(node)) {
      if (!skipOwn && !seen.has(at)) seen.set(at, seen.size);
      lines.push(`${path} ${skipOwn ? '' : seen.get(at)} ${JSON.stringify(node)}`);
      return;
    }
    lines.push(`${path}/`);
    for (const name of Object.keys(node.folder).toSorted()) if (isDrawn(path, name)) walk(node.folder[name]!, `${path}/${name}`);
  };
  walk(0, '');
  return lines.join('\n');
}

function build(files: Files | null): Disk {
  const disk: Disk = [{ folder: {} }];
  if (files === null) return disk;
  steps.mkdir(disk, PLACE);
  for (const [name, text] of Object.entries(files)) {
    const parts = name.split('/');
    for (let depth = 1; depth < parts.length; depth++) {
      const path = `${PLACE}/${parts.slice(0, depth).join('/')}`;
      if (!steps.exists(disk, path)) steps.mkdir(disk, path);
    }
    if (name.endsWith('/')) continue;
    const [folder, last] = parent(disk, `${PLACE}/${name}`);
    folder[last] = disk.push(text.startsWith('->') ? { link: text.slice(2) } : { text }) - 1;
  }
  return disk;
}

/** What was done up to here, the last step first. */
type Way = { step: string; before: Way } | null;
const told = (way: Way): string => {
  const all: string[] = [];
  for (let at = way; at; at = at.before) all.push(at.step);
  return all.toReversed().join('\n');
};

export interface Found {
  states: number;
  ends: number;
  /** How often the last `init` of all found a store, and how often it had to make one. */
  thirdFound: number;
  thirdMade: number;
  /** The most steps that one process took. */
  longest: number;
}

const WHOLE = ['/.gitignore {"text":"*\\n","mode":438}', '/HEAD {"text":"ref: refs/heads/main\\n"}', `/config {"text":${JSON.stringify(CONFIG)}}`, '/events.jsonl {"text":"","mode":438}', '/objects/', '/objects/info/', '/objects/pack/', '/refs/', '/refs/heads/', '/refs/tags/', '/rules.json {"text":"{\\n  \\"rules\\": []\\n}\\n","mode":384}'];
const storeOf = (disk: Disk): string => {
  try {
    return steps.read(disk, `${PLACE}/store.json`);
  } catch {
    return '';
  }
};
/** The pieces that are not whole. The mode is only looked at when an `init` of today wrote the file. */
function broken(disk: Disk): string[] {
  const lines = draw(disk, true).split('\n').map((line) => line.replace('/store/', '/').replace('  {', ' {'));
  const plain = (line: string): string => line.replace(/,"mode":\d+/, '');
  return WHOLE.filter((line) => !lines.some((one) => plain(one) === plain(line)));
}

/**
 * Every order of `count` processes that make a store in the same folder. With `kills` each of them can be killed before
 * each of its steps, and its git goes on or does not. At every end one more `init` comes, alone.
 */
export async function everyOrder({ files, links = true, count = 2, kills = true }: { files: Files | null; links?: boolean; count?: number; kills?: boolean }): Promise<Found> {
  hardLinks = links;
  const undo = withModel();
  // Most of the time would go into saying where each error comes from.
  const depth = Error.stackTraceLimit;
  Error.stackTraceLimit = 0;
  const found: Found = { states: 0, ends: 0, thirdFound: 0, thirdMade: 0, longest: 0 };
  try {
    const seen = new Set<string>();
    const thirds = new Set<string>();
    const names = ['a', 'b', 'c', 'd'].slice(0, count);
    const first: State = { disk: build(files), all: names.map((name) => ({ name, program: { does: 'init' }, answers: [], since: 0, own: '', next: 'begin' })) };
    const open: [State, Way][] = [[first, null]];
    const check = (good: boolean, what: string, path: Way, disk: Disk): void => {
      if (!good) throw new Error(`${what}\n${told(path)}\n\n${draw(disk, false)}`);
    };
    for (let now = open.pop(); now; now = open.pop()) {
      const [{ disk, all }, path] = now;
      const ids: string[] = [];
      const each = all.map(({ answers, since, own, end, next, program }) => JSON.stringify([own, end ? [] : answers.slice(since).map(({ gives, throws }) => throws ?? (typeof gives === 'number' ? 0 : gives)), end, end ? '' : next.replace(/^write \d+/, 'write'), program]));
      const key = crypto.hash('sha1', [draw(disk, false, all.filter(({ end }) => !end).map(({ own }) => own).filter(Boolean)), ...each.toSorted((one, two) => (one.slice(40) < two.slice(40) ? -1 : 1))].join('\n').replace(/[a-f]0000000-0000-4000-8000-\d{12}/g, (id) => `#${ids.includes(id) ? ids.indexOf(id) : ids.push(id) - 1}`), 'base64');
      if (seen.has(key)) continue;
      seen.add(key);
      found.states++;
      const going = all.filter(({ end }) => end === undefined);
      for (const process of going) {
        const others = all.filter((one) => one !== process);
        const [after, moved] = await goOn(disk, process);
        const way: Way = { before: path, step: `${process.name}: ${process.program.does} ${process.answers.length} ${moved.answers.at(-1) === undefined ? '' : JSON.stringify(moved.answers.at(-1))} then ${moved.next || JSON.stringify(moved.end)}` };
        found.longest = Math.max(found.longest, moved.answers.length);
        const [store, storeAfter] = [storeOf(disk), storeOf(after)];
        // 1. What is there when the store is made is whole.
        if (store === '' && storeAfter !== '') check(broken(after).length === 0, `Not whole: ${broken(after).join(', ')}`, way, after);
        // 2. Once it is made, nobody but its maker changes anything in it.
        const mine = storeAfter.includes(`"id":"${process.name}0`);
        if (store !== '' && !mine) check(draw(disk, true) === draw(after, true), 'A made store was changed by another.', way, after);
        if (store !== '') check(store === storeAfter, 'The store got another id.', way, after);
        // 3. Whoever hears that they made it has the id that stands in it.
        const id = madeIt(moved);
        if (id !== undefined) check(storeAfter.includes(`"id":"${id}"`), 'The answer is not the id of the store.', way, after);
        if (moved.end && typeof moved.end === 'object' && 'says' in moved.end && moved.program.does === 'init') {
          check(moved.end.says === 'There is a store already.' && storeAfter !== '', `Wrong words: ${moved.end.says}`, way, after);
        }
        open.push([{ disk: after, all: [...others, moved].toSorted((x, y) => (x.name < y.name ? -1 : 1)) }, way]);
        if (!kills || process.program.does === 'git' || process.answers.length === 0) continue;
        const dead: Process = { ...process, end: 'killed' };
        const rest = others.concat(dead);
        const killed: Way = { before: path, step: `${process.name}: killed before ${process.next}` };
        open.push([{ disk, all: rest.toSorted((x, y) => (x.name < y.name ? -1 : 1)) }, killed]);
        // Its git lives on.
        const git = await gitOf(disk, process);
        if (git) open.push([{ disk, all: rest.concat({ name: `${process.name}g`, program: { does: 'git', ...git }, answers: [], since: 0, own: '', next: 'git' }).toSorted((x, y) => (x.name < y.name ? -1 : 1)) }, { before: killed, step: 'its git goes on' }]);
      }
      if (going.length > 0) continue;
      found.ends++;
      const makers = all.filter((one) => madeIt(one) !== undefined);
      const store = storeOf(disk);
      check(makers.length <= 1, 'Two made it.', path, disk);
      const kill = all.some(({ end }) => end === 'killed');
      if (!kill) check(makers.length === 1, 'Nobody made it.', path, disk);
      const place = disk[find(disk, PLACE) ?? -1];
      const left = Object.keys(isFolder(place) ? place.folder : {}).filter((name) => !/^(?:\.gitignore|HEAD|config|events\.jsonl|objects|refs|rules\.json|store\.json)$/.test(name));
      if (!kill) check(left.length === 0, `Left over: ${left.join(', ')}`, path, disk);
      // The last one of all. The answers of the others say nothing to it.
      const drawn = draw(disk, false);
      if (thirds.has(drawn)) continue;
      thirds.add(drawn);
      let last: [Disk, Process] = [disk, { name: 'f', program: { does: 'init', alone: true }, answers: [], since: 0, own: '', next: 'begin' }];
      while (last[1].end === undefined) last = await goOn(last[0], last[1]);
      const [after, third] = last;
      if (store !== '') {
        found.thirdFound++;
        check(JSON.stringify(third.end) === '{"says":"There is a store already."}' && draw(disk, false) === draw(after, false), 'The third did not hear that there is a store.', path, after);
      } else {
        found.thirdMade++;
        const lines = draw(after, true).split('\n').length;
        check(madeIt(third) !== undefined && broken(after).length === 0, `The third could not make one: ${JSON.stringify(third.end)} ${broken(after).join()}`, path, after);
        // The place, its parent and store.json beside the pieces.
        check(lines === WHOLE.length + 3, 'The third left something over.', path, after);
      }
    }
    return found;
  } finally {
    Error.stackTraceLimit = depth;
    undo();
  }
}

/** Where the git of a process stands, if the process waits for it. */
async function gitOf(disk: Disk, process: Process): Promise<{ dir: string; from: number } | null> {
  limit = process.answers.length;
  gitAt = null;
  turn = { disk: copy(disk), answers: [...process.answers], at: 0, next: '', name: process.name, made: 0, since: 0, own: false, id: '' };
  await initStore(PLACE).catch(() => undefined);
  turn = null;
  return gitAt;
}
