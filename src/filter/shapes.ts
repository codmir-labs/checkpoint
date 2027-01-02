// Shapes of keys and logins. In doubt a text counts as a key: a lost sentence costs less than a leaked key.
// Servers in other languages read them out of schema/keys-0.1.json. A test holds both equal, and `npm run shapes` writes it.

/**
 * Whether `end` still comes in this word. It gives up where the same shape begins `again` before that: what comes there
 * is found from there too, so nothing is lost, and a word full of beginnings is gone through once and not once for each.
 */
const comes = (end: string, again: string, letter = String.raw`\S`): string => `(?=(?:(?!${again})${letter})*?${end})`;

/**
 * Node remembers a place for each letter of a `\S{6,}`, and gives up in a word of some million letters. For `\S{6}\S*`,
 * which finds the same, it remembers none.
 */
const calm = ({ source, flags }: RegExp): RegExp => new RegExp(source.replace(/(\[(?:\\.|[^\]\\])*\]|\\[Sw])\{(\d+),\}/g, '$1{$2}$1*'), flags);

const known = [
  /-----BEGIN [^-\n]*PRIVATE KEY/,
  /PuTTY-User-Key-File/,
  /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/, // Amazon
  /\bgh[pousr]_[A-Za-z0-9]{20,}/, // GitHub
  /\bgithub_pat_[A-Za-z0-9_]{20,}/,
  /\bgl(?:pat|ptt|dt|rt)-[\w-]{16,}/, // GitLab
  new RegExp(String.raw`(?<![A-Za-z0-9])sk-${comes(String.raw`\d`, '(?<![A-Za-z0-9])sk-[A-Za-z_-]{16}', String.raw`[\w-]`)}[\w-]{16,}`), // OpenAI, Anthropic and others
  /\b(?:sk|pk|rk)_(?:live|test)_[A-Za-z0-9]{10,}/, // Stripe
  /\bwhsec_[A-Za-z0-9+/]{16,}/,
  /\bxox[a-z]-[\w-]{10,}/, // Slack
  /\bxapp-[\w-]{10,}/,
  /hooks\.slack\.com\/(?:services|workflows)\/\S+/,
  /discord(?:app)?\.com\/api\/webhooks\/\S+/,
  /\bAIza[\w-]{30,}/, // Google
  /\bGOCSPX-[\w-]{20,}/,
  /\bya29\.[\w-]{20,}/,
  /\bnpm_[A-Za-z0-9]{30,}/,
  /\bpypi-[\w-]{30,}/,
  /\bhf_[A-Za-z0-9]{30,}/, // Hugging Face
  /\bSG\.[\w-]{16,}\.[\w-]{16,}/, // SendGrid
  /\b(?:SK|AC)[0-9a-f]{32}\b/, // Twilio
  /\bdop_v1_[0-9a-f]{32,}/, // DigitalOcean
  /\bshp(?:at|ca|pa|ss)_[0-9a-fA-F]{20,}/, // Shopify
  /\bdapi[0-9a-f]{32}/, // Databricks
  /\blin_api_[A-Za-z0-9]{20,}/, // Linear
  /\b\d{8,10}:AA[\w-]{30,}/, // Telegram
  /\bAGE-SECRET-KEY-1[0-9A-Z]{20,}/,
  /\beyJ(?=[\w-]{8})(?:(?!\beyJ[\w-]{8})[\w-])*?\.eyJ[\w-]{8,}/, // a signed web token
].map(calm);

const nameWith = (gap: string): string => String.raw`(?:pass(?:word|wort|wd|phrase|code)|kennwort|pwd|secret|token(?!s\b)|credentials?|api${gap}key|(?:access|private|secret|signing|encryption|account|master|deploy|auth|service)${gap}key|contraseña|mot de passe|wachtwoord|senha)`;
const secretName = nameWith(String.raw`[\s_-]?`);

