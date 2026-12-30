import type { News } from '../remote/ask.ts';
import type { Fetched } from '../remote/fetch.ts';
import type { Pulled } from '../remote/pull.ts';
import type { Before, Pushed } from '../remote/push.ts';
import type { Remote } from '../remote/servers.ts';
import { wayAround, writeSize, type TooLarge } from '../remote/size.ts';
import { many, short } from './print.ts';

// What a person reads about a server. Each sentence that ends in nothing done says what to do.

/** The words behind a command that mean the same line again. */
const same = ({ remote, branch, whose }: { remote: string; branch: string; whose: string }): string => `${remote}${branch === 'main' ? '' : ` --branch ${branch}`}${whose === 'shared' ? ' --shared' : ''}`;

export function writeRemotes(all: Remote[]): string {
  return all.map(({ name, address, key_file }) => `${name}  ${address}  key in ${key_file}\n`).join('') || 'This store knows no server yet. `checkpoint remote add <name> <address> --key-file <file>` adds one.\n';
}

export function writeAdded({ name, address }: Remote, platform = process.platform): string {
  const windows = 'On Windows this program cannot see who else can read your key file. This closes it for others: icacls <file> /inheritance:r /grant:r "%USERNAME%:R"\n';
  return `Added the server ${name} at ${address}. \`checkpoint push ${name}\` sends main there.\n${platform === 'win32' ? windows : ''}`;
}

const EVERY = 3000;

/**
 * Tells whoever sits at a terminal that a long call waits, and how far it is. Each line is written once: a wait when it
 * begins, and how far at most once every few seconds, so that a short call says nothing.
 */
export function makeTeller(write: (text: string) => void, now: () => number = () => performance.now()): (news: News) => void {
  let last = now();
  return (news) => {
    if (news.kind === 'waits') return write(`The server lets this key ask only so often. Going on in ${many(news.seconds, 'second')}.\n`);
    if (news.done >= news.of || now() - last < EVERY) return;
    last = now();
    write(`${news.done.toLocaleString('en')} of ${news.of.toLocaleString('en')}\n`);
  };
}

/** Said before the first request that carries a checkpoint. */
export function writeBefore({ remote, address, branch, whose, checkpoints }: Before): string {
  const what = checkpoints === 0 ? `The server has all checkpoints of ${branch} already, and only its line moves at` : `${many(checkpoints, 'checkpoint')} of ${branch} ${checkpoints === 1 ? 'goes' : 'go'} to`;
  return `${what} ${remote} (${address}). ${whose === 'shared' ? 'Everybody in the project' : 'Only you'} can read ${checkpoints === 1 ? 'it' : 'them'} there.\n`;
}

export function writePushed(pushed: Pushed): string {
  const { result, remote, branch, checkpoints, side_lines, no_text } = pushed;
  if (result === 'would send') return 'Nothing was sent, because of --dry-run.\n';
  if (result === 'behind') return `The server has something newer on ${branch}: \`checkpoint pull ${same(pushed)}\` comes first.\n`;
  if (result === 'nothing to send') return `${remote} has all of ${branch} already.\n`;
  const sides = side_lines.length === 0 ? '' : `A part of a merge was too large for one request, so it went ahead on ${side_lines.length === 1 ? 'a line of its own' : 'lines of their own'}: ${side_lines.join(', ')}.\n`;
  const gone = no_text.length === 0 ? '' : `The server keeps no text of ${many(no_text.length, 'checkpoint')} any more. This store still has it.\n`;
  return `${checkpoints === 0 ? `The line ${branch} is there now.` : `Sent ${many(checkpoints, 'checkpoint')}.`}\n${sides}${gone}`;
}

/** Said by whoever writes such a checkpoint, because at the next push it is too late for a shorter one. */
export function writeTooLarge(id: string, { bytes, most, first }: TooLarge): string {
  return `It takes ${writeSize(bytes)}, and a server takes at most ${writeSize(most)} at once, so \`checkpoint push\` can send neither it nor what comes after it. ${wayAround(id, first)}\n`;
}

export function writeFetched({ remote, whose, checkpoints, lines }: Fetched): string {
  const name = (line: string): string => `${remote}:${whose === 'shared' ? 'shared:' : ''}${line}`;
  if (lines.length === 0) return `${remote} has no checkpoint yet.\n`;
  const news = lines.filter(({ state }) => state === 'new' || state === 'moved').map(({ line, end }) => `${short(end!)}  ${name(line)}\n`);
  const stopped = lines.some(({ state }) => state === 'incomplete' || state === 'refused');
  return `${checkpoints === 0 ? (stopped ? `Nothing new came from ${remote}.` : `There is nothing new at ${remote}.`) : `${many(checkpoints, 'checkpoint')} came from ${remote}.`}\n${news.join('')}`;
}

/** Lines with a checkpoint that is not right, or that are wrong themselves. The others came, and `fetch` ends with 1. */
export function writeRefused({ remote, lines }: Fetched): string {
  return lines
    .filter(({ state }) => state === 'refused')
    .map(({ line, checkpoint, problem }) => `The line ${line} did not come${checkpoint === undefined ? '.' : `: ${remote} gives something wrong as the checkpoint ${short(checkpoint)}.`} ${problem} Each later fetch looks at it again.\n`)
    .join('');
}

/** Lines that cannot be here. This is a fault of what the server has, and `fetch` ends with 1. */
export function writeIncomplete({ remote, lines }: Fetched): string {
  const names = lines.filter(({ state }) => state === 'incomplete').map(({ line }) => line);
  if (names.length === 0) return '';
  return `${remote} does not have the text of every checkpoint on ${names.join(', ')}, so ${names.length === 1 ? 'this line' : 'these lines'} cannot be brought here, and no push brings the text back. A computer that has ${names.length === 1 ? 'it' : 'them'} already goes on as before.\n`;
}

export function writePulled(pulled: Pulled): string {
  const { result, branch, checkpoint, new_here, only_here, other, fetched } = pulled;
  const { remote, whose } = fetched;
  // The other lines are the matter of `fetch`.
  const own = { ...fetched, lines: fetched.lines.filter(({ line }) => line === branch) };
  switch (result) {
    case 'moved':
      return `${many(new_here, 'new checkpoint')} on ${branch}. It stands at ${short(checkpoint!)} now.\n`;
    case 'nothing new':
      return `${branch} is as ${remote} has it.\n`;
    case 'ahead':
      return `There is nothing new for ${branch}. ${remote} lacks ${many(only_here, 'checkpoint')} of it: \`checkpoint push ${same({ remote, branch, whose })}\` sends ${only_here === 1 ? 'it' : 'them'}.\n`;
    case 'apart':
      return `Both sides went on: ${many(new_here, 'checkpoint')} of ${branch} came from ${remote}, and ${only_here} ${only_here === 1 ? 'is' : 'are'} only here. \`checkpoint merge ${other}${branch === 'main' ? '' : ` --into ${branch}`}\` brings them together.\n`;
    case 'no such line':
      return `${remote} has no line ${branch} yet.\n`;
    case 'incomplete':
      return writeIncomplete(own);
    case 'refused':
      return writeRefused(own);
  }
}
