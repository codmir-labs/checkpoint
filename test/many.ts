import { createHash } from 'node:crypto';
import { writeMessage } from '../src/form/message.ts';
import type { Content, Item } from '../src/form/types.ts';
import { writeFiles } from '../src/form/write.ts';
import { git } from '../src/git/run.ts';
import type { Store } from '../src/index.ts';
import { compareItems, countChanges, isClosed } from '../src/items/compare.ts';
import { layOver } from '../src/items/lay.ts';

const hash = (kind: string, body: Buffer): string => createHash('sha1').update(`${kind} ${body.length}\0`).update(body).digest('hex');

/** Writes a long history at once: `save` makes the same bytes, but one process at a time. Every 50th one is a merge. */
export async function writeMany(store: Store, count: number): Promise<void> {
  const parts: (string | Buffer)[] = [];
  const blobs = new Set<string>();
  // fast-import finds a commit of the same run only by its number.
  const marks = new Map<string, number>();
  let main: { id: string; items: Item[] } = { id: '', items: [] };

  const commit = (branch: string, parents: string[], before: Item[], items: Item[], n: number): { id: string; items: Item[] } => {
    const time = new Date(Date.UTC(2026, 0, 1) + n * 60_000).toISOString().replace('.000Z', 'Z');
    const content: Content = {
      envelope: {
        format: 'checkpoint/0.1',
        title: `Step ${n} of the shop is done`,
        lines: [],
        branch,
        parents,
        agent: { name: 'builder', model: 'model-a' },
        session: `session-${Math.floor(n / 100)}`,
        happened: { from: time, to: time },
        recorded: time,
        time: { worked_ms: 50_000, waited_ms: 10_000 },
        use: { turns: 3, input_tokens: 1000, output_tokens: 200, cached_tokens: 9000 },
        source: null,
        left_out: { keys: 0, rules: 0 },
      },
      state: `The shop is being built. Step ${n} is done and step ${n + 1} comes next.\n`,
      items,
    };
    const files = writeFiles(content);
    const tree = Buffer.concat(
      Object.entries(files).sort(([a], [b]) => (a < b ? -1 : 1)).map(([name, text]) => {
        const body = Buffer.from(text);
        const id = hash('blob', body);
        if (!blobs.has(id)) parts.push(`blob\ndata ${body.length}\n`, body, '\n');
        blobs.add(id);
        return Buffer.concat([Buffer.from(`100644 ${name}\0`), Buffer.from(id, 'hex')]);
      }),
    );
    const message = writeMessage(content.envelope, countChanges(compareItems(before, items)));
    const stamp = `${Date.parse(time) / 1000} +0000`;
    const people = `author builder <agent@checkpoint.invalid> ${stamp}\ncommitter checkpoint <checkpoint@checkpoint.invalid> ${stamp}\n`;
    const id = hash('commit', Buffer.from(`tree ${hash('tree', tree)}\n${parents.map((parent) => `parent ${parent}\n`).join('')}${people}\n${message}`));
    marks.set(id, marks.size + 1);
    parts.push(`commit refs/heads/${branch}\nmark :${marks.size}\n${people}data ${Buffer.byteLength(message)}\n${message}\n`);
    parents.forEach((parent, index) => parts.push(`${index === 0 ? 'from' : 'merge'} :${marks.get(parent)}\n`));
    for (const [name, text] of Object.entries(files)) parts.push(`M 100644 ${hash('blob', Buffer.from(text))} ${name}\n`);
    parts.push('\n');
    return { id, items };
  };

  for (let n = 0; n < count; n++) {
    const at = `2026-01-01T00:00:${String(n % 60).padStart(2, '0')}Z`;
    if (n % 50 === 49 && n + 1 < count) {
      const side = commit('side', [main.id], main.items, layOver(main.items, [{ id: `fact:side-${n % 500}`, text: `Seen at step ${n}.`, who: 'helper' }], at, 'builder'), n);
      const items = side.items.filter((item) => !isClosed(item));
      main = commit('main', [main.id, side.id], main.items, items, ++n);
      continue;
    }
    // About 40 items stand at any time: one comes with each step, and what is 30 steps old is done.
    const old = main.items.filter((item) => item.kind === 'task' && !isClosed(item) && Number(item.id.slice('task:step-'.length)) <= n - 30);
    const drafts = [
      { id: `task:step-${n}`, text: `Do step ${n} of the shop, as it was agreed on the first day.`, who: 'builder' },
      ...old.map((item) => ({ id: item.id, status: 'done' as const })),
    ];
    main = commit('main', main.id ? [main.id] : [], main.items, layOver(main.items, drafts, at, 'builder'), n);
  }
  const input = Buffer.concat(parts.map((part) => (typeof part === 'string' ? Buffer.from(part) : part)));
  // This many objects need not be on the disk for sure, and the test would wait for it.
  await git(store.dir, ['-c', 'core.fsync=none', 'fast-import', '--quiet', '--done', '--force'], Buffer.concat([input, Buffer.from('done\n')]));
  const tip = (await git(store.dir, ['rev-parse', 'refs/heads/main'])).toString().trim();
  if (tip !== main.id) throw new Error('git counts the ids in another way than this helper.');
}