// Ways to hash and to encrypt have digits in their names, and keys that are pressed together have a plus: argon2id, SHA-256, AltGr+S.
const method = String.raw`(?:argon2(?:id|i|d)?|pbkdf2|sha-?\d{1,3}(?:-\d{3})?|blake\d[bs]?|ed25519|aes-?\d{3}(?:-[a-z]{3})?|(?:hs|rs|es|ps)\d{3})`;
const pressed = String.raw`(?:(?:ctrl|control|strg|alt|altgr|option|shift|umschalt|cmd|command|meta|super|win|fn)\+){1,4}(?:\p{L}|\d|f\d{1,2}|enter|return|tab|esc|space|del|delete|backspace|home|end|up|down|left|right)`;
const day = String.raw`\d{4}-\d\d-\d\d`;
const wordEnd = String.raw`[.,;:!?)"'*\x60]*(?:\s|$)`;
// In a sentence the word after "is" is mostly a plain one: read-only, 30-day, B-1234, 295,000, 2026-03-02.
const letters = String.raw`\p{L}+(?:[-'’/]\p{L}+)*`;
const withSign = String.raw`(?:\d{1,3}-${letters}|\p{L}{1,4}-\d+|${method}|${pressed}|\d{1,3}(?:[.,]\d{3})+|${day})${wordEnd}`;
const plainWord = String.raw`(?:${letters}${wordEnd}|${withSign})`;
const inSentence = String.raw`(?!${plainWord})\S{6,}`;
const sign = String.raw`\d&$%^+=~_`;
// Without a word like "is" only a mixture counts that nobody takes for a word: x1y2z3, or a sign between letters.
const mixture = String.raw`(?!${day})(?=\S*\d)(?=\S*(?:\d\p{L}{1,20}\d|[\p{L}\d][&$%^!][\p{L}\d]))\S{6,100}`;
// The same for a place in the middle of a word: one thing that comes, and it holds the digit and the sign, whichever is first.
const pair = String.raw`[\p{L}\d][&$%^!][\p{L}\d]`;
const mixed = String.raw`(?:\d\p{L}{1,20}\d|\d[&$%^!][\p{L}\d]|[\p{L}\d][&$%^!]\d|${pair}(?:(?!${pair})[^\s\d])*?\d|\d(?:(?!${pair})[^\s\d])*?${pair})`;
// Of several slashes in one word the first one that a word stands behind is enough.
const behindSlash = String.raw`/(?!${day})\S{6}`;
const forWhat = String.raw`(?:\s*\([^)]{1,40}\)|\s+(?:for|of|to|on|at|in|für|von|zu|auf)\s[^.:!?=]{1,60}?)`;

