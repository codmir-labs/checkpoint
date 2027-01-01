// Puts the made-up working day into a new store: node examples/load.mjs [folder]
// Needs `npm run build` first.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { branches, initStore, merge, openStore, readRecord, save, show, startBranch, takeBack } from '../dist/index.js';

const folder = process.argv[2] ?? 'examples/store';
const read = (name) => readFileSync(new URL(name, import.meta.url), 'utf8');
const { steps } = JSON.parse(read('./working-day.json'));
const rows = readRecord(read('./own-computer/record.jsonl'));

/** The rows of the turns that a step of the day names. */
const recordOf = ([first, last]) => rows.filter(({ source }) => first <= Number(source.slice('turn-'.length)) && Number(source.slice('turn-'.length)) <= last);

async function refuseOldStore() {
  if (!existsSync(join(folder, 'store.json'))) return;
  try {
    // The form of the checkpoints can be older than that of the store around them.
    const store = openStore(folder);
    if ((await branches(store)).length > 0) await show(store);
  } catch {
    throw new Error(`In ${folder} is a store of another version. Remove the folder and run this again.`);
  }
  throw new Error(`In ${folder} is a store already. Remove the folder to have the day made anew.`);
}

try {
  await refuseOldStore();
  const store = await initStore(folder);
  for (const step of steps) {
    const { branch } = step;
    const by = { agent: { name: step.agent ?? 'builder' }, now: new Date(step.at) };
    if (step.do === 'branch') await startBranch(store, step.name, { now: new Date(step.at) });
    // Without a seal: that has a salt, which is another one each time, and then the ids of this day would be too.
    else if (step.do === 'save') await save(store, step.draft, { changes: true, record: recordOf(step.turns), seal: false, ...(branch && { branch }) });
    else if (step.do === 'take-back') await takeBack(store, step.item, { ...by, reason: step.reason });
    else {
      const { result } = await merge(store, step.other, { ...by, title: step.title, take: step.take });
      if (result !== 'merged') throw new Error(`The merge of ${step.other} gave: ${result}.`);
    }
  }
  console.log(`The working day is in ${folder}. Look at it with:\n  node dist/cli.js log --graph --store ${folder}\n  node dist/cli.js find "Why is shipping free from 40 on?" --store ${folder}`);
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
