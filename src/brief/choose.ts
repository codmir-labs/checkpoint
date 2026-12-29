/** One group of a brief: what its heading and each of its items cost in words, the item that should stay longest first. */
export interface Offer {
  /** How many of a hundred words are for this group. */
  share: number;
  heading: number;
  costs: number[];
}

const sum = (numbers: number[]): number => numbers.reduce((all, one) => all + one, 0);

/**
 * Says of each item whether it stands in the brief. `groups` begins with the most important one. Each group gets one
 * item first, then its share, and what a group does not need goes to the others in their order.
 */
export function choose(groups: Offer[], room: number): boolean[][] {
  const kept = groups.map(({ costs }) => costs.map(() => false));
  const used = groups.map(() => 0);
  let left = room;
  const price = (group: number, index: number): number => groups[group]!.costs[index]! + (used[group] === 0 ? groups[group]!.heading : 0);
  const take = (group: number, index: number): void => {
    const cost = price(group, index);
    used[group]! += cost;
    left -= cost;
    kept[group]![index] = true;
  };

  // A long first item must not push out a whole group: then a shorter one stands for its group.
  const least = groups.map(({ heading, costs }) => (costs.length === 0 ? 0 : heading + Math.min(...costs)));
  let served = groups.length;
  while (served > 0 && sum(least.slice(0, served)) > room) served--;
  for (let group = 0; group < served; group++) {
    const forOthers = sum(least.slice(group + 1, served));
    const index = groups[group]!.costs.findIndex((_, at) => price(group, at) <= left - forOthers);
    if (index >= 0) take(group, index);
  }

  /** Goes down the list and stops at the first item that does not fit, so that a group never prefers what is short. */
  const fill = (group: number, limit: number): void => {
    for (let index = 0; index < kept[group]!.length; index++) {
      if (kept[group]![index]) continue;
      const cost = price(group, index);
      if (cost > left || used[group]! + cost > limit) return;
      take(group, index);
    }
  };
  groups.forEach(({ share }, group) => fill(group, Math.floor((room * share) / 100)));
  groups.forEach((_, group) => fill(group, Infinity));
  return kept;
}

/** The first id of a group brings its line along: a dash and the name. */
const LINE = 2;

export const costOfNames = (groups: [string, string[]][]): number => sum(groups.map(([, ids]) => (ids.length === 0 ? 0 : ids.length + LINE)));

/** Of the ids that fell away as many as `room` words allow: each group gives one in turn, so that none is without a name. */
export function nameSome<Name extends string>(groups: [Name, string[]][], room: number): Partial<Record<Name, string[]>> {
  const named: Partial<Record<Name, string[]>> = {};
  const longest = Math.max(0, ...groups.map(([, ids]) => ids.length));
  let left = room;
  for (let turn = 0; turn < longest; turn++) {
    for (const [name, ids] of groups) {
      if (turn >= ids.length) continue;
      const cost = turn === 0 ? 1 + LINE : 1;
      if (cost > left) return named;
      left -= cost;
      (named[name] ??= []).push(ids[turn]!);
    }
  }
  return named;
}
