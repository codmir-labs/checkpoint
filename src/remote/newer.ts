import { CheckpointError } from '../errors.ts';
import { readEnvelope } from '../form/read.ts';
import { FORMAT } from '../form/types.ts';
import type { Sent } from './wire.ts';

/** The first one with something that only the form 0.2 has. A server that does not know that form refuses it without a reason. */
export const firstNewer = (sent: Sent[]): Sent | undefined => sent.find(({ files }) => readEnvelope(files['checkpoint.json']).format !== FORMAT);

/** The history stays as it is, so the way leads around the checkpoint. Its title has passed the filter, like the rest of it. */
export function sayNewer(server: string, { id, files }: Sent): CheckpointError {
  const { title, parents } = readEnvelope(files['checkpoint.json']);
  const short = id.slice(0, 10);
  const save = '`--no-seal` and without a `due`';
  const way =
    parents.length === 0
      ? `\`checkpoint init <folder>\` makes a new store. Save there with ${save}, add the server there too, and push from there.`
      : `\`checkpoint branch plain ${short}~1\` starts a branch before it. Save there with \`--changes --branch plain\`, with ${save}. Then \`checkpoint push --branch plain\`.`;
  return new CheckpointError(
    'SERVER',
    `The server "${server}" says that the request does not keep the form, and nothing of it was stored. The checkpoint ${short} "${title}" is the first in it with a date or the seal of a record. A server that knows only the form ${FORMAT} takes neither that one nor what is built on it, and a later \`--no-seal\` does not help. Ask whoever runs it for a newer version. Until then this way goes on: ${way}`,
  );
}
