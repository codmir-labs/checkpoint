import { FILES, objectId, makeChecker, type Commit, type Problem } from '../whole.ts';
import { readMany, readObjects, type Blob } from '../git/objects.ts';
import type { Store } from '../git/store.ts';
import type { Sent } from './wire.ts';

export interface Looked {
  commit: Commit;
  /** The ids of the three files, in the order of `FILES`. */
  blobs: [string, string, string];
}
/**
 * Looks at one checkpoint as it travels. `before` is the `items.jsonl` of its first parent, null when it has none, and
 * undefined when nobody knows it, for example at a server where its text was taken out.
 */
export type LookAtSent = (sent: Sent, before: string | null | undefined) => Looked | Problem;

/** The head as `save` writes it. The name keeps the rule of the form for a line, because `log` and `blame` can show it. */
const HEAD = /^tree ([0-9a-f]{40})\n((?:parent [0-9a-f]{40}\n)*)author [^\u0000-\u001f\u007f-\u009f\u2028-\u202e\u2066-\u2069<>]+ <agent@checkpoint\.invalid> \d+ [+-]\d{4}\ncommitter checkpoint <checkpoint@checkpoint\.invalid> \d+ [+-]\d{4}\n\n([^]*)$/;
/** The form knows the years up to 2999. git refuses a much larger number and one that begins with 0, and then the whole step with it. */
const DATES = /^(?:author|committer) [^\n]*> (?:0|[1-9]\d{0,10}) [+-]\d{4}$/gm;
const blobId = (text: string): string => objectId('blob', Buffer.from(text));

/** The parents as the text of the commit names them, or null when it is none of ours. */
export function readCommit(sent: Pick<Sent, 'id' | 'commit'>): Commit | null {
  const [, tree, parents, message] = HEAD.exec(sent.commit) ?? [];
  // git has no letters for half of a surrogate pair, so this is not the text that the id belongs to.
  if (tree === undefined || !sent.commit.isWellFormed()) return null;
  return { id: sent.id, tree, parents: [...parents!.matchAll(/[0-9a-f]{40}/g)].map(([id]) => id), message: message! };
}

/** What the text of a commit says, or what is wrong with its first lines. `verify` asks this too. */
export function lookAtCommit(sent: Pick<Sent, 'id' | 'commit'>): Commit | Problem {
  const commit = readCommit(sent);
  if (!commit) return { kind: 'form', problem: 'The first lines of its commit are not those of a checkpoint.' };
  if (sent.commit.split('\n\n')[0]!.match(DATES)?.length !== 2) return { kind: 'form', problem: 'Its commit has a date that no checkpoint can have.' };
  return commit;
}

/**
 * The same look on the way out and on the way in, and the same as that of `verify`. The ids are worked out from the
 * texts themselves: the id of a commit covers its tree, and that the three files.
 */
export function makeLook(rules: RegExp[] = []): LookAtSent {
  const check = makeChecker(rules);
  return (sent, before) => {
    if (objectId('commit', Buffer.from(sent.commit)) !== sent.id) return { kind: 'whole', problem: 'Its text and its id do not belong together.' };
    const commit = lookAtCommit(sent);
    if ('problem' in commit) return commit;
    const { 'checkpoint.json': envelope, 'items.jsonl': items, 'state.md': state } = sent.files;
    const blobs: Looked['blobs'] = [blobId(envelope), blobId(items), blobId(state)];
    const [problem] = check(commit, [{ id: blobs[0], text: envelope }, { id: blobs[1], text: items }, { id: blobs[2], text: state }], before);
    return problem ?? { commit, blobs };
  };
}

/** git keeps every byte, and what is no UTF-8 cannot travel as a text. `files` are in the order of `FILES`. */
export function bytesProblem(commit: Blob, files: Blob[]): Problem | null {
  const wrong = [commit, ...files].findIndex(({ utf8 }) => !utf8);
  return wrong === -1 ? null : { kind: 'form', problem: `${['Its commit', ...FILES][wrong]} holds bytes that are no UTF-8.` };
}

const namesOf = (id: string): string[] => [id, ...FILES.map((file) => `${id}:${file}`)];

/** One checkpoint as it travels, out of what the store gives for `namesOf`, or why it cannot. */
function sentOf(id: string, [commit, envelope, items, state]: (Blob | null | undefined)[]): Sent | { problem: string } {
  if (!commit || !envelope || !items || !state) return { problem: 'One of its files is missing.' };
  return bytesProblem(commit, [envelope, items, state]) ?? { id, commit: commit.text, files: { 'checkpoint.json': envelope.text, 'items.jsonl': items.text, 'state.md': state.text } };
}

/** Reads checkpoints out of the store as they travel, or says why one cannot. It keeps all of them, so it is for those of one request. */
export async function loadSent(store: Store, ids: string[]): Promise<(Sent | { problem: string })[]> {
  const found = await readObjects(store, ids.flatMap(namesOf));
  return ids.map((id, index) => sentOf(id, found.slice(index * 4, index * 4 + 4)));
}

/**
 * The same for a whole history: one after the other, each beside the `items.jsonl` of its first parent, or null when it
 * has none or that is missing. Only one checkpoint and one portion of `readMany` are in memory at a time.
 */
export async function* walkSent(store: Store, commits: { id: string; parents: string[] }[]): AsyncGenerator<{ id: string; sent: Sent | { problem: string }; before: string | null }> {
  // Nearly always the parent is the one that was read just before, and then its items are not read again.
  const further = commits.map(({ parents: [parent] }, index) => (parent === undefined || parent === commits[index - 1]?.id ? null : parent));
  const blobs = readMany(store, commits.flatMap(({ id }, index) => [...namesOf(id), ...(further[index] ? [`${further[index]}:items.jsonl`] : [])]));
  const next = async (): Promise<Blob | null> => (await blobs.next()).value ?? null;
  let last: string | null = null;
  for (const [index, { id, parents }] of commits.entries()) {
    const sent = sentOf(id, [await next(), await next(), await next(), await next()]);
    const before = parents.length === 0 ? null : further[index] ? ((await next())?.text ?? null) : last;
    last = 'files' in sent ? sent.files['items.jsonl'] : null;
    yield { id, sent, before };
  }
}
