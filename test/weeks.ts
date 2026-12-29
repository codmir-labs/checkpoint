import type { Draft, DraftItem, Kind } from '../src/index.ts';

// A made-up memory that grows as a real one does: five checkpoints a day, about 30 new items a day that stay.

const WORDS = (
  'basket order mail payment shipping page shop customer price list card bank tea label parcel stock invoice server test list form ' +
  'button address number refund week morning table picture password provider account link search photo filter letter box scale code'
).split(' ');
const VERBS = 'shows keeps needs sends checks holds counts opens closes prints loads moves waits asks reads writes'.split(' ');
const PLACES = 'after the first step|before each release|in the test shop|on small screens|for orders from abroad|when the server is slow|at the end of the day|without a second question|in both languages|for all old orders'.split('|');

/** Numbers that look thrown and are the same each time. */
function dice(seed: number): (below: number) => number {
  let state = seed * 7919 + 17;
  return (below) => {
    state = (state * 48271) % 2147483647;
    return state % below;
  };
}

function sentence(roll: (below: number) => number): string {
  const word = (): string => WORDS[roll(WORDS.length)]!;
  return `The ${word()} ${word()} ${VERBS[roll(VERBS.length)]} the ${word()} and the ${word()} ${PLACES[roll(PLACES.length)]}.`;
}

const START = Date.UTC(2026, 2, 2, 9);
export const PER_DAY = 5;
/** The end of checkpoint `n`: every two hours from nine on, five times a day. */
export const timeOf = (n: number): string => new Date(START + Math.floor(n / PER_DAY) * 86_400_000 + (n % PER_DAY) * 7_200_000).toISOString().replace('.000Z', 'Z');

/** The drafts of so many days, each with what is new and changed. */
export function weeks(days: number): Draft[] {
  // The ids by kind, checkpoint and letter, so that a later draft can speak of an earlier item.
  const given = new Map<string, string>();
  return Array.from({ length: days * PER_DAY }, (_, n) => {
    const roll = dice(n + 1);
    const items: DraftItem[] = [];
    const add = (kind: Kind, letter: string, more: Partial<DraftItem> = {}): void => {
      const number = roll(900) + 100;
      const id = `${kind}:${WORDS[roll(WORDS.length)]}-${WORDS[roll(WORDS.length)]}-${n}-${letter}`;
      given.set(`${kind} ${n} ${letter}`, id);
      items.push({
        id,
        text: `${sentence(roll)} ${sentence(roll)}`,
        who: 'builder',
        sure: roll(3) === 0 ? 'inferred' : 'done',
        source: [`turn-${n * 40 + roll(40)}`],
        reason: `${sentence(roll)} It was measured with ${number} orders.`,
        ...more,
      });
    };
    const own = (said: string): Partial<DraftItem> => ({ who: n % 2 === 0 ? 'Ingrid' : 'Osman', quote: `${said} Number ${n}, and no other way please.`, sure: 'said' });
    const change = (kind: Kind, from: number, letter: string, more: Partial<DraftItem>): void => {
      const id = given.get(`${kind} ${from} ${letter}`);
      if (id) items.push({ id, ...more });
    };

    if (n % 35 === 0) add('goal', 'a', own('The shop has to stand by spring.'));
    add('decision', 'a', n % 5 === 0 ? own('Do it like this.') : {});
    add('decision', 'b');
    if (n % 5 === 4) add('decision', 'c', { supersedes: [given.get(`decision ${n - 4} b`)!] });
    add('fact', 'a');
    add('fact', 'b');
    add('lesson', 'a');
    add('task', 'a');
    add('task', 'b');
    if (n % 2 === 0) add('question', 'a');
    if (n % 4 === 0) add('rule', 'a', n % 8 === 0 ? own('Always ask me first.') : {});

    change('task', n - 3, 'a', { status: 'done', text: `It is in use. ${sentence(roll)}` });
    if (n % 3 !== 0) change('task', n - 8, 'b', { status: 'done' });
    if (n % 4 === 0) change('question', n - 12, 'a', { status: 'done', reason: `Osman said how it is. ${sentence(roll)}` });
    if (n % 5 === 2) change('fact', n - 21, 'a', { text: `${sentence(roll)} Before it was otherwise.` });
    if (n % 5 === 3) change('decision', n - 32, 'a', { reason: `${sentence(roll)} That came out later.` });
    if (n % 10 === 6) change('fact', n - 5, 'b', { status: 'taken_back', reason: `It was measured wrongly. ${sentence(roll)}` });

    const paragraph = (count: number): string => Array.from({ length: count }, () => sentence(roll)).join(' ');
    const state = `## Where it stands\n\n${paragraph(9)}\n\n## Next\n\n${paragraph(3)}\n\n## Waits for\n\n${paragraph(2)}\n\n## Watch out\n\n${paragraph(3)}`;
    const recorded = timeOf(n);
    return { envelope: { title: `Stretch ${n} of the shop`, agent: { name: 'builder', model: 'model-a' }, happened: { from: new Date(Date.parse(recorded) - 7_200_000).toISOString().replace('.000Z', 'Z'), to: recorded }, recorded }, state, items };
  });
}
