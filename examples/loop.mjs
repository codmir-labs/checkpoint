// A loop that keeps its goal, measures, asks and learns: node examples/loop.mjs [folder] [--says no] [--rounds 2]
// When the folder has a memory already, it goes on from there.
// Needs `npm run build` first. The shop, Ingrid and the numbers are made up.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { bitrate, branches, initStore, openStore, save, seen, show, unread } from '../dist/index.js';

const { values, positionals } = parseArgs({ allowPositionals: true, options: { says: { type: 'string', default: 'yes' }, rounds: { type: 'string', default: '20' } } });
const folder = positionals[0] ?? 'examples/loop-store';

// The work. In a real loop an agent and a real measurement stand here.
const GOAL = 'goal:light-start-page';
const LIMIT = 500;
const page = { map: 240, fonts: 180, pictures: 610 };
const weigh = () => page.map + page.fonts + page.pictures;
const ideas = [
  { id: 'map-later', text: 'Load the map only when somebody scrolls to it', work: () => { page.map = 20; } },
  { id: 'one-font-file', text: 'Put the three fonts into one file', work: () => { page.fonts = 210; } },
  { id: 'fonts-from-outside', text: 'Take the fonts from another server', work: () => { page.fonts = 0; throw new Error('The server does not answer.'); } },
  { id: 'smaller-pictures', text: 'Send smaller pictures', work: () => { page.pictures = 260; }, ask: 'Smaller pictures are a little less sharp. Is that all right?' },
];

/** What the loop finds and what a person says goes into the same memory, each under its own name. The picture says where the work stands. */
const keep = (store, name, title, items) => {
  const parts = Object.entries(page).map(([part, weight]) => `${part} ${weight}`).join(', ');
  return save(store, { envelope: { title, agent: { name } }, state: `The start page weighs ${weigh()} KB: ${parts}. At most ${LIMIT} are wanted.`, items }, { changes: true });
};

/** After a stop the work can be further than the memory, so it goes back to the last checkpoint. With real work that is your last commit. */
async function bringBack(store) {
  const { state } = await show(store);
  for (const [, part, weight] of state.matchAll(/(\w+) (\d+)(?=[,.])/g)) page[part] = Number(weight);
}

/** Plays the person. In a real loop this comes back only when you have answered, and an answer is always a decision, also a no. */
async function ingrid(store) {
  const { items } = await show(store);
  const { checkpoints } = await unread(store);
  console.log(`   Ingrid reads ${checkpoints.length} checkpoints.`);
  for (const { id } of items.filter(({ kind, status }) => kind === 'question' && status === 'open')) {
    const idea = id.replace('question:', '');
    const answer = values.says === 'yes'
      ? { id: `decision:${idea}`, text: 'The pictures may be a little less sharp.', quote: 'Yes. On a phone nobody sees that.', reason: 'It cannot be seen on a phone.' }
      : { id: `decision:not-${idea}`, text: 'The pictures stay as sharp as they are.', quote: 'No. The teas have to look good.', reason: 'People choose a tea by its picture.' };
    await keep(store, 'ingrid', 'Ingrid answers', [{ id, status: 'done' }, { ...answer, who: 'Ingrid', sure: 'said' }]);
    console.log(`   Ingrid: "${answer.quote}"`);
  }
  // Up to the last one that was read. Another may have come in the meantime.
  if (checkpoints.length > 0) await seen(store, checkpoints.at(-1).id);
}

