export interface Step {
  id: string;
  parents: string[];
}
/** One request: these checkpoints, and the line moves from the one end to the other. */
export interface Request {
  line: string;
  from: string | null;
  to: string;
  ids: string[];
}
export interface Wanted {
  line: string;
  /** Where the line ends at the server. */
  from: string | null;
  to: string;
  /** All that the server lacks up to `to`, parents before their children. */
  lacking: Step[];
  /** How many bytes a checkpoint takes in a request. */
  size(id: string): number;
  most: { count: number; bytes: number };
  /** Whether a checkpoint that the server has already is `end`, or comes after it. */
  after(id: string, end: string): Promise<boolean>;
  /** Where another line ends at the server, or null when it has none of this name. */
  endOf(line: string): string | null;
}
export interface Plan {
  requests: Request[];
  /** A checkpoint that fits into no request. The requests bring everything before it, and nothing after it can go. */
  stuck: string | null;
}

/**
 * Cuts what the server lacks into requests, so that in each one the new end of the line comes after the old one and
 * every parent is there or stands before its child.
 *
 * The line goes from end to end along one chain of checkpoints. What a merge brought in from the side goes in the
 * request of that merge. When it does not fit there, it cannot go on this line, because its checkpoints do not come
 * after the end of it. Then it goes first, on a line of its own, and the merge follows alone.
 */
export async function planRequests(wanted: Wanted): Promise<Plan> {
  const { lacking, size, most, after, endOf } = wanted;
  const place = new Map(lacking.map(({ id }, index) => [id, index]));
  const parentsOf = (id: string): string[] => lacking[place.get(id)!]!.parents;
  const done = new Set<string>();
  const requests: Request[] = [];
  let stuck: string | null = null;

  /** What has to go before `id` or with it, parents first. */
  function closure(id: string): string[] {
    const found = new Set<string>();
    const open = [id];
    for (let next = open.pop(); next !== undefined; next = open.pop()) {
      if (found.has(next) || done.has(next) || !place.has(next)) continue;
      found.add(next);
      open.push(...parentsOf(next));
    }
    return [...found].sort((a, b) => place.get(a)! - place.get(b)!);
  }

  const fits = (ids: string[]): boolean => ids.length <= most.count && ids.reduce((sum, id) => sum + size(id), 0) <= most.bytes;

  /** The checkpoints between the two ends, one built on the other. Empty when `to` does not come after `from`. */
  async function chainOf(from: string | null, to: string): Promise<string[]> {
    const comes = new Set<string>();
    const looked = new Map<string, boolean>();
    for (const { id, parents } of lacking) {
      for (const parent of from === null ? [] : parents) {
        if (!place.has(parent) && !looked.has(parent)) looked.set(parent, parent === from || (await after(parent, from!)));
        if (comes.has(parent) || looked.get(parent)) comes.add(id);
      }
      if (from === null) comes.add(id);
    }
    const chain: string[] = [];
    for (let at: string | undefined = comes.has(to) ? to : undefined; at !== undefined; at = parentsOf(at).find((parent) => comes.has(parent))) chain.push(at);
    return chain.reverse();
  }

  async function lineFor(line: string, side: string): Promise<{ line: string; from: string | null }> {
    for (let count = 1; ; count++) {
      const name = sideName(line, side, count);
      const from = endOf(name);
      if (from === null || (await chainOf(from, side)).length > 0) return { line: name, from };
    }
  }

  async function go(line: string, from: string | null, to: string): Promise<void> {
    let end = from;
    let waiting: string[] = [];
    const send = (next: string): void => {
      requests.push({ line, from: end, to: next, ids: waiting });
      end = next;
      waiting = [];
    };
    let last = from;
    for (const id of await chainOf(from, to)) {
      let ids = closure(id);
      if (waiting.length > 0 && !fits([...waiting, ...ids])) send(last!);
      for (const side of parentsOf(id)) {
        if (fits([...waiting, ...ids])) break;
        if (!place.has(side) || done.has(side)) continue;
        const own = await lineFor(line, side);
        await go(own.line, own.from, side);
        if (stuck !== null) return;
        ids = closure(id);
      }
      // All sides are gone by now and so is what waited, so it is this one alone.
      if (!fits([...waiting, ...ids])) {
        stuck = id;
        return;
      }
      ids.forEach((one) => done.add(one));
      waiting.push(...ids);
      last = id;
    }
    if (end !== to || waiting.length > 0) send(to);
  }

  await go(wanted.line, wanted.from, wanted.to);
  return { requests, stuck };
}

const NAME_LETTERS = 100;
const NAME_OF_SIDE = 10;

/** The same side gets the same name each time, so that a push that was cut off finds its line again. */
export function sideName(line: string, side: string, count = 1): string {
  const end = `side-${side.slice(0, NAME_OF_SIDE)}${count > 1 ? `-${count}` : ''}`;
  const name = `${line}.${end}`;
  return name.length <= NAME_LETTERS ? name : end;
}

/** Whether a side of this line went there, all of it: then its name says where it ends. A side can have sides of its own. */
export function isSideOf(line: string, name: string, end: string): boolean {
  const start = sideName(line, end).slice(0, -NAME_OF_SIDE);
  return name.startsWith(start) && /side-([0-9a-f]{10})(?:-\d+)?$/.exec(name)?.[1] === end.slice(0, NAME_OF_SIDE);
}
