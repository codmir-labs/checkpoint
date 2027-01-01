// Letters that a model reads and a person does not see. Some languages need the marks of direction, and stores have them,
// so none is refused. Written as numbers, for the reason in letters.ts. Which letters nobody sees is taken from Unicode
// all the same: nothing that is stored depends on it, and a list of our own would always miss one.

/** The signs that a terminal obeys, all but the tab and the line feed. The name of a branch can have those from U+0080 on. */
const OBEYED = '[\\u0000-\\u0008\\u000b-\\u001f\\u007f-\\u009f]';

/** All that Unicode says is not drawn, and the three signs that hold a note between the lines, which many programs do not draw either. */
const UNSEEN = '(?![\\u200c\\u200d\\p{Variation_Selector}])[\\p{Default_Ignorable_Code_Point}\\ufff9-\\ufffb]';

// What people write with stays, each only where it does its work. Alone or in a row it is written out like the rest.
const KHMER = '[\\u1780-\\u17b3\\u17b6-\\u17e9]';
const NOTE = '[\\u{1d100}-\\u{1d158}\\u{1d15a}-\\u{1d172}\\u{1d17b}-\\u{1d1ea}]';
const WRITTEN = [
  // The flag of a part of a country: a black flag, its name in tag letters like `gbsct`, and the last tag.
  '\\u{1f3f4}[\\u{e0030}-\\u{e0039}\\u{e0061}-\\u{e007a}]{3,7}\\u{e007f}',
  // Old Korean: they stand for the part that a syllable lacks, before a vowel, behind a consonant, or both before a last consonant.
  '\\u115f(?=[\\u1161-\\u11a7\\ud7b0-\\ud7c6])',
  '(?<=[\\u1100-\\u115e\\ua960-\\ua97c])\\u1160',
  '\\u115f\\u1160(?=[\\u11a8-\\u11ff\\ud7cb-\\ud7fb])',
  // Mongolian: it parts the last vowel from the word, and both sides look different then.
  '(?<=[\\u1820-\\u18aa][\\u180b-\\u180d\\u180f]?)\\u180e(?=[\\u1820\\u1821])',
  // Khmer has no spaces between words, and its keyboards put this there, so that a line can break.
  `(?<=${KHMER})\\u200b(?=${KHMER})`,
  // Music: where a beam, a tie, a slur or a phrase begins and ends. Up to four of them can meet at one note.
  `[\\u{1d173}\\u{1d175}\\u{1d177}\\u{1d179}]{1,4}(?=${NOTE})`,
  `(?<=${NOTE})[\\u{1d174}\\u{1d176}\\u{1d178}\\u{1d17a}]{1,4}`,
].join('|');
const either = new RegExp(`(${WRITTEN})|${UNSEEN}|${OBEYED}`, 'gu');

/**
 * A text as a person or a model gets it: each letter that nobody sees is written out, like `<U+200F>`. Only for what is
 * read. Data stays as it is stored, and so do the parts of an emoji.
 */
export const shown = (text: string): string =>
  text.replace(either, (found, written?: string) => written ?? `<U+${found.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}>`);
