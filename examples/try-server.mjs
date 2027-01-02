// Sends the made-up pushes of examples/cases to a server and names each one where its answer is another than the right one,
// or where `checkpoint fetch` does something else with it than the server:
//   node examples/try-server.mjs <address of a project> --key-file <file> [--second-key-file <file>] [--own] [--also-here]
// Needs `npm run build` first. What the server lets in stays there, so use a project that was made for this. One that has
// other lines, as far as your key can see, is left alone, unless `--also-here` says that they may stand beside them. The
// own place of somebody else is closed to your key. `--second-key-file` names the key of another person in the same project,
// and tries just that. `--own` is for a server that has no shared place: all goes to yours.
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import { addRemote, branchFault, fetchFrom, initStore } from '../dist/index.js';

/** Only these are printed: anything else that a server says could hold the key. */
const CODES = ['line-moved', 'not-after-end', 'too-large', 'too-many', 'place-full', 'too-many-lines', 'too-many-pushes', 'parent-missing', 'removed', 'bad-push', 'not-whole', 'secret', 'shut', 'away', 'busy', 'not-known', 'unreadable'];
const PATIENCE = 30_000;

/** Ctrl-C ends whatever is waiting, so that the folder of the call goes too. */
const stop = new AbortController();
for (const name of ['SIGINT', 'SIGTERM']) process.once(name, () => stop.abort());

/** Each case with a line of its own that this server has never seen. Without a shared place nobody looks for keys, and all else is tried in the own one. */
function readCases(run, own) {
  const folder = new URL('./cases/', import.meta.url);
  const names = readdirSync(folder).filter((name) => name.endsWith('.json')).sort();
  const cases = names.map((file) => {
    const name = file.slice(0, -'.json'.length);
    const text = readFileSync(new URL(file, folder), 'utf8');
    return { name, ...JSON.parse(text.replaceAll('~~', '').replaceAll('<line>', `try-${run}/${name}`)) };
  });
  return own ? cases.filter(({ answer }) => answer.code !== 'secret').map(inOwn) : cases;
}
/** A `whose` that is wrong or left out stays as it is. */
function inOwn({ before, push, get, ...more }) {
  const move = (one) => (one.whose === 'shared' ? { ...one, whose: 'own' } : one);
  return { ...more, ...(before && { before: before.map(move) }), ...(push && { push: move(push) }), ...(get && { get: get.replace('whose=shared', 'whose=own') }) };
}

/** One request. A server that says 429 gets its pause, up to three times. */
async function ask(address, key, body) {
  const request = { redirect: 'manual', headers: { authorization: `Bearer ${key}` }, ...(body !== undefined && { method: 'POST', body }) };
  if (body !== undefined) request.headers['content-type'] = 'application/json';
  for (let tries = 0; ; tries++) {
    let response, text;
    try {
      response = await fetch(address, { ...request, signal: AbortSignal.any([stop.signal, AbortSignal.timeout(PATIENCE)]) });
      text = await response.text();
    } catch {
      stop.signal.throwIfAborted();
      return { status: null, body: {} };
    }
    if (response.status !== 429 || tries === 3) return { status: response.status, body: readObject(text) };
    await wait(Math.min(Number(response.headers.get('retry-after')) || 60, 180) * 1000, undefined, { signal: stop.signal });
  }
}
function readObject(text) {
  try {
    return Object(JSON.parse(text));
  } catch {
    return {};
  }
}
const said = ({ status, body }) => (status === null ? 'no answer' : `${status}${body.code === undefined ? '' : ` ${CODES.includes(body.code) ? body.code : 'and a code that no paper has'}`}`);
const taken = ({ status }) => status === 200 || status === 201;

