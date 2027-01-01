/** More letters than this no JSON text of a store has, and from a list of much more Node does not come back. */
const MOST = 64 * 1024 * 1024;
/** Nothing of ours lies deeper than six steps. What lies very deep can be read and not be written again. */
const DEPTH = 100;

/** `JSON.parse` for what a store holds. It can come from another computer, so what is too long or too deep counts as no JSON. */
export function parseJson(text: string): unknown {
  if (text.length > MOST || isDeep(text)) throw new SyntaxError('Too long or too deep.');
  return JSON.parse(text);
}

function countUpTo(text: string, sign: string): number {
  let count = 0;
  for (let at = text.indexOf(sign); at !== -1 && count <= DEPTH; at = text.indexOf(sign, at + 1)) count++;
  return count;
}

function isDeep(text: string): boolean {
  // Most texts have few brackets, and this tells it much faster than a look at each letter.
  if (countUpTo(text, '[') + countUpTo(text, '{') <= DEPTH) return false;
  let depth = 0;
  let inText = false;
  for (let at = 0; at < text.length; at++) {
    const code = text.charCodeAt(at);
    if (inText) {
      if (code === 92) at++;
      else if (code === 34) inText = false;
    } else if (code === 34) inText = true;
    else if ((code === 91 || code === 123) && ++depth > DEPTH) return true;
    else if (code === 93 || code === 125) depth--;
  }
  return false;
}
