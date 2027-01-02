import { CheckpointError } from '../errors.ts';
import { branchTip, checkBranch, comesAfter, moveBranch, notMoved } from '../git/refs.ts';
import { gitText } from '../git/run.ts';
import type { Store } from '../git/store.ts';
import { nameOfEnd } from './ends.ts';
import { fetchLines, stoppable, type Fetched, type FetchOptions } from './fetch.ts';

export interface PullOptions extends FetchOptions {
  /** Default: main. */
  branch?: string;
}
export interface Pulled {
  /** `apart`: both sides went on, and the branch stays where it is until `merge` takes `other` in. */
  result: 'moved' | 'nothing new' | 'ahead' | 'apart' | 'no such line' | 'incomplete' | 'refused';
  branch: string;
  /** Where the branch stands now, or null when there is none. */
  checkpoint: string | null;
  /** How many checkpoints came onto the branch, or would come with a merge. */
  new_here: number;
  /** How many the server does not have. */
  only_here: number;
  /** The name of the server's end, for `merge`, `log` and `diff`. */
  other: string;
  fetched: Fetched;
}

const TRIES = 6;

/** The call ended after the line that it was made for had come and its branch had moved as far as it can. Only other lines are missing. */
export class PulledInPart extends CheckpointError {
  /** What `pull` would have given back. `fetched` has only that line. */
  readonly pulled: Pulled;
  constructor(pulled: Pulled, { code, message }: CheckpointError) {
    super(code, `${message} ${sayPart(pulled)}`);
    this.pulled = pulled;
  }
}
/** What came and what did not, in one sentence. */
function sayPart({ result, branch, other, fetched: { remote } }: Pulled): string {
  const came = result === 'moved' ? `${branch} has moved already` : result === 'apart' ? `What is new on ${branch} is here as ${other}` : `There is nothing new for ${branch}`;
  return `${came}, and the other lines of ${remote} did not all come.`;
}

/** Fetches, and moves the own branch when nothing is lost by it. Throws `PulledInPart` when it ends between this branch and the other lines. */
export async function pull(store: Store, options: PullOptions = {}): Promise<Pulled> {
  let first: Pulled | undefined;
  try {
    return await stoppable(options.signal, () => fetchAndMove(store, options, (pulled) => (first = pulled)));
  } catch (error) {
    throw first !== undefined && error instanceof CheckpointError ? new PulledInPart(first, error) : error;
  }
}

async function fetchAndMove(store: Store, options: PullOptions, tell: (pulled: Pulled) => void): Promise<Pulled> {
  const branch = options.branch ?? 'main';
  checkBranch(branch);
  let first: Pulled | undefined;
  // The branch does not wait for the other lines. When it cannot move now, they come all the same, and then it is tried again.
  const fetched = await fetchLines(store, { ...options, line: branch }, async (so) => {
    first = await move(store, branch, so).catch(() => undefined);
    if (first) tell(first);
  });
  return first ? { ...first, fetched } : move(store, branch, fetched);
}

async function move(store: Store, branch: string, fetched: Fetched): Promise<Pulled> {
  const line = fetched.lines.find((one) => one.line === branch);
  const other = nameOfEnd({ remote: fetched.remote, whose: fetched.whose, line: branch });
  for (let tries = 0; ; tries++) {
    const tip = await branchTip(store, branch);
    const say = (result: Pulled['result'], newHere = 0, onlyHere = 0, checkpoint = tip): Pulled => ({ result, branch, checkpoint, new_here: newHere, only_here: onlyHere, other, fetched });
    if (!line) return say('no such line');
    if (line.state === 'incomplete' || line.state === 'refused') return say(line.state);
    const end = line.end!;
    if (tip === end) return say('nothing new');
    const [newHere, onlyHere] = [await count(store, end, tip), tip === null ? 0 : await count(store, tip, end)];
    if (tip !== null && (await comesAfter(store, tip, end))) return say('ahead', 0, onlyHere);
    if (tip !== null && !(await comesAfter(store, end, tip))) return say('apart', newHere, onlyHere);
    // Only from where it was just seen: a save in the meantime is looked at anew.
    const found = await moveBranch(store, branch, end, tip);
    if (found === null) return say('moved', newHere, 0, end);
    if (found.why !== 'moved on' || tries >= TRIES) throw notMoved(found);
  }
}

/** How many checkpoints lead to `to` and not to `from`. */
async function count(store: Store, to: string, from: string | null): Promise<number> {
  const text = await gitText(store.dir, ['rev-list', '--count', to, ...(from === null ? [] : [`^${from}`]), '--']);
  const number = Number(text);
  if (!Number.isSafeInteger(number)) throw new CheckpointError('GIT', 'git could not count the checkpoints.');
  return number;
}
