// M. F. Porter, "An algorithm for suffix stripping", 1980: cuts the endings of English words, so that "costs" finds "cost".
// The paper writes a word as groups of vowels and consonants. What stands before an ending decides whether the ending goes.

type Condition = (rest: string) => boolean;

/** For each letter whether it is a vowel. A y is one when a consonant stands before it. */
function vowelsIn(text: string): boolean[] {
  const found: boolean[] = [];
  for (const letter of text) found.push('aeiou'.includes(letter) || (letter === 'y' && found.at(-1) === false));
  return found;
}

/** The m of the paper: how often a consonant follows a vowel. */
export function measure(text: string): number {
  let count = 0;
  let before = false;
  for (const vowel of vowelsIn(text)) {
    if (before && !vowel) count += 1;
    before = vowel;
  }
  return count;
}

const always: Condition = () => true;
const over = (limit: number): Condition => (rest) => measure(rest) > limit;
const hasVowel: Condition = (rest) => vowelsIn(rest).includes(true);

/** Two of the same consonant, as in "hopp". */
const endsDouble: Condition = (rest) => rest.length > 1 && rest.at(-1) === rest.at(-2) && !vowelsIn(rest).at(-1);

/** Consonant, vowel, consonant, as in "hop", and the last one is no w, x or y. */
const endsShort: Condition = (rest) => {
  const [first, second, third] = vowelsIn(rest).slice(-3);
  return first === false && second === true && third === false && !/[wxy]$/.test(rest);
};

/** An ending, what takes its place, and what has to be true of the rest. */
interface Rule {
  ending: string;
  instead: string;
  when: Condition;
}

/** Reads a list like "sses>ss s>", where all endings have the same condition. */
const rules = (when: Condition, list: string): Rule[] =>
  list.split(' ').map((pair) => {
    const [ending, instead] = pair.split('>') as [string, string];
    return { ending, instead, when };
  });

/** Only the longest ending that fits is looked at. When its condition is not met, the word stays. */
function apply(word: string, step: Rule[]): string {
  let longest: Rule | undefined;
  for (const rule of step) if (word.endsWith(rule.ending) && rule.ending.length > (longest?.ending.length ?? 0)) longest = rule;
  if (!longest) return word;
  const rest = word.slice(0, -longest.ending.length);
  return longest.when(rest) ? rest + longest.instead : word;
}

const plural = rules(always, 'sses>ss ies>i ss>ss s>');
const past = [...rules(over(0), 'eed>ee'), ...rules(hasVowel, 'ed> ing>')];
const lastY = rules(hasVowel, 'y>i');
const longEndings = rules(
  over(0),
  'ational>ate tional>tion enci>ence anci>ance izer>ize abli>able alli>al entli>ent eli>e ousli>ous ' +
    'ization>ize ation>ate ator>ate alism>al iveness>ive fulness>ful ousness>ous aliti>al iviti>ive biliti>ble',
);
const middleEndings = rules(over(0), 'icate>ic ative> alize>al iciti>ic ical>ic ful> ness>');
const shortEndings = [
  ...rules(over(1), 'al> ance> ence> er> ic> able> ible> ant> ement> ment> ent> ou> ism> ate> iti> ous> ive> ize>'),
  ...rules((rest) => measure(rest) > 1 && /[st]$/.test(rest), 'ion>'),
];
const lastE = rules((rest) => measure(rest) > 1 || (measure(rest) === 1 && !endsShort(rest)), 'e>');
const lastL = rules((rest) => measure(rest) > 1 && rest.endsWith('l'), 'l>');

/** "ed" and "ing" leave rests like "hopp" or "fil", which are no words yet. */
function mend(rest: string): string {
  if (/(?:at|bl|iz)$/.test(rest)) return `${rest}e`;
  if (endsDouble(rest) && !/[lsz]$/.test(rest)) return rest.slice(0, -1);
  return measure(rest) === 1 && endsShort(rest) ? `${rest}e` : rest;
}

/** Takes a word in small letters from a to z. One or two letters have no ending to lose. */
export function stem(word: string): string {
  if (word.length < 3) return word;
  const single = apply(word, plural);
  const now = apply(single, past);
  const isCut = now !== single && !single.endsWith('eed');
  return [lastY, longEndings, middleEndings, shortEndings, lastE, lastL].reduce(apply, isCut ? mend(now) : now);
}