/** One round. It says how the loop stands: 'on', 'reached' or 'stuck'. */
async function round(store) {
  // 1. Why, and is it reached? The goal is read anew each time, so that the last round has the same one as the first.
  const { items } = await show(store);
  const has = (id) => items.some((item) => item.id === id);
  const goal = items.find(({ id, status }) => id === GOAL && status === 'open');
  if (goal && weigh() <= LIMIT) await keep(store, 'loop', 'The goal is reached', [{ id: goal.id, status: 'done' }]);
  if (!goal || weigh() <= LIMIT) {
    console.log(goal ? `The goal is reached: ${weigh()} KB.` : 'No goal is open, so there is nothing to do.');
    return 'reached';
  }

  // 2. Is the person near enough?
  const { wait, minutes, ahead } = await bitrate(store);
  if (wait) {
    console.log(`I wait. Unread: ${minutes} min, allowed: ${ahead} min.`);
    await ingrid(store);
    return 'on';
  }

  // 3. What is known? A lesson says that an idea was tried, a decision that it is allowed or not.
  const left = ideas.filter(({ id }) => !has(`lesson:${id}`) && !has(`decision:not-${id}`));
  const toAsk = left.find(({ id, ask }) => ask && !has(`question:${id}`) && !has(`decision:${id}`));
  if (toAsk) {
    await keep(store, 'loop', 'The loop has a question', [{ id: `question:${toAsk.id}`, text: toAsk.ask, who: 'loop' }]);
    console.log(`I ask, and go on with what does not need the answer: ${toAsk.ask}`);
    return 'on';
  }
  const idea = left.find(({ id, ask }) => !ask || has(`decision:${id}`));
  if (!idea && left.length > 0) {
    console.log('I wait. Nothing is left that does not need an answer.');
    await ingrid(store);
    return 'on';
  }
  if (!idea) {
    console.log(`I have no idea left, and the goal is not reached: ${weigh()} KB.`);
    return 'stuck';
  }

  // 4. Do it, and measure before and after. What failed or made it worse is undone.
  const [old, before] = [{ ...page }, weigh()];
  let [better, learned, reason] = [false, '', 'It was measured before and after.'];
  try {
    idea.work();
    better = weigh() < before;
    learned = `${before} KB became ${weigh()}${better ? '.' : ', so it was undone.'}`;
  } catch (error) {
    [learned, reason] = ['it failed, so it was undone.', error.message];
  }
  if (!better) Object.assign(page, old);

  // 5. Say what came out, also when it did not work.
  const lesson = { id: `lesson:${idea.id}`, text: `${idea.text}: ${learned}`, who: 'loop', reason, sure: 'done' };
  await keep(store, 'loop', `${better ? 'Lighter' : 'Undone'}: ${idea.text}`, [lesson]);
  console.log(lesson.text);
  return 'on';
}

async function begin(store) {
  const goal = { id: GOAL, text: `The start page weighs at most ${LIMIT} KB.`, who: 'Ingrid', quote: 'On the train the shop takes forever.', reason: 'Many customers order on their way home.', sure: 'said' };
  await keep(store, 'ingrid', 'Ingrid wants a lighter start page', [goal]);
  console.log(`Ingrid: "${goal.quote}" ${goal.text} Now it weighs ${weigh()}.`);
}

async function goOn(store) {
  const { items } = await show(store);
  if (!items.some(({ id }) => id === GOAL)) throw new Error(`${folder} holds the memory of other work. This example needs a folder of its own.`);
  await bringBack(store);
  console.log(`I go on from the last checkpoint: ${weigh()} KB.`);
}

try {
  const rounds = Number(values.rounds);
  if (!Number.isInteger(rounds) || rounds < 1) throw new Error('--rounds needs a whole number.');
  // The last run can have been stopped between any two steps. So the start looks what is there, and does what is missing.
  const store = existsSync(join(folder, 'store.json')) ? openStore(folder) : await initStore(folder);
  await ((await branches(store)).length === 0 ? begin(store) : goOn(store));
  if ((await bitrate(store)).ahead === null) await bitrate(store, { ahead: 1 });
  let now = 'on';
  for (let left = rounds; left > 0 && now === 'on'; left--) now = await round(store);
  if (now === 'on') console.log(`I stop after ${rounds} round${rounds === 1 ? '' : 's'}, as I was told: ${weigh()} KB.`);
  process.exitCode = now === 'reached' ? 0 : 1;
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
