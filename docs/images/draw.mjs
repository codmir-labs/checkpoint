// Draws the pictures of the README: npm run pictures
// GitHub shows an SVG as an image, so there is no script in it and no font from outside, and CSS moves it.
// What does not move is the finished picture: that is what somebody sees who asks for less motion.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { graph, openStore } from '../../dist/index.js';

const here = new URL('./', import.meta.url);

const LIGHT = { bg: '#ffffff', border: '#d9d9d9', panel: '#f7f7f7', fg: '#191919', more: '#5f5f5f', line: '#cfcfcf', blue: '#1a6fd0', green: '#137a4d', amber: '#a35f00', violet: '#6d4bd0', red: '#b93434' };
const DARK = { bg: '#141414', border: '#333333', panel: '#1f1f1f', fg: '#ececec', more: '#a3a3a3', line: '#454545', blue: '#52a2f5', green: '#45c48c', amber: '#e6a23c', violet: '#a992f5', red: '#f07171' };

const SANS = '-apple-system, BlinkMacSystemFont, "Segoe UI", Helvetica, Arial, sans-serif';
const MONO = 'ui-monospace, SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace';

const esc = (text) => String(text).replace(/[&<>"]/g, (letter) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[letter]);
const text = (x, y, words, more = '') => `<text x="${x}" y="${y}" ${more}>${esc(words)}</text>`;
const box = (x, y, w, h, more = '') => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="10" ${more}/>`;

/** One picture: a card with a title and a description for who cannot see it. `moves` runs only for who has not asked for less motion. */
function picture(c, { width, height, title, about, style = '', moves = '', body }) {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" aria-labelledby="title about">
  <title id="title">${esc(title)}</title>
  <desc id="about">${esc(about)}</desc>
  <style>
    text { font-family: ${SANS}; font-size: 15px; fill: ${c.fg} }
    .mono { font-family: ${MONO} }
    .more { fill: ${c.more} }
    .bold { font-weight: 600 }
    .panel { fill: ${c.panel}; stroke: ${c.border} }
    .flow { fill: none; stroke: ${c.blue}; stroke-width: 2; stroke-dasharray: 6 6 }
    ${style}
    @media (prefers-reduced-motion: no-preference) {
      .flow { animation: flow 1s linear infinite }
      ${moves}
    }
    @keyframes flow { to { stroke-dashoffset: -24 } }
  </style>
  <rect x="0.5" y="0.5" width="${width - 1}" height="${height - 1}" rx="12" fill="${c.bg}" stroke="${c.border}"/>
${body}
</svg>
`;
}

/** Comes at `from` percent of the round, and stays until near its end. */
const comes = (name, from) => `@keyframes ${name} { 0%, ${from}% { opacity: 0; transform: translateY(6px) } ${from + 5}%, 94% { opacity: 1; transform: translateY(0) } 99%, 100% { opacity: 0; transform: translateY(0) } }`;

const arrow = (x, y, colour) => `<path d="M${x - 9} ${y - 6}L${x} ${y}L${x - 9} ${y + 6}" fill="none" stroke="${colour}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>`;

function hero(c) {
  const items = [['decision:no-account', c.violet], ['task:test-order', c.blue], ['lesson:mail-retry', c.amber]];
  const rows = (x, name) =>
    items
      .map(([id, colour], n) => `<g${name ? ` class="${name}${n}"` : ''}>${box(x + 16, 206 + n * 34, 228, 28, `fill="${c.bg}" stroke="${c.border}"`)}<circle cx="${x + 32}" cy="${220 + n * 34}" r="4" fill="${colour}"/>${text(x + 46, 225 + n * 34, id, 'class="mono" style="font-size:14px"')}</g>`)
      .join('\n  ');
  const sheet = (x, y, extra = '') => box(x, y, 200, 88, `fill="${c.panel}" stroke="${c.blue}" ${extra}`);
  return picture(c, {
    width: 960,
    height: 220,
    title: 'Checkpoint hands the work of one agent session to the next',
    about: 'Session 1 saves a decision, a task and a lesson into a checkpoint, a commit in a small git repository. Session 2 reads the brief and has the same three.',
    // Nothing here is ever empty: who comes late sees the whole hand-over, and the light says where it is.
    moves: `
      ${items.map((_, n) => `.b${n} { animation: b${n} 9s ease-out infinite } @keyframes b${n} { 0%, ${56 + n * 5}% { opacity: 0.25 } ${61 + n * 5}%, 94% { opacity: 1 } 100% { opacity: 0.25 } }`).join('\n      ')}
      .save { animation: save 9s ease-in-out infinite }
      @keyframes save { 0%, 8% { opacity: 0; transform: translateX(0) } 10% { opacity: 1 } 26% { opacity: 1; transform: translateX(${364 - 292}px) } 28%, 100% { opacity: 0; transform: translateX(${364 - 292}px) } }
      .read { animation: read 9s ease-in-out infinite }
      @keyframes read { 0%, 40% { opacity: 0; transform: translateX(0) } 42% { opacity: 1 } 54% { opacity: 1; transform: translateX(${668 - 596}px) } 56%, 100% { opacity: 0; transform: translateX(${668 - 596}px) } }
      .new { animation: new 9s ease-out infinite }
      @keyframes new { 0%, 26% { opacity: 0 } 31%, 40% { opacity: 1 } 55%, 100% { opacity: 0 } }`,
    body: `<g transform="translate(0 -132)">
  ${box(36, 150, 260, 184, 'class="panel"')}
  ${text(52, 184, 'Session 1', 'class="bold" style="font-size:17px"')}${text(280, 184, 'works', 'class="more" text-anchor="end"')}
  ${rows(36, '')}
  ${box(664, 150, 260, 184, 'class="panel"')}
  ${text(680, 184, 'Session 2', 'class="bold" style="font-size:17px"')}${text(908, 184, 'goes on', 'class="more" text-anchor="end"')}
  ${rows(664, 'b')}
  ${sheet(392, 162, 'opacity="0.35"')}
  ${sheet(386, 172, 'opacity="0.6"')}
  <g>${sheet(380, 182)}
    <g class="new" opacity="0">${box(380, 182, 200, 88, `fill="none" stroke="${c.blue}" stroke-width="3"`)}</g>
    ${text(480, 213, 'a checkpoint', 'class="bold" text-anchor="middle" style="font-size:17px"')}
    ${text(480, 238, 'one commit in', 'class="more" text-anchor="middle"')}
    ${text(480, 258, '.checkpoint/', 'class="mono" text-anchor="middle"')}
  </g>
  <path class="flow" d="M296 240H376"/>${arrow(378, 240, c.blue)}
  <path class="flow" d="M588 240H660"/>${arrow(662, 240, c.blue)}
  ${text(336, 226, 'save', 'class="mono more" text-anchor="middle"')}
  ${text(626, 226, 'brief', 'class="mono more" text-anchor="middle"')}
  <circle class="save" cx="292" cy="240" r="6" fill="${c.blue}" opacity="0"/>
  <circle class="read" cx="596" cy="240" r="6" fill="${c.blue}" opacity="0"/>
  ${text(480, 304, 'its own small git repository', 'class="more" text-anchor="middle"')}
  ${text(480, 324, 'beside your code', 'class="more" text-anchor="middle"')}
  </g>`,
  });
}

function flow(c) {
  const steps = [
    ['Agent', 'writes notes'],
    ['draft.json', 'items and state'],
    ['Filter', 'keys, your rules'],
    ['Commit', '.checkpoint/'],
    ['brief', 'plain text'],
    ['Next agent', 'goes on'],
  ];
  const x = (n) => 24 + n * 158;
  return picture(c, {
    width: 960,
    height: 340,
    title: 'How a checkpoint goes from one agent to the next',
    about: 'The agent writes a draft. A filter leaves out what looks like a key or matches your rules. The rest becomes a commit in .checkpoint/. brief makes plain text of it for the next agent. Only when you push does it go to a server. Checkpoint calls no model.',
    style: `.lit { fill: none; stroke: ${c.blue}; stroke-width: 2.5; opacity: 0 }`,
    moves: `
      .lit { animation: lit 6s ease-in-out infinite }
      @keyframes lit { 0%, 2% { opacity: 0 } 7%, 15% { opacity: 1 } 22%, 100% { opacity: 0 } }
      .out { animation: out 6s ease-in infinite }
      @keyframes out { 0%, 30% { opacity: 0; transform: translateY(0) } 36% { opacity: 1 } 60% { opacity: 0; transform: translateY(-18px) } 100% { opacity: 0 } }`,
    body: `  ${steps
      .map(
        ([name, what], n) => `${box(x(n), 122, 122, 76, 'class="panel"')}<g class="lit" style="animation-delay:${n * 0.75}s">${box(x(n), 122, 122, 76)}</g>
  ${text(x(n) + 61, 154, name, `class="bold${n === 1 ? ' mono' : ''}" text-anchor="middle" style="font-size:16px"`)}${text(x(n) + 61, 178, what, 'class="more" text-anchor="middle" style="font-size:13px"')}
  ${n < steps.length - 1 ? `<path class="flow" d="M${x(n) + 122} 160H${x(n + 1) - 3}"/>${arrow(x(n + 1) - 2, 160, c.blue)}` : ''}`,
      )
      .join('\n  ')}
  ${text(x(0), 44, 'On your computer', 'class="bold" style="font-size:17px"')}
  ${text(936, 44, 'Checkpoint calls no model', 'class="more" text-anchor="end"')}
  <g class="out" opacity="0">${text(x(2) + 61, 100, 'what looks like a key stays out', `text-anchor="middle" style="fill:${c.red}"`)}</g>
  ${text(x(2) + 61, 222, 'before anything', 'class="more" text-anchor="middle" style="font-size:13px"')}
  ${text(x(2) + 61, 240, 'is written', 'class="more" text-anchor="middle" style="font-size:13px"')}
  <path d="M${x(3) + 61} 198V282H${x(4) + 36}" fill="none" stroke="${c.line}" stroke-width="2" stroke-dasharray="5 5"/>${arrow(x(4) + 37, 282, c.more)}
  ${box(x(4) + 40, 254, 240, 58, `fill="none" stroke="${c.line}" stroke-dasharray="5 5"`)}
  ${text(x(4) + 160, 279, 'your server, your other computers', 'text-anchor="middle" style="font-size:13px"')}
  ${text(x(4) + 160, 299, 'only when you push', 'class="more" text-anchor="middle" style="font-size:13px"')}`,
  });
}

/** The made-up day, as the program gives it: every commit, its branch and its parents. */
async function day() {
  const folder = mkdtempSync(join(tmpdir(), 'checkpoint-day-'));
  try {
    const store = join(folder, '.checkpoint');
    execFileSync(process.execPath, [fileURLToPath(new URL('../../examples/load.mjs', here)), store], { stdio: 'pipe' });
    return await graph(openStore(store));
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

function branches(c, commits) {
  const lane = { main: 44, mail: 80, payment: 116 };
  const colour = { main: c.blue, mail: c.green, payment: c.amber };
  const y = (n) => 104 + n * 40;
  const row = new Map(commits.map(({ id }, n) => [id, n]));
  const edges = commits.flatMap((commit, n) =>
    commit.parents.map((parent) => {
      const from = commits[row.get(parent)];
      const [x1, y1, x2, y2] = [lane[from.branch], y(row.get(parent)), lane[commit.branch], y(n)];
      // A branch begins in a curve right behind its parent, and comes back in one right before the merge.
      const side = colour[from.branch === 'main' ? commit.branch : from.branch];
      const path = x1 === x2 ? `M${x1} ${y1}V${y2}` : x2 > x1 ? `M${x1} ${y1}C${x1} ${y1 - 24} ${x2} ${y1 - 16} ${x2} ${y1 - 40}V${y2}` : `M${x1} ${y1}V${y2 + 40}C${x1} ${y2 + 16} ${x2} ${y2 + 24} ${x2} ${y2}`;
      return `<path d="${path}" fill="none" stroke="${side}" stroke-width="2.5"/>`;
    }),
  );
  const last = commits.length - 1;
  return picture(c, {
    width: 960,
    height: y(last) + 36,
    title: 'One made-up day of three agents, as branches of memory',
    about: `A web shop for tea. Work on main, on a branch for the mail and on one for the payment. From the first to the last: ${commits.map(({ title }) => title).reverse().join('. ')}.`,
    style: `.id { font-size: 13px } .time { font-size: 13px }`,
    moves: `
      .row { animation: row 14s ease-out infinite backwards }
      @keyframes row { 0% { opacity: 0.12 } 3%, 93% { opacity: 1 } 97%, 100% { opacity: 0.12 } }`,
    body: `  ${['main', 'mail', 'payment'].map((name, n) => `<circle cx="${40 + n * 104}" cy="42" r="6" fill="${colour[name]}"/>${text(54 + n * 104, 47, name, 'class="mono"')}`).join('')}
  ${text(920, 47, 'one made-up day, oldest at the bottom', 'class="more" text-anchor="end"')}
  ${edges.join('\n  ')}
  ${commits
    .map(({ id, title, branch, happened }, n) => {
      const merge = commits[n].parents.length > 1;
      return `<g class="row" style="animation-delay:${((last - n) * 0.4).toFixed(1)}s"><circle cx="${lane[branch]}" cy="${y(n)}" r="${merge ? 9 : 7}" fill="${merge ? c.bg : colour[branch]}" stroke="${colour[branch]}" stroke-width="3"/>${text(152, y(n) + 5, id.slice(0, 10), 'class="mono more id"')}${text(262, y(n) + 5, title, 'style="font-size:16px"')}${text(920, y(n) + 5, happened.to.slice(11, 16), 'class="mono more time" text-anchor="end"')}</g>`;
    })
    .join('\n  ')}`,
  });
}

function inside(c) {
  const files = [
    ['checkpoint.json', 'title, agent, branch, time'],
    ['state.md', 'where the work stands now'],
    ['items.jsonl', 'one item on each line'],
  ];
  const kinds = [
    ['goal', 'open-shop', 'what it is all for', c.blue],
    ['task', 'test-order', 'work, and how far it is', c.blue],
    ['question', 'shipping-cost', 'asked, maybe not yet answered', c.blue],
    ['decision', 'no-account', 'what was chosen, and why', c.violet],
    ['rule', 'ask-little', 'how to do it from now on', c.violet],
    ['fact', 'tea-count', 'how something is', c.green],
    ['lesson', 'mail-retry', 'learned from a mistake', c.amber],
  ];
  const y = (n) => 98 + n * 46;
  return picture(c, {
    width: 960,
    height: 430,
    title: 'What is inside a checkpoint',
    about: `A checkpoint is a commit with three files: ${files.map(([name, what]) => `${name} (${what})`).join(', ')}. The items are of seven kinds: ${kinds.map(([kind]) => kind).join(', ')}.`,
    style: `.lit { opacity: 0 }`,
    moves: `
      .lit { animation: lit 10.5s ease-in-out infinite }
      @keyframes lit { 0%, 1% { opacity: 0 } 4%, 11% { opacity: 1 } 15%, 100% { opacity: 0 } }`,
    body: `  ${text(36, 52, 'One save is one commit', 'class="bold" style="font-size:18px"')}
  ${text(356, 52, 'Seven kinds of item', 'class="bold" style="font-size:18px"')}
  ${text(924, 52, 'from the made-up day', 'class="more" text-anchor="end"')}
  ${files.map(([name, what], n) => `${box(36, 76 + n * 104, 250, 84, 'class="panel"')}${text(56, 112 + n * 104, name, 'class="mono bold" style="font-size:17px"')}${text(56, 140 + n * 104, what, 'class="more"')}`).join('\n  ')}
  <path class="flow" d="M286 326H320V${y(0)}M320 ${y(0)}V${y(6)}"/>
  ${kinds
    .map(
      ([kind, name, what, colour], n) => `${box(356, y(n) - 20, 568, 40, 'class="panel"')}<g class="lit" style="animation-delay:${n * 1.5}s">${box(356, y(n) - 20, 568, 40, `fill="none" stroke="${colour}" stroke-width="2.5"`)}</g>
  <path d="M320 ${y(n)}H356" stroke="${c.line}" stroke-width="2"/><circle cx="376" cy="${y(n)}" r="5" fill="${colour}"/>
  <text x="394" y="${y(n) + 5}" class="mono"><tspan style="fill:${colour}">${kind}</tspan>:${name}</text>${text(908, y(n) + 5, what, 'class="more" text-anchor="end"')}`,
    )
    .join('\n  ')}`,
  });
}

/** What the example under "By hand" in the README prints. The id and the date are those of one run. */
export const SESSION = [
  ['$ checkpoint init'],
  ['Made a store in .checkpoint.'],
  ['$ checkpoint save draft.json'],
  ['Saved 3e6c15b71f on main: Invite mails are planned (2 new)'],
  ['$ checkpoint brief'],
  ['# Notes from the work so far'],
  ['…', 'more'],
  ['## Open work'],
  ['- [task:invite-mail] Send the invite mails.'],
  ['## Decisions'],
  ['- [decision:plain-text] Mails are plain text. Why: Mails with pictures'],
  ['  land in the spam folder. Ingrid, 2027-01-02: "No pictures please."'],
];

/** A terminal is dark in both themes. */
function terminal(c) {
  const y = (n) => 82 + n * 28;
  const when = [2, 9, 16, 26, 36, 43, 47, 50, 54, 60, 64, 68];
  return picture(c, {
    width: 960,
    height: 424,
    title: 'Save the notes, and read the brief',
    about: SESSION.map(([line]) => line.trim()).join(' / '),
    style: `.t { font-family: ${MONO}; font-size: 15px; white-space: pre } .cmd { font-weight: 600 }`,
    moves: `
      ${SESSION.map((_, n) => `.l${n} { animation: l${n} 14s linear infinite } @keyframes l${n} { 0%, ${when[n]}% { opacity: 0 } ${when[n] + 1}%, 95% { opacity: 1 } 98%, 100% { opacity: 0 } }`).join('\n      ')}
      .caret { animation: blink 1s steps(1) infinite }
      @keyframes blink { 50% { opacity: 0 } }`,
    body: `  <circle cx="30" cy="28" r="6" fill="${c.red}"/><circle cx="52" cy="28" r="6" fill="${c.amber}"/><circle cx="74" cy="28" r="6" fill="${c.green}"/>
  ${text(480, 33, 'a made-up project', 'class="more" text-anchor="middle" style="font-size:13px"')}
  <path d="M1 52H959" stroke="${c.border}"/>
  ${SESSION.map(([line, kind], n) => {
    const command = line.startsWith('$ ');
    const colour = command ? c.fg : kind === 'more' || line.startsWith('  ') || line.startsWith('- ') ? c.more : line.startsWith('#') ? c.blue : c.green;
    const words = command ? `<tspan style="fill:${c.green}">$ </tspan>${esc(line.slice(2))}` : esc(line);
    return `<text x="28" y="${y(n)}" class="t l${n}${command ? ' cmd' : ''}" style="fill:${colour}" xml:space="preserve">${words}</text>`;
  }).join('\n  ')}
  <rect class="caret" x="28" y="${y(SESSION.length) - 14}" width="9" height="17" fill="${c.fg}"/>`,
  });
}

const commits = await day();
for (const [name, draw] of Object.entries({ hero, flow, branches: (c) => branches(c, commits), inside })) {
  writeFileSync(new URL(`${name}-light.svg`, here), draw(LIGHT));
  writeFileSync(new URL(`${name}-dark.svg`, here), draw(DARK));
}
writeFileSync(new URL('terminal.svg', here), terminal(DARK));
