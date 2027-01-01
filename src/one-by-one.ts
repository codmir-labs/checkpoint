import { git, gitText } from './git/run.ts';
import { readMany } from './git/objects.ts';
import type { Store } from './git/store.ts';
import { byItself } from './walk.ts';

/** A commit without its message, which can be long. Whoever looks at it reads its text then. */
export interface Place {
  id: string;
  parents: string[];
  tree: string;
}
export interface Listed {
  /** Every parent before its children. */
  commits: Place[];
  /** The ids that a branch or a child names and that cannot be read as a commit. What came before them is not known. */
  unread: string[];
  /** Those among them that are too long to be read, with their bytes. */
  tooLong: Map<string, number>;
}

/** git takes no commit whose text begins in another way. */
const HEAD = /^tree ([0-9a-f]{40,64})\n((?:parent [0-9a-f]{40,64}\n)*)(?!parent )/;

/**
 * Lists the history when `git log` does not: it ends at the first commit that it cannot read, and gives none of the
 * others. This asks for all commits that lie in the store and goes the way from the branches by itself.
 */
export async function listOneByOne(store: Store): Promise<Listed> {
  const ends = (await gitText(store.dir, ['for-each-ref', '--format=%(objectname)', 'refs/heads/'])).split('\n').filter(Boolean);
  const all = (await git(store.dir, ['cat-file', '--batch-all-objects', '--batch-check=%(objecttype) %(objectname)'])).toString('utf8');
  const ids = [...all.matchAll(/^commit ([0-9a-f]+)$/gm)].map(([, id]) => id!);
  const known = new Map<string, Place>();
  const tooLong: Listed['tooLong'] = new Map();
  let at = 0;
  for await (const blob of readMany(store, ids, 500, (id, bytes) => void tooLong.set(id, bytes))) {
    const id = ids[at++]!;
    const [, tree, parents] = HEAD.exec(blob?.text ?? '') ?? [];
    if (tree === undefined) continue;
    known.set(id, { id, tree: byItself(tree), parents: [...parents!.matchAll(/[0-9a-f]{40,64}/g)].map(([one]) => byItself(one)) });
  }
  const commits: Place[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();
  // An object can lie under the name of another one. Then a commit can come before itself, and its parents are asked for only once.
  const begun = new Set<string>();
  const open = ends.toReversed();
  // With a list and not with calls inside each other: a history can be long.
  while (open.length > 0) {
    const id = open.at(-1)!;
    const commit = known.get(id);
    const before = begun.has(id) ? [] : (commit?.parents ?? []).filter((parent) => !seen.has(parent));
    begun.add(id);
    if (before.length > 0) {
      open.push(...before.toReversed());
      continue;
    }
    open.pop();
    if (seen.has(id)) continue;
    seen.add(id);
    if (commit) commits.push(commit);
    else unread.push(id);
  }
  return { commits, unread, tooLong };
}
