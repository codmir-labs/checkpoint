import { denseLetters, isDense, withoutDense } from '../form/letters.ts';
import { stem } from './porter.ts';

// Words that stand in every sentence and say nothing about what it is about.
const EMPTY = new Set(
  [
    'a an the', // articles
    'i me my mine myself we us our ours you your yours he him his she her hers it its they them their theirs this that these those', // pronouns
    'at by for from in into of off on onto out over to under up with without', // prepositions
    'am is are was were be been being have has had having do does did doing done', // be, have, do
    'can could may might must shall should will would', // words that lean on another verb
    'who whom whose what which when where why how', // question words
    'and or but nor if so as than then because while', // connecting words
    'not no there here very too also just all any some each please tell', // what is left without a matter of its own
    'isn aren wasn weren haven hasn hadn don doesn didn couldn mustn shouldn won wouldn', // isn't without its end
  ].flatMap((group) => group.split(' ')),
);

// Parts that hang together: B-12, 3.90, 09:52, teas.json, invite-mail.
const PIECE = /[\p{L}\p{N}]+(?:(?:[._-]|(?<=\d)[,:](?=\d))[\p{L}\p{N}]+)*/gu;
const NOTHING: string[] = [];

/** Turns a text into the words that count. It remembers what became of each word, because most come again and again. */
export function wordReader(): (text: string) => string[] {
  const known = new Map<string, string[]>();
  return (given) => {
    // An accent can be a sign of its own or a part of its letter. The filter compares in the same form.
    const isSimple = !/[^\x00-\x7f]/.test(given);
    const text = isSimple ? given : given.normalize('NFKC');
    const words: string[] = [];
    // In a script without spaces nobody can say by a fixed rule where a word ends, so each letter and each pair counts.
    const cuts: string[] = [];
    const spaced = !isSimple && isDense(text) ? withoutDense(text, (run) => cut(run, cuts)) : text;
    for (const piece of spaced.toLowerCase().replace(/(?<=\p{L})['’](?:s|t|re|ve|ll|d|m)(?!\p{L})/gu, '').match(PIECE) ?? NOTHING) {
      let made = known.get(piece);
      if (!made) known.set(piece, (made = read(piece)));
      for (const word of made) words.push(word);
    }
    return cuts.length === 0 ? words : words.concat(cuts);
  };
}

/** 配送料 becomes 配, 送, 料, 配送 and 送料. */
function cut(run: string, words: string[]): void {
  const letters = denseLetters(run);
  letters.forEach((letter, index) => {
    words.push(letter);
    if (index > 0) words.push(letters[index - 1]! + letter);
  });
}

/** Which words of a question are only a letter of a longer one. A text with nothing but these stands below all others. */
export const onlyLetters = (words: string[]): boolean[] =>
  words.map((word) => isDense(word) && denseLetters(word).length === 1 && words.some((other) => other !== word && isDense(other) && denseLetters(other).includes(word)));

function read(piece: string): string[] {
  // A number or a name with a number stays whole: "3.90" is not "3" and "90".
  if (/\p{N}/u.test(piece)) return [piece];
  return piece.split(/[._-]/).filter((word) => !EMPTY.has(word)).map((word) => (/^[a-z]+$/.test(word) ? stem(word) : word));
}
