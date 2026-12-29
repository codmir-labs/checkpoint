import { countWords, STATE_WORDS } from '../form/check.ts';

/** The picture of one branch. `whole` is the checkpoint in which it stands uncut. */
export interface Picture {
  branch: string;
  text: string;
  whole: string;
  cut?: boolean;
}

const FROM = /^From the branch (\S+):$/;
const CUT = 'Shortened to fit, whole in the history: ';
const pointer = ({ branch, whole }: Picture): string => `${branch} (\`checkpoint show ${whole.slice(0, 10)}\`)`;
const paragraphsOf = (text: string): string[] => text.trim().split(/\n\s*\n/u);

/** Takes a picture apart that an earlier merge put together. One that nobody put together comes back as it is. */
export function takeApart(state: string, branch: string, id: string): Picture[] {
  const pictures: (Picture & { parts: string[] })[] = [{ branch, text: '', whole: id, parts: [] }];
  const cut = new Map<string, string>();
  for (const paragraph of paragraphsOf(state)) {
    const from = FROM.exec(paragraph);
    if (from) pictures.push({ branch: from[1]!, text: '', whole: id, parts: [] });
    else if (paragraph.startsWith(CUT)) for (const [, name, whole] of paragraph.matchAll(/(\S+) \(`checkpoint show ([0-9a-f]+)`\)/g)) cut.set(name!, whole!);
    else pictures.at(-1)!.parts.push(paragraph);
  }
  // One that was cut to nothing has no paragraph, and only that line speaks of it.
  for (const name of cut.keys()) if (!pictures.some((one) => one.branch === name)) pictures.push({ branch: name, text: '', whole: id, parts: [] });
  return pictures.map(({ parts, ...picture }) => ({
    ...picture,
    text: parts.join('\n\n'),
    ...(cut.has(picture.branch) && { whole: cut.get(picture.branch)!, cut: true }),
  }));
}

/** Puts the pictures of two sides together. When they do not all fit, each branch gets its part of the words. */
export function joinPictures(ours: Picture[], theirs: Picture[]): string {
  const [their, ...others] = theirs as [Picture, ...Picture[]];
  // What an earlier merge brought of the same branch is older than what comes now.
  const mine = ours.filter(({ branch }, index) => index === 0 || branch !== their.branch);
  const all = [...mine, their, ...others.filter(({ branch }) => !mine.some((one) => one.branch === branch))].filter(({ text, cut }, index) => index === 0 || text !== '' || cut);
  const plain = write(all);
  if (countWords(plain) <= STATE_WORDS) return plain;

  // Counted as if each of them was cut, so that the last line always has its room.
  const frame = countWords(write(all.map((picture) => ({ ...picture, text: '', cut: true })), true));
  const needs = all.map(({ text }) => countWords(text));
  const shares = shareOut(needs, STATE_WORDS - frame);
  return write(all.map((picture, index) => (needs[index]! <= shares[index]! ? picture : { ...picture, text: shorten(picture.text, shares[index]!), cut: true })));
}

function write(pictures: Picture[], withEmpty = false): string {
  const parts = pictures.flatMap(({ branch, text }, index) => (text === '' && !withEmpty ? [] : [...(index > 0 ? [`From the branch ${branch}:`] : []), text]));
  const cut = pictures.filter((picture) => picture.cut);
  return [...parts, ...(cut.length > 0 ? [`${CUT}${cut.map(pointer).join(', ')}.`] : [])].filter(Boolean).join('\n\n');
}

/** The same for each, and what one does not need goes to the others. */
function shareOut(needs: number[], room: number): number[] {
  const shares = needs.map(() => 0);
  let open = needs.map((_, index) => index);
  let left = Math.max(0, room);
  while (open.length > 0) {
    const each = Math.floor(left / open.length);
    const small = open.filter((index) => needs[index]! <= each);
    for (const index of small.length > 0 ? small : open) {
      shares[index] = small.length > 0 ? needs[index]! : each;
      left -= shares[index]!;
    }
    open = small.length > 0 ? open.filter((index) => !small.includes(index)) : [];
  }
  return shares;
}

const HEADING = /^#{1,6}[ \t]+(.*)(?:\n|$)/;
// What somebody new must not miss: without it work stands still, or is done wrongly.
const URGENT = /^(?:next|waits for|watch out)\b/i;
const NOTE = 'Taken back since this was written:';

interface Piece {
  heading: string;
  text: string;
  urgent: boolean;
}

function shorten(text: string, words: number): string {
  let heading = '';
  const pieces: Piece[] = [];
  for (const paragraph of paragraphsOf(text)) {
    const found = HEADING.exec(paragraph);
    if (found) heading = found[0].trim();
    const rest = found ? paragraph.slice(found[0].length).trim() : paragraph;
    if (rest !== '') pieces.push({ heading, text: rest, urgent: URGENT.test(heading.replace(/^#+\s*/, '')) || rest.startsWith(NOTE) });
  }
  const kept = new Map<Piece, string>();
  const shown = new Set<string>();
  let left = words;
  for (const piece of [...pieces.filter(({ urgent }) => urgent), ...pieces.filter(({ urgent }) => !urgent)]) {
    const extra = shown.has(piece.heading) ? 0 : countWords(piece.heading);
    const part = beginning(piece.text, left - extra);
    if (part === '') continue;
    kept.set(piece, part);
    shown.add(piece.heading);
    left -= extra + countWords(part);
  }
  let last = '';
  return pieces.filter((piece) => kept.has(piece)).flatMap((piece) => {
    const isNew = piece.heading !== last && piece.heading !== '';
    last = piece.heading;
    return [...(isNew ? [piece.heading] : []), kept.get(piece)!];
  }).join('\n\n');
}

/** As many whole sentences or lines from the beginning as fit. */
function beginning(text: string, words: number): string {
  if (countWords(text) <= words) return text;
  let part = '';
  for (const sentence of text.split(/(?<=\n)|(?<=[.!?]\s)(?=[^\p{Ll}\s])|(?<=[。！？])/u)) {
    if (countWords(part + sentence) > words) break;
    part += sentence;
  }
  return part.trim();
}
