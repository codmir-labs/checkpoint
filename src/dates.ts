import { envelopeFault } from './form/check.ts';
import { readEnvelope, shownItem } from './form/read.ts';
import { storedFault } from './form/schema.ts';
import { NEWEST_FORMAT, type Envelope, type Item } from './form/types.ts';
import { readMany } from './git/objects.ts';
import { git, readRows } from './git/run.ts';
import type { Store } from './git/store.ts';
import { endOf } from './times.ts';
import { linesOf, remember } from './walk.ts';

/** An open item with a date, as one checkpoint has it. */
export interface Dated {
  item: Item & { due: string };
  /** The first moment at which it is late. */
  end: number;
}
export interface Step {
  id: string;
  envelope: Envelope;
  recorded: number;
  dated: Map<string, Dated>;
  /** The branches on its way over the first parents, in the order in which they begin. */
  way: string[];
  /** From when on another checkpoint speaks for its branch. Infinity as long as there is none. */
  until: number;
  /** From when on anything at all is built on it. */
  child: number;
}
type Commit = { id: string; parents: string[] };

const PORTION = 500;

/** The dates of a history, checkpoint by checkpoint. It keeps what it has read, so that a second look reads only what is new. */
export class Dates {
  readonly steps = new Map<string, Step>();
  readonly #store: Store;
  readonly #seen = new Set<string>();
  #tips = '';
  // Most lines stand in many checkpoints.
  readonly #read = remember((line) => itemIn(line), 10_000);

  readonly #portion: number;

  /** `portion` is only for tests. */
  constructor(store: Store, portion = PORTION) {
    this.#store = store;
    this.#portion = portion;
  }

  /**
   * How long a checkpoint speaks for its branch. `here` are the ends of the branches of the store. One that no other
   * follows goes on only when its branch ends there. Otherwise its branch is not here, or not that far, and only a side
   * brought it: then whatever is built on it ends it. This is asked at each look, because a branch can move without a new
   * checkpoint.
   */
  static untilOf({ id, envelope, until, child }: Step, here: Map<string, string>): number {
    return until < Infinity || here.get(envelope.branch) === id ? until : child;
  }

  /** Reads up to these checkpoints. */
  async readTo(tips: string[]): Promise<this> {
    if (tips.length === 0 || tips.join() === this.#tips) return this;
    const known = this.#tips === '' ? [] : this.#tips.split(',').map((id) => `^${id}`);
    const out = await git(this.#store.dir, ['log', '-z', '--topo-order', '--reverse', '--format=tformat:%H%x00%P', '--stdin', '--'], linesOf([...tips, ...known]));
    const commits = readRows(out, 2).map(([id, parents]): Commit => ({ id: id!, parents: parents!.split(' ').filter(Boolean) })).filter(({ id }) => !this.#seen.has(id));
    for (let at = 0; at < commits.length; at += this.#portion) await this.#take(commits.slice(at, at + this.#portion));
    this.#tips = tips.join();
    return this;
  }

  /** The items are read only where the form says that there can be a date, so a history without one costs little. */
  async #take(commits: Commit[]): Promise<void> {
    const envelopes: (Envelope | null)[] = [];
    for await (const blob of readMany(this.#store, commits.map(({ id }) => `${id}:checkpoint.json`))) envelopes.push(envelopeIn(blob?.text));
    const newer = commits.filter((_, index) => envelopes[index]?.format === NEWEST_FORMAT);
    const dated = new Map<string, Step['dated']>();
    for await (const blob of readMany(this.#store, newer.map(({ id }) => `${id}:items.jsonl`))) dated.set(newer[dated.size]!.id, this.#datedIn(blob?.text ?? ''));
    for (const [index, commit] of commits.entries()) {
      this.#seen.add(commit.id);
      const envelope = envelopes[index];
      // What cannot be read has no date here. `verify` names it.
      if (!envelope) continue;
      const step: Step = { id: commit.id, envelope, recorded: Date.parse(envelope.recorded), dated: dated.get(commit.id) ?? new Map(), way: this.#wayOf(commit, envelope), until: Infinity, child: Infinity };
      this.#follow(commit, step);
      this.steps.set(commit.id, step);
    }
  }

  #datedIn(text: string): Step['dated'] {
    const dated: Step['dated'] = new Map();
    for (const line of text.split('\n')) {
      const item = line.includes(',"due":"') ? this.#read(line) : null;
      if (item) dated.set(item.id, { item, end: endOf(item.due) });
    }
    return dated;
  }

  #wayOf({ parents }: Commit, { branch }: Envelope): string[] {
    const way = this.steps.get(parents[0] ?? '')?.way ?? [];
    return way.includes(branch) ? way : [...way, branch];
  }

  /**
   * The next one of the same branch speaks for it from then on, and so does a merge that took it in. A branch that only
   * begins there does not, nor does one that began there and takes it in to be up to date.
   */
  #follow({ parents }: Commit, next: Step): void {
    const startedFrom = next.way.slice(0, next.way.indexOf(next.envelope.branch));
    for (const [index, parent] of parents.entries()) {
      const step = this.steps.get(parent);
      if (!step) continue;
      step.child = Math.min(step.child, next.recorded);
      if (index > 0 ? !startedFrom.includes(step.envelope.branch) : step.envelope.branch === next.envelope.branch) step.until = Math.min(step.until, next.recorded);
    }
  }
}

function envelopeIn(text: string | undefined): Envelope | null {
  try {
    const envelope = readEnvelope(text ?? '');
    return storedFault(envelopeFault, envelope) ? null : envelope;
  } catch {
    return null;
  }
}

/** Only what is open can be late. */
function itemIn(line: string): Dated['item'] | null {
  try {
    const item = shownItem(line);
    return item.due !== undefined && item.status === 'open' ? { ...item, due: item.due } : null;
  } catch {
    return null;
  }
}