/** What is wrong with the answer itself, or null. */
function wrongAnswer({ answer }, got) {
  const right = said({ status: answer.status, body: answer });
  const same = answer.status === 200 ? taken(got) : got.status === answer.status && got.body.code === answer.code;
  if (!same) return `It answers ${said(got)}, and right is ${right}.`;
  const other = Object.keys(answer).filter((field) => !['status', 'code'].includes(field) && got.body[field] !== answer[field]);
  if (answer.status === 200 && got.body.stored !== true) other.push('stored');
  if (answer.status === 200 && !Array.isArray(got.body.noText)) other.push('noText');
  return other.length > 0 ? `It answers ${right}, as it should, but ${other.map((field) => `\`${field}\``).join(' and ')} in it is not right.` : null;
}

/** What the program itself makes of these places, by the name of the line. */
async function fetchAll(address, file, asked) {
  const folder = mkdtempSync(join(tmpdir(), 'checkpoint-try-'));
  try {
    const store = await initStore(join(folder, 'store'));
    addRemote(store, 'tried', address, file);
    const places = {};
    for (const whose of asked) {
      try {
        places[whose] = new Map((await fetchFrom(store, { shared: whose === 'shared', signal: stop.signal })).lines.map((line) => [line.line, line]));
      } catch (error) {
        stop.signal.throwIfAborted();
        places[whose] = error.message;
      }
    }
    return places;
  } finally {
    rmSync(folder, { recursive: true, force: true, maxRetries: 3 });
  }
}

/** What `fetch` says against the server, or null. */
function wrongFetch({ push, answer, fetch: right }, got, places) {
  if (!push) return null;
  const whose = push.whose ?? 'own';
  if (!taken(got)) return right === 'takes' ? '`fetch` would take it, so a push that is right does not work here.' : null;
  if (!(places[whose] instanceof Map)) return null; // Said once for all, or no place has this name.
  const line = places[whose].get(push.line);
  // It names a line that no line can be in its own way, shorter or with a letter written out.
  if (!line && right === 'refuses') return 'It lets this in, and `fetch` brings no line of this name to anybody.';
  if (!line) return `It says that it stored this, and the list has no line ${push.line}.`;
  if (whose === 'own' && places.shared instanceof Map && places.shared.has(push.line)) return 'It was for the own place, and everybody can read it.';
  const comes = !['refused', 'incomplete'].includes(line.state);
  // One case is right for a server and not for `fetch`.
  if (right === 'refuses' && !comes) return answer.status === 200 ? null : `It lets this in, and \`fetch\` brings it to nobody: ${line.problem ?? 'something on the line is missing.'}`;
  if (!comes) return `It is right, and \`fetch\` does not bring it: ${line.problem ?? 'something on the line is missing.'}`;
  return right === 'refuses' ? '`fetch` brings it, and it should not.' : null;
}

/** What a right server keeps of the cases, and that nothing takes away again. */
function writeKept(cases, onlyOwn) {
  const places = { shared: { lines: new Set(), ids: new Set() }, own: { lines: new Set(), ids: new Set() } };
  for (const { before = [], push, answer } of cases) {
    for (const one of [...before, ...(push && answer.status === 200 ? [push] : [])]) {
      const { lines, ids } = places[one.whose ?? 'own'];
      lines.add(one.line);
      one.checkpoints.forEach(({ id }) => ids.add(id));
    }
  }
  const [shared, own] = [places.shared, places.own].map(({ lines, ids }) => `${lines.size} lines with ${ids.size} checkpoints`);
  if (onlyOwn) return `${cases.length} made-up requests go to this server now, all to your own place. It keeps ${own} there. A server that lets in too much keeps more. No command takes them away again.`;
  return `${cases.length} made-up requests go to this server now. It keeps ${shared} in the shared place, where everybody in the project gets them, and ${own} in yours. A server that lets in too much keeps more. No command takes them away again. What others have in their own places here, your key cannot see.`;
}

/** The one case that a right server lets in and `fetch` refuses. It stays away for good, and `fetch` says so each time. */
function writeAway(cases, onlyOwn) {
  const { push } = cases.find(({ answer, fetch }) => answer.status === 200 && fetch === 'refuses');
  const away = `From then on your own \`fetch\` from this project names the line ${push.line}, which stays away because a made-up key stands in it, and ends with 1 each time, on each of your computers. Each call of this program leaves one more such line.`;
  if (onlyOwn) return `${away} Your \`pull\` works as before. When the server lets in too much, your \`fetch\` names more lines.`;
  return `${away} Your \`fetch --shared\` and your \`pull\` work as before, and so does all that others in the project call. Only when the server lets in too much, \`fetch --shared\` can end with 1 for everybody.`;
}

/** What the key of another person gets to see of the own place, when all cases are sent. */
async function tryOwnPlaces(address, file, run, cases) {
  const { push } = cases.find(({ name }) => name === 'good-without-whose');
  const key = readFileSync(file, 'utf8').trim();
  const base = address.replace(/\/$/, '');
  const { own } = await fetchAll(address, file, ['own']);
  const problems = [];
  if (!(own instanceof Map) || [...own.keys()].some((line) => line.startsWith(`try-${run}/`))) problems.push('Its own place is not empty, as it should be, or it does not come.');
  const files = await ask(`${base}/${push.to}/files?whose=own`, key);
  if (files.status !== 404) problems.push(`It gets ${said(files)} for the files of a checkpoint in your own place, and right is 404.`);
  const again = await ask(base, key, JSON.stringify(push));
  // A key that may only read has shown enough by now.
  if (again.status !== 403 && (!taken(again) || again.body.already !== false)) problems.push(`It gets ${said(again)} for the first push into a place of its own, and right is 200 with \`already\` false.`);
  return problems;
}

