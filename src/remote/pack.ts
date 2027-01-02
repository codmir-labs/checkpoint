import { createHash } from 'node:crypto';
import { deflateSync } from 'node:zlib';
import { clearHalfFiles, isFull } from '../git/pack.ts';
import { git } from '../git/run.ts';
import type { Store } from '../git/store.ts';
import { treeBytes } from '../whole.ts';
import type { Looked } from './sent.ts';
import type { Sent } from './wire.ts';

const TYPES = { commit: 1, tree: 2, blob: 3 };

/** One object as it stands in a pack: its type and length, seven bits at a time, and its bytes behind them. */
function entry(type: keyof typeof TYPES, body: Buffer): Buffer {
  const head: number[] = [];
  let rest = Math.floor(body.length / 16);
  let byte = (TYPES[type] << 4) | (body.length % 16);
  while (rest > 0) {
    head.push(byte | 0x80);
    byte = rest % 128;
    rest = Math.floor(rest / 128);
  }
  return Buffer.concat([Buffer.from([...head, byte]), deflateSync(body)]);
}

/**
 * Puts checkpoints into the store in one step: all of them are there, or none. git works out the ids once more itself
 * and refuses what is not a sound object, and a parent that is neither here nor among them.
 */
export async function storeSent(store: Store, all: { sent: Sent; looked: Looked }[]): Promise<void> {
  const entries = new Map<string, Buffer>();
  for (const { sent, looked } of all) {
    const texts = [sent.files['checkpoint.json'], sent.files['items.jsonl'], sent.files['state.md']];
    looked.blobs.forEach((id, index) => entries.has(id) || entries.set(id, entry('blob', Buffer.from(texts[index]!))));
    entries.set(looked.commit.tree, entry('tree', treeBytes(looked.blobs)));
    entries.set(sent.id, entry('commit', Buffer.from(sent.commit)));
  }
  const head = Buffer.alloc(12);
  head.write('PACK');
  head.writeUInt32BE(2, 4);
  head.writeUInt32BE(entries.size, 8);
  const body = Buffer.concat([head, ...entries.values()]);
  const pack = Buffer.concat([body, createHash('sha1').update(body).digest()]);
  await git(store.dir, ['-c', 'core.fsync=committed,reference,pack,pack-metadata', 'index-pack', '--stdin', '--strict'], pack).catch((error: unknown) => {
    if (isFull(error)) clearHalfFiles(store);
    throw error;
  });
}
