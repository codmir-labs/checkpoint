import { CheckpointError } from '../errors.ts';
import { branchTip, checkBranch, comesAfter, moveBranch, notMoved } from '../git/refs.ts';
import { gitText } from '../git/run.ts';
import type { Store } from '../git/store.ts';
import { nameOfEnd } from './ends.ts';
import { fetchFrom, stoppable, type Fetched, type FetchOptions } from './fetch.ts';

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

/** Fetches, and moves the own branch when nothing is lost by it. */
export const pull = (store: Store, options: PullOptions = {}): Promise<Pulled> => stoppable(options.signal, () => fetchAndMove(store, options));

async function fetchAndMove(store: Store, options: PullOptions): Promise<Pulled> {
  const branch = options.branch ?? 'main';
  checkBranch(branch);
  const fetched = await fetchFrom(store, { ...options, line: branch });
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
