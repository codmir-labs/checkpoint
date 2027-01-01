import type { Store } from '../git/store.ts';
import { loadSent } from './sent.ts';
import { knowsServer } from './servers.ts';
import { PUSH_BYTES, type Sent } from './wire.ts';

const MB = 1024 * 1024;

/** A size as a person reads it: 90 KB, 4 MB, 4.3 MB, 2 GB. Rounded up, so that what is too large does not read like the limit. */
export function writeSize(bytes: number): string {
  if (bytes < MB) return `${Math.ceil(bytes / 1024)} KB`;
  const [unit, name] = bytes >= 1024 * MB ? [1024 * MB, 'GB'] : [MB, 'MB'];
  return `${Math.ceil((bytes / unit) * 10) / 10} ${name}`;
}

/** What the frame of a request takes beside its checkpoints. */
export const FRAME = 1000;
/** How much room a checkpoint takes in a request. */
export const roomOf = (sent: Sent): number => Buffer.byteLength(JSON.stringify(sent)) + 1;

export interface TooLarge {
  /** The room that it takes in a request, and the most that one may have. */
  bytes: number;
  most: number;
  /** Whether it is the first one of its history. */
  first: boolean;
}

/** Whether a checkpoint that was just written can never go to a server. Only asked when the store has one, and it asks no server. */
export async function tooLargeToPush(store: Store, id: string): Promise<TooLarge | null> {
  if (!knowsServer(store)) return null;
  const [loaded] = await loadSent(store, [id]);
  const sent = loaded && 'files' in loaded ? loaded : null;
  const bytes = sent ? roomOf(sent) + FRAME : 0;
  return sent && bytes > PUSH_BYTES ? { bytes, most: PUSH_BYTES, first: !/^parent /m.test(sent.commit.split('\n\n')[0]!) } : null;
}

/** How somebody goes on when a checkpoint is too large. The history stays as it is, so the way leads around it. */
export function wayAround(id: string, first: boolean): string {
  if (first) return 'This way goes on: `checkpoint init <folder>` makes a new store. Save there with fewer items, add the server there too, and push from there.';
  return `This way goes on: \`checkpoint branch small ${id.slice(0, 10)}~1\` starts a branch before it. Save there with \`--changes --branch small\`, and end the items that nobody needs any more. Then \`checkpoint push --branch small\`.`;
}
