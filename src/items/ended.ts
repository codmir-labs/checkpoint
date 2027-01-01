import { findLine } from '../blame.ts';
import { LOOK_BACK } from '../brief.ts';
import { readItems } from '../form/read.ts';
import type { Item } from '../form/types.ts';
import { readMany } from '../git/objects.ts';
import { gitText } from '../git/run.ts';
import type { Store } from '../git/store.ts';

/**
 * Of these ids the items that were last taken back or replaced in the checkpoints before. Such an item is gone from the
 * newest one, and a list that is older than its end would bring it in as a new one. The own line counts first. What a
 * merge took over already ended stands only on the other one.
 */
export async function endedBefore(store: Store, tip: string | null, ids: string[]): Promise<Item[]> {
  if (tip === null || ids.length === 0) return [];
  const walk = async (...how: string[]): Promise<string[]> =>
    (await gitText(store.dir, ['rev-list', ...how, `--max-count=${LOOK_BACK}`, tip, '--'])).split('\n').filter(Boolean);
  const commits = new Set([...(await walk('--first-parent')), ...(await walk())]);
  const waiting = new Set(ids);
  const found: Item[] = [];
  for await (const blob of readMany(store, [...commits].map((commit) => `${commit}:items.jsonl`), 50)) {
    if (waiting.size === 0) break;
    for (const id of waiting) {
      const last = findLine(blob?.text ?? '', id);
      if (last === null) continue;
      waiting.delete(id);
      found.push(...readItems(`${last}\n`).filter(({ status }) => status === 'taken_back' || status === 'superseded'));
    }
  }
  return found;
}
