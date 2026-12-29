// The scripts that are written without spaces between words: Chinese, Japanese, Thai, Lao, Khmer and Burmese.
// The ranges stand here as numbers and not as names like \p{Script=Han}, because the names cover more letters with
// each version of Unicode, and a store that is valid with one version of Node has to be valid with every other one.

const LETTERS = [
  '\\u3005-\\u3007\\u3400-\\u4dbf\\u4e00-\\u9fff\\uf900-\\ufaff\\u{20000}-\\u{3ffff}', // Chinese characters
  '\\u3041-\\u3096\\u309d-\\u309f\\u30a1-\\u30fa\\u30fc-\\u30ff\\u31f0-\\u31ff\\uff66-\\uff9d', // Japanese syllables
  '\\u0e01-\\u0e30\\u0e32\\u0e33\\u0e40-\\u0e46', // Thai
  '\\u0e81-\\u0eb0\\u0eb2\\u0eb3\\u0ebd-\\u0ec6\\u0edc-\\u0edf', // Lao
  '\\u1780-\\u17b3\\u17d7\\u17dc', // Khmer
  '\\u1000-\\u102a\\u103f\\u1050-\\u1055\\u105a-\\u105d\\u1061\\u1065\\u1066\\u106e-\\u1070\\u1075-\\u1081\\u108e', // Burmese
].join('');
// Vowels and tones that stand above, below or around a letter. They belong to the letter before them.
const MARKS = [
  '\\u3099\\u309a\\uff9e\\uff9f',
  '\\u0e31\\u0e34-\\u0e3a\\u0e47-\\u0e4e',
  '\\u0eb1\\u0eb4-\\u0ebc\\u0ec8-\\u0ece',
  '\\u17b4-\\u17d3\\u17dd',
  '\\u102b-\\u103e\\u1056-\\u1059\\u105e-\\u1060\\u1062-\\u1064\\u1067-\\u106d\\u1071-\\u1074\\u1082-\\u108d\\u108f\\u109a-\\u109d',
].join('');

/** The same letters and marks, to stand inside the brackets of a pattern. */
export const DENSE = LETTERS + MARKS;

const LETTER = `[${LETTERS}][${MARKS}]*`;
const some = new RegExp(`[${LETTERS}]`, 'u');
const each = new RegExp(LETTER, 'gu');
const runs = new RegExp(`(?:${LETTER})+`, 'gu');

/** Whether a text has letters of a script without spaces. */
export const isDense = (text: string): boolean => some.test(text);

/** Cuts a run of such letters into its letters, each with its marks. */
export const denseLetters = (text: string): string[] => text.match(each) ?? [];

/** Takes the runs of such letters out of a text. What stood before and behind one stays apart. */
export const withoutDense = (text: string, take: (run: string) => void = () => {}): string =>
  text.replace(runs, (run) => {
    take(run);
    return ' ';
  });