// The lengths are bounded or go through `comes`, so that a long strange text cannot keep the filter busy.
const bare = String.raw`A-Za-z.,;:!?'")*\x60`;
const assigned = [
  // DB_PASSWORD=x, api-key = x
  new RegExp(String.raw`${secretName}[\w.-]{0,60}["'\x60]?\s*=\s*["'\x60]?[^\s"'\x60=]`, 'iu'),
  // SOMETHING_KEY=x
  /\b[A-Z0-9]+(?:_[A-Z0-9]+)*_KEYS?["'`]?\s*=\s*["'`]?[^\s"'`=]/u,
  new RegExp(String.raw`(?<![A-Za-z])key["'\x60]?\s*=\s*["'\x60]?${comes(String.raw`\d`, String.raw`(?<![A-Za-z])key=[^\s\d&"'\x60]{8}`, String.raw`[^\s&"'\x60]`)}[^\s&"'\x60]{8,}`, 'iu'),
  // "password": "x", password: x1y2. In prose a plain word may follow a colon.
  new RegExp(String.raw`${secretName}["'\x60*]*\s*:\s*["'\x60][^\s"'\x60]{4,}["'\x60]`, 'iu'),
  new RegExp(String.raw`${secretName}["'\x60*]*\s*(?::|->|→)\s*${comes(String.raw`[^\s${bare}]`, String.raw`(?!contras)${nameWith('')}["'\x60*]*:[${bare}]{6}`)}\S{6,}`, 'iu'),
  // the password is x1y2z3, the password for the shop was set to x1y2z3, password (shop): x1y2z3, das Passwort lautet x1y2z3
  new RegExp(String.raw`${secretName}s?["'\x60*]*${forWhat}?\s*(?::|->|→|\b(?:is|was|are|were|ist|war|lautet)\b(?:\s+(?:now|jetzt))?|(?:\s(?:is|was|has been))?\s(?:set|changed|reset)\sto\b)\s*${comes(`[${sign}]`, String.raw`${nameWith('-?')}s?["'\x60*]*(?:\([^)\s${sign}]{1,40}\))?(?::|->|→|\b(?:is|was|are|were|ist|war|lautet)\b)(?!${withSign})\S{6}`)}${inSentence}`, 'iu'),
  // the new password x1y2z3, x1y2z3 as the password, login: anna / x1y2z3
  new RegExp(String.raw`${secretName}["'\x60]?\s+["'\x60]?${mixture}`, 'iu'),
  new RegExp(String.raw`(?<!\S)${mixture}\s+(?:as|is)\s+(?:(?:the|a|my|our|your|its|new)\s+){0,2}${secretName}`, 'iu'),
  new RegExp(String.raw`\b(?:login|user(?:name)?)\s*[:=]\s*(?:\S{1,60}(?:\s+/\s*|/\s+)|\S(?:(?!${behindSlash})\S){0,59}/)(?!${day})${comes(mixed, String.raw`\b(?:login|user(?:name)?)[:=](?:(?!${mixed})\S){1,60}?${behindSlash}`)}\S{6,100}`, 'iu'),
  // PASS=x1y2z3, pw: x1y2z3, PIN: 4711
  new RegExp(String.raw`(?:\b|_)(?:pass|pw)["'\x60]?\s*[:=]\s*${comes(String.raw`(?:\p{L}\d|\d\p{L})`, String.raw`(?:\b|_)(?:pass|pw)["'\x60]?[:=](?!(?:${method}|${pressed})${wordEnd})\S{6}`)}${inSentence}`, 'iu'),
  /\bPIN\s*(?::|=|\bis\b)\s*\d{4,8}(?![^\s\d]*\d)/u,
  // --password x1y2z3, curl -u anna:x1y2z3, mysql -px1y2z3
  /(?<!\S)--?(?:pass(?:word)?|token|secret|api-key)\s+(?=\S*\d)\S{6,}/iu,
  /\bcurl\b.{0,200}?\s(?:-u|--user)\s*[^\s:]{1,60}:\S+/iu,
  /\bmysql(?:dump)?\b.{0,200}?\s-p(?=\S*\d)\S{6,}/iu,
  /\bbearer\s+(?:(?=\S*\d)\S{8,}|\S{20,})/iu,
  /\bauthorization["']?\s*[:=]\s*["']?(?:basic|token|bearer|digest)\s+\S{6,}/iu,
  // A login inside an address: scheme://name:word@host, or scheme://long-random@host
  // The word can hold a slash. A number before a slash is a port.
  /\b[a-z][a-z0-9+.-]{0,20}:\/\/[^\s/@:]*:(?!\d{1,5}\/)[^\s@]{1,200}@/iu,
  /\b[a-z][a-z0-9+.-]{0,20}:\/\/(?=[^\s/@]*\d)[^\s/@]{16,}@/iu,
  /[?&](?:sig|signature|code|auth|session)=[^\s&]{12,}/iu,
].map(calm);

const aName = new RegExp(secretName, 'iu');
/**
 * The word without which the shape at the same place above cannot be there, asked as the shape asks it. Most texts lack
 * most of the words, and a look for a word takes a tenth of the time that one for a shape takes.
 */
const needs = [
  aName, /_KEY/u, /key/iu, aName, aName, aName, aName, aName, /login|user/iu, /pass|pw/iu, /PIN/u,
  /pass|token|secret|api-key/iu, /curl/iu, /mysql/iu, /bearer/iu, /authorization/iu, /:\/\//u, /:\/\//u, /sig|code|auth|session/iu,
];
/** Without one of these nothing in a text is `named`. */
const mayBeNamed = /commit|request|sha(?:256|512)/iu;

const uuid = String.raw`[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}`;
// Long strings that say themselves what they are, and that open nothing: the id of a commit or a request, the fingerprint of a key.
const named = new RegExp(
  [
    String.raw`\bcommits?:?\s+["'\x60(]?(?:[0-9a-f]{64}|[0-9a-f]{40})`,
    String.raw`\brequest(?:[\s_-]?id)?["'\x60]?\s*[:=]?\s*["'\x60(]?${uuid}`,
    String.raw`\bSHA(?:256|512):(?:[0-9a-f]{64}|[0-9a-f]{128}|[A-Za-z0-9+/]{43}=?|[A-Za-z0-9+/]{86}(?:==)?)`,
  ].map((shape) => `${shape}(?![A-Za-z0-9+/=_-])`).join('|'),
  'giu',
);

const secretWord = /key|token|secret|passw|passphrase|pwd|credential|kennwort|schlüssel|bearer/iu;
const candidate = calm(/[A-Za-z0-9+/=_.~-]{20,}/gu);
const BEFORE = 60;
const AFTER = 25;

/** A long string that no person would write by hand. */
function isRandom(text: string): boolean {
  if (/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/iu.test(text)) return true;
  return text.split(/[-_./=+~]/u).some((part) => {
    if (part.length < 16) return false;
    if (/\d/.test(part)) return true;
    const capitals = part.replace(/[^A-Z]/g, '').length / part.length;
    return capitals > 0.25 && capitals < 0.75 && !/[a-z]{5}/.test(part);
  }) || (text.length >= 32 && /[a-z]/.test(text) && /[A-Z]/.test(text) && (text.match(/\d/g)?.length ?? 0) >= 4);
}

const written = ({ source, flags }: RegExp) => ({ pattern: source, flags });
/** All of this as data, in the order in which `looksLikeKey` goes through it. */
export const SHAPES = {
  title: 'What looks like a key, 0.1',
  description: 'For whoever looks for keys in the texts of a checkpoint. The patterns are regular expressions of ECMAScript, with their flags. docs/SERVER.md says how a text is made ready for them, in which texts to look, and what no pattern can say.',
  first: known.map(written),
  harmless: written(named),
  then: assigned.map(written),
  long: { piece: written(candidate), word: written(secretWord), before: BEFORE, after: AFTER },
};

export function looksLikeKey(given: string): boolean {
  if (known.some((shape) => shape.test(given))) return true;
  const text = mayBeNamed.test(given) ? given.replace(named, 'named') : given;
  const there = new Map<RegExp, boolean>();
  const isThere = (word: RegExp): boolean => {
    if (!there.has(word)) there.set(word, word.test(text));
    return there.get(word)!;
  };
  if (assigned.some((shape, index) => isThere(needs[index]!) && shape.test(text))) return true;
  if (!secretWord.test(text)) return false;
  for (const match of text.matchAll(candidate)) {
    if (!isRandom(match[0])) continue;
    const before = text.slice(Math.max(0, match.index - BEFORE), match.index);
    const after = text.slice(match.index + match[0].length, match.index + match[0].length + AFTER);
    if (secretWord.test(before) || secretWord.test(after)) return true;
  }
  return false;
}