async function main() {
  const { positionals, values } = parseArgs({ allowPositionals: true, options: { 'key-file': { type: 'string' }, 'second-key-file': { type: 'string' }, own: { type: 'boolean', default: false }, 'also-here': { type: 'boolean', default: false } } });
  const [address, ...more] = positionals;
  const file = values['key-file'];
  if (address === undefined || more.length > 0 || file === undefined) throw new Error('Call it like this: node examples/try-server.mjs <address of a project> --key-file <file> [--second-key-file <file>] [--own] [--also-here]');
  const { own, 'second-key-file': second } = values;
  const asked = own ? ['own'] : ['shared', 'own'];
  // The program's own look at the address and the key comes first: no key goes to `http` in the open net or stands in a message.
  const before = await fetchAll(address, file, asked);
  const broken = Object.values(before).find((place) => typeof place === 'string');
  if (broken) throw new Error(`Nothing was sent, because \`fetch\` does not work yet. ${broken}${!own && before.own instanceof Map ? ' A server that has only the own place is tried with --own.' : ''}`);
  if (second !== undefined) {
    const places = await fetchAll(address, second, asked);
    const seen = Object.values(places).find((place) => typeof place === 'string');
    if (seen) throw new Error(`Nothing was sent, because \`fetch\` does not work yet with the second key. ${seen}`);
    // The made-up checkpoints have the same ids in each call, so what an earlier one left there would look like a fault.
    if ([...places.own.keys()].some((line) => /^try-[0-9a-f]{8}\//.test(line))) throw new Error('Nothing was sent. The own place of the second key has lines of an earlier call, so nothing could be told from it. Take the key of a person who has not been tried here, and not a second one of your own.');
  }
  const run = randomBytes(4).toString('hex');
  const cases = readCases(run, own);
  // What an earlier call left is no work of anybody, and neither is a line that no line can be.
  const ours = new Set(cases.map(({ push }) => push?.line));
  const theirs = Object.values(before).flatMap((place) => [...place.keys()]).filter((line) => !/^try-[0-9a-f]{8}\//.test(line) && !ours.has(line) && branchFault(line) === null);
  if (theirs.length > 0 && !values['also-here']) throw new Error(`Nothing was sent. This project is in use: as far as your key can see, it has ${theirs.length} ${theirs.length === 1 ? 'line' : 'lines'} that did not come from here. What is tried stays there for good${own ? '' : ', and everybody in the project gets it'}. Take a project that was made for this, or say --also-here.`);
  console.error(`${writeKept(cases, own)}\n${writeAway(cases, own)}${second === undefined ? '' : '\nOne more line goes to the own place of the second key.'}`);
  const key = readFileSync(file, 'utf8').trim();

  const answers = new Map();
  let silent = 0;
  for (const { name, before: first = [], push, body = JSON.stringify(push), bytes = 0, fill, get } of cases) {
    const base = address.replace(/\/$/, '');
    let failed = null;
    for (const one of first) {
      const got = await ask(base, key, JSON.stringify(one));
      if (!taken(got)) failed ??= got;
    }
    const got = failed ?? (await ask(get === undefined ? base : `${base}${get}`, key, get === undefined ? body.padEnd(bytes, fill) : undefined));
    answers.set(name, { got, failed: failed !== null });
    silent = got.status === null ? silent + 1 : 0;
    if (silent === 3) throw new Error(`The server gave no answer three times, the last time to ${name}.`);
  }

  const places = await fetchAll(address, file, asked);
  let wrong = 0;
  for (const [whose, place] of Object.entries(places)) {
    if (typeof place !== 'string') continue;
    wrong++;
    console.log(`The whole ${whose} place comes to nobody any more. ${place}\n`);
  }
  for (const one of cases) {
    const { got, failed } = answers.get(one.name);
    const problems = failed ? [`It answers ${said(got)} to a push that is right and comes before this one.`] : [wrongAnswer(one, got), wrongFetch(one, got, places)].filter((problem) => problem !== null);
    if (problems.length === 0) continue;
    wrong++;
    console.log([one.name, one.what, `The paper: ${one.rule}`, ...problems].join('\n  ') + '\n');
  }
  if (second !== undefined) {
    // Without the lines of this call in the shared place it is the key of another project, and what it does not see proves nothing.
    const shared = own ? null : (await fetchAll(address, second, ['shared'])).shared;
    if (shared !== null && !(shared instanceof Map && shared.has(`try-${run}/good-two`))) {
      wrong++;
      console.log('The second key does not see the shared place of this project, so it says nothing about the own ones. Take the key of another person in the same project.\n');
    } else {
      const problems = await tryOwnPlaces(address, second, run, cases);
      if (problems.length > 0) {
        wrong++;
        console.log(['The own place of one person is not closed to another one, or both keys are of the same person.', ...problems].join('\n  ') + '\n');
      }
    }
  }
  console.log(wrong === 0 ? `All ${cases.length} cases are as the paper says.` : `${wrong} ${wrong === 1 ? 'thing is' : 'things are'} not as the paper says, out of ${cases.length} cases.`);
  if (own) console.log('This was the own place only. The cases for keys wait until there is a shared one.');
  process.exitCode = wrong === 0 ? 0 : 1;
}
main().catch((error) => {
  console.error(stop.signal.aborted ? 'Stopped. What was sent until then stays there.' : error.message);
  process.exitCode = stop.signal.aborted ? 130 : 2;
});
