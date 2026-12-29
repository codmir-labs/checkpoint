// The usual constants: how fast a repeated word stops counting, and how much a long text is held back.
const K1 = 1.2;
const B = 0.75;

export interface Counted {
  /** How often each word of the question stands in the text, in the order of the question. */
  hits: number[];
  length: number;
}

export function counter(question: string[], read: (text: string) => string[]): (text: string) => Counted {
  const place = new Map(question.map((word, index) => [word, index]));
  return (text) => {
    const words = read(text);
    const hits = new Array<number>(question.length).fill(0);
    for (const word of words) {
      const at = place.get(word);
      if (at !== undefined) hits[at]! += 1;
    }
    return { hits, length: words.length };
  };
}

export function add(parts: Counted[]): Counted {
  const sum: Counted = { hits: parts[0]!.hits.slice(), length: parts[0]!.length };
  for (const { hits, length } of parts.slice(1)) {
    hits.forEach((count, index) => (sum.hits[index]! += count));
    sum.length += length;
  }
  return sum;
}

/**
 * Gives the numbers of the texts in which a word of the question stands, the best one first. `weak` words only decide
 * between texts that are the same in all others: their points come second, however short the text is.
 */
export function rank(texts: Counted[], weak: boolean[] = []): number[] {
  const average = texts.reduce((sum, { length }) => sum + length, 0) / texts.length || 1;
  const weights = (texts[0]?.hits ?? []).map((_, word) => {
    const having = texts.reduce((sum, { hits }) => sum + Number(hits[word]! > 0), 0);
    return Math.log(1 + (texts.length - having + 0.5) / (having + 0.5));
  });
  const score = ({ hits, length }: Counted, second: boolean): number =>
    hits.reduce((sum, count, word) => sum + (Boolean(weak[word]) !== second ? 0 : (weights[word]! * count * (K1 + 1)) / (count + K1 * (1 - B + (B * length) / average))), 0);
  return texts
    .map((text, index) => ({ index, points: score(text, false), more: weak.includes(true) ? score(text, true) : 0 }))
    .filter(({ points, more }) => points > 0 || more > 0)
    .sort((a, b) => b.points - a.points || b.more - a.more || a.index - b.index)
    .map(({ index }) => index);
}
