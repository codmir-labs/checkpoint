import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { addRemote, branchFault, fetchFrom, pull, push, type Sent } from '../src/index.ts';
import { cases, LINE, RANDOM, textOf } from './cases.ts';
import { cli, folder, newStore, run, SLOWER } from './help.ts';
import { keyFile, madeUpKey, smallServer } from './small-server.ts';
import { key, putOnLine, quick, saveMany, storeAt } from './two-computers.ts';

// The made-up pushes for whoever writes a server, and the program that sends them.

const root = new URL('../../', import.meta.url);
const read = (path: string): string => readFileSync(new URL(path, root), 'utf8');
interface Push {
  whose?: string;
  line: string;
  to: string;
  checkpoints: Sent[];
}

test('the files are those of the tests, each beside a sentence of the papers', () => {
  const names = readdirSync(new URL('examples/cases/', root)).filter((name) => name.endsWith('.json'));
  assert.deepEqual(names.sort(), Object.keys(cases).map((name) => `${name}.json`).sort());
  const papers = read('docs/SERVER.md') + read('docs/FORMAT.md');
  for (const [name, one] of Object.entries(cases)) {
    const text = read(`examples/cases/${name}.json`);
    assert.equal(text, textOf(one), `${name}: call npm run cases`);
    assert.ok(papers.includes(one.rule), `${name}: ${one.rule}`);
    assert.deepEqual(JSON.parse(text.replaceAll('~~', '')), JSON.parse(JSON.stringify(one)), name);
    // Nothing in the files looks like a key to a program that looks for them.
    assert.doesNotMatch(text, /ghp_|password|credentials/);
    assert.equal(text.includes(RANDOM), false, name);
  }
});

test('they say what fetch does with each one that a server lets in', async () => {
  const server = await smallServer(key);
  for (const [name, one] of Object.entries(cases)) {
    if (!one.fetch) continue;
    const all = [...(one.before ?? []), one.push!] as Push[];
    const { whose = 'own', line, to } = all.at(-1)!;
    const sent = all.flatMap(({ checkpoints }) => checkpoints);
    putOnLine(server, line.replace(LINE, name), sent, whose);
    // An old push again moves nothing.
    server.place(whose, key).lines.set(line.replace(LINE, name), { end: one.answer.already ? one.answer.end! : to, moved: '' });
  }
  const store = await storeAt(server);
  const lines = [...(await fetchFrom(store, quick)).lines, ...(await fetchFrom(store, { ...quick, shared: true })).lines];
  const found = new Map(lines.map(({ line, state }) => [line, ['refused', 'incomplete'].includes(state) ? 'refuses' : 'takes']));
  for (const [name, one] of Object.entries(cases)) {
    // Of a name that no line can have it says a shorter one, or with a letter written out.
    if (one.fetch) assert.equal(found.get((one.push as Push).line.replace(LINE, name)) ?? 'refuses', one.fetch, name);
    // What is right comes, and what is wrong in itself comes to nobody.
    if (one.answer.status === 200 && one.push && name !== 'key-in-own') assert.equal(one.fetch, 'takes', name);
  }
});

interface Real {
  addKey(key: string, project: string, person: string, write?: boolean): void;
  listen(): Promise<{ server: Server; addressOf(project: string): string }>;
}
const mine = new URL('examples/server/server.mjs', root);
const program = fileURLToPath(new URL('examples/try-server.mjs', root));
/** The lines and checkpoints that a right server keeps of a place, worked out from the cases. */
const keeps = (place: string): [number, number] => {
  const all = Object.entries(cases).flatMap(([name, { before = [], push, answer }]) => ([...before, ...(push && answer.status === 200 ? [push] : [])] as Push[]).map((one) => ({ ...one, name })));
  const here = all.filter(({ whose = 'own' }) => whose === place);
  return [new Set(here.map(({ line, name }) => line.replace(LINE, name))).size, new Set(here.flatMap(({ checkpoints }) => checkpoints.map(({ id }) => id))).size];
};
const [inShared, inOwn] = [keeps('shared'), keeps('own')];
const kept = `${Object.keys(cases).length} made-up requests go to this server now. It keeps ${inShared[0]} lines with ${inShared[1]} checkpoints in the shared place, where everybody in the project gets them, and ${inOwn[0]} lines with ${inOwn[1]} checkpoints in yours. A server that lets in too much keeps more. No command takes them away again. What others have in their own places here, your key cannot see.\nFrom then on your own \`fetch\` from this project names the line try-*/key-in-own, which stays away because a made-up key stands in it, and ends with 1 each time, on each of your computers. Each call of this program leaves one more such line. Your \`fetch --shared\` and your \`pull\` work as before, and so does all that others in the project call. Only when the server lets in too much, \`fetch --shared\` can end with 1 for everybody.\n`;
/** Runs the program against a server, and looks that the key is not in what it says. */
async function tryAt(address: string, secret: string, ...more: string[]): Promise<{ code: number | null; out: string; err: string; named: string[] }> {
  const temp = folder();
  const ran = await run(process.execPath, [program, address, '--key-file', keyFile(folder(), secret), ...more], { env: { TMPDIR: temp, TEMP: temp } });
  assert.equal(`${ran.out}${ran.err}`.includes(secret), false);
  assert.deepEqual(readdirSync(temp), []);
  // Each call has names of its own.
  return { ...ran, err: ran.err.replace(/try-[0-9a-f]{8}/, 'try-*'), named: ran.out.split('\n').filter((line) => Object.hasOwn(cases, line)).sort() };
}
async function start(file: URL): Promise<{ address: string; secret: string; keyOf: (person: string, project?: string, write?: boolean) => string }> {
  const { CheckpointServer } = (await import(file.href)) as { CheckpointServer: new (folder: string) => Real };
  const real = new CheckpointServer(folder());
  const secret = madeUpKey();
  real.addKey(secret, 'tea-shop', 'ingrid');
  const { server, addressOf } = await real.listen();
  after(() => server.close());
  const keyOf = (person: string, project = 'tea-shop', write = true): string => {
    const other = madeUpKey();
    real.addKey(other, project, person, write);
    return keyFile(folder(), other);
  };
  return { address: addressOf('tea-shop'), secret, keyOf };
}
/** The server of examples/server with other lines in it. */
function without(...changes: [old: string, now: string][]): URL {
  let text = readFileSync(mine, 'utf8').replace("'../../dist/index.js'", JSON.stringify(new URL('dist/index.js', root).href));
  for (const [old, now] of changes) {
    assert.equal(text.split(old).length, 2, old);
    text = text.replace(old, now);
  }
  const file = join(folder(), 'server.mjs');
  writeFileSync(file, text);
  return pathToFileURL(file);
}

test('a server that keeps the paper has nothing to repair, also the second time', async () => {
  const { address, secret } = await start(mine);
  const all = `All ${Object.keys(cases).length} cases are as the paper says.\n`;
  for (let n = 0; n < 2; n++) assert.deepEqual(await tryAt(address, secret), { code: 0, out: all, err: kept, named: [] });
});

test('each check that a server lacks is named by its cases', async () => {
  const file = without(
    ["if (found.kind === 'filter' && whose === 'shared')", 'if (false)'],
    ['branchFault(line) !== null', "typeof line !== 'string'"],
    ['if (from !== null && !leading.has(from))', 'if (false)'],
  );
  const { address, secret } = await start(file);
  const { code, out, named } = await tryAt(address, secret);
  assert.equal(code, 1);
  const wanted = Object.entries(cases).filter(([name, { answer, fetch, push }]) => answer.code === 'secret' || answer.code === 'not-after-end' || (fetch === 'refuses' && answer.code === 'bad-push' && branchFault((push as Push).line.replace(LINE, name)) !== null));
  assert.equal(wanted.length, 28);
  assert.deepEqual(named, wanted.map(([name]) => name).sort());
  assert.match(out, /^line-40-digits\n  It reads like an id\.\n  The paper: .*\n  It answers 200, and right is 422 bad-push\.\n  It lets this in, and `fetch` brings it to nobody: .*\n$/m);
  assert.match(out, /^key-known\n.*\n.*\n  It answers 200, and right is 422 secret\.\n  It lets this in, and `fetch` brings it to nobody: The filter finds .*\n$/m);
  assert.match(out, /^line-not-after-end\n.*\n.*\n  It answers 200, and right is 409 not-after-end\.\n$/m);
  assert.match(out, /28 things are not as the paper says, out of \d+ cases\.\n$/);
});

test('what a language does by itself is named too', async () => {
  const file = without(
    // Go: an unknown field, one in capitals, half of a surrogate pair, and `<` as a number. Python: what is left out reads like null, and `$` is also before a last line feed.
    ["push = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(body));", "push = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(body), (_, value) => (typeof value === 'string' ? value.toWellFormed() : value));\n    if (isObject(push)) push = Object.fromEntries(Object.entries(push).map(([name, value]) => [name.toLowerCase(), value]));"],
    [' || Object.keys(push).some((key) => !FIELDS.includes(key))', ''],
    ["const { whose = 'own', line, from, to, checkpoints } = push;", "const { line, from = null, to, checkpoints } = push;\n  const whose = push.whose ?? 'own';"],
    ['branchFault(line) !== null', "branchFault(String(line).replace(/\\n$/, '')) !== null"],
    ["if (found.kind === 'form')", "if (found.kind === 'form' || /[<>&]/.test(sent.files['items.jsonl']))"],
    // And a database without regard to case, lines that are files, and a stack that is too short.
    ['place.store({ line,', "if ([...place.lines.keys()].some((name) => line !== name && (line.startsWith(`${name}/`) || line.toLowerCase() === name.toLowerCase()))) throw new Error('made up');\n    place.store({ line,"],
    ['  let push;\n', "  let push;\n  if (body.toString('latin1').startsWith('[[')) throw new Error('made up');\n"],
  );
  const { address, secret } = await start(file);
  const { code, out, named } = await tryAt(address, secret);
  assert.equal(code, 1);
  assert.deepEqual(named, ['good-html-letters', 'good-line-and-below', 'good-line-capitals', 'line-line-feed-last', 'request-capital-field', 'request-capital-field-beside', 'request-deep', 'request-half-pair', 'request-unknown-field', 'request-whose-null', 'request-without-from'].sort(), out);
  assert.match(out, /^request-deep\n.*\n.*\n  It answers 503 away, and right is 422 bad-push\.\n$/m);
});

test('the key of a second person says whether the own places are closed to each other', async () => {
  const closed = await start(mine);
  const all = `All ${Object.keys(cases).length} cases are as the paper says.\n`;
  const fine = await tryAt(closed.address, closed.secret, '--second-key-file', closed.keyOf('omar'));
  assert.deepEqual([fine.code, fine.out, fine.err], [0, all, `${kept}One more line goes to the own place of the second key.\n`]);

  const told = 'The own place of one person is not closed to another one, or both keys are of the same person.\n  Its own place is not empty, as it should be, or it does not come.\n  It gets 200 for the files of a checkpoint in your own place, and right is 404.\n  It gets 200 for the first push into a place of its own, and right is 200 with `already` false.\n\n';
  const one = await start(without(['`own-${person}`', "'own-all'"]));
  const open = await tryAt(one.address, one.secret, '--second-key-file', one.keyOf('omar'));
  assert.deepEqual([open.code, open.out], [1, `${told}1 thing is not as the paper says, out of ${Object.keys(cases).length} cases.\n`]);
  // Two keys of one person look the same from here, also where there is no shared place.
  const fresh = await start(mine);
  const same = await tryAt(fresh.address, fresh.secret, '--own', '--second-key-file', fresh.keyOf('ingrid'));
  assert.ok(same.code === 1 && same.out.startsWith(told), same.out);

  // A second call with the same person would find what the first one left, so nothing is sent.
  const again = await tryAt(closed.address, closed.secret, '--second-key-file', closed.keyOf('omar'));
  assert.deepEqual([again.code, again.out], [2, '']);
  assert.match(again.err, /^Nothing was sent\. The own place of the second key has lines of an earlier call, /);
  // A key that may only read shows as much.
  const reads = await tryAt(closed.address, closed.secret, '--second-key-file', closed.keyOf('mei', 'tea-shop', false));
  assert.deepEqual([reads.code, reads.out], [0, all]);

  // A key that sees nothing of this project proves nothing.
  const blind = await start(without(["    const folder = join(this.#folder, project, whose === 'shared' ? 'shared' :", "    const folder = join(this.#folder, project, whose === 'shared' ? (person === 'omar' ? 'other' : 'shared') :"]));
  const nothing = await tryAt(blind.address, blind.secret, '--second-key-file', blind.keyOf('omar'));
  assert.match(nothing.out, /^The second key does not see the shared place of this project, so it says nothing about the own ones\..*\n\n1 thing is not /);
  // And one that does not work at all is found before anything is sent.
  const other = await tryAt(closed.address, closed.secret, '--also-here', '--second-key-file', closed.keyOf('omar', 'book-shop'));
  assert.equal(other.code, 2);
  assert.match(other.err, /^Nothing was sent, because `fetch` does not work yet with the second key\. /);
});

test('the paper names what no case finds', async () => {
  const faults: [says: string, old: string, now: string][] = [
    ['the second page of a list', 'older: at > 0 ? String(at) : null', 'older: null'],
    ['a key that may only read', 'if (!who.write) return', 'if (false) return'],
    ['a refusal to a program that is still sending', 'if (early && size > 4 * this.most.bytes) break;', 'if (early) break;'],
    ['With `--second-key-file` it also tries whether your own place is closed to the key of another person', '`own-${person}`', "'own-all'"],
    ['a fault of the server itself', "return refuse(503, 'away', 'The server cannot store or read at the moment.');", 'return answer(500, {});'],
    ['a place that is full', 'if (!place.hasRoom(this.room, { line, end: to, at, fresh }))', 'if (false)'],
  ];
  const paper = read('docs/SERVER.md');
  for (const [says] of faults) assert.ok(paper.includes(says), says);
  const { address, secret } = await start(without(...faults.map(([, old, now]): [string, string] => [old, now])));
  assert.deepEqual((await tryAt(address, secret)).named, []);
});

test('two cases find what the other keys do not', () => {
  const { first, then } = JSON.parse(read('schema/keys-0.1.json')) as Record<'first' | 'then', { pattern: string; flags: string }[]>;
  const state = (name: string): string => (cases[name]!.push as Push).checkpoints.at(-1)!.files['state.md'];
  const match = (name: string, all = [...first, ...then], word = '\\b'): number => all.filter(({ pattern, flags }) => new RegExp(pattern.replaceAll('\\b', word), flags).test(state(name))).length;
  // Only the part about what looks random is left for it.
  assert.deepEqual([match('key-long-random'), match('key-random')], [0, 1]);
  // In many engines a `\b` knows more letters than those of ASCII.
  const wide = '(?:(?<=[\\p{L}\\w])(?![\\p{L}\\w])|(?<![\\p{L}\\w])(?=[\\p{L}\\w]))';
  const inUnicode = first.map(({ pattern }) => ({ pattern, flags: 'u' }));
  assert.deepEqual(['key-known', 'key-behind-a-letter'].map((name) => [match(name, inUnicode), match(name, inUnicode, wide)]), [[1, 1], [1, 0]]);
});

test('a server that has only the own place is tried with --own', async () => {
  const noShared: [string, string][] = [
    ["!['own', 'shared'].includes(whose)) return nothing();", "whose !== 'own') return nothing();"],
    ['    const place = this.place(project, whose, person);\n    const added', "    if (whose === 'shared') return nothing();\n    const place = this.place(project, whose, person);\n    const added"],
  ];
  const { address, secret } = await start(without(...noShared));
  const refused = await tryAt(address, secret);
  assert.deepEqual([refused.code, refused.out], [2, '']);
  assert.match(refused.err, /^Nothing was sent, .* A server that has only the own place is tried with --own\.\n$/);
  const some = Object.values(cases).filter(({ answer }) => answer.code !== 'secret').length;
  const last = 'This was the own place only. The cases for keys wait until there is a shared one.\n';
  for (let n = 0; n < 2; n++) {
    const { code, out, err } = await tryAt(address, secret, '--own');
    assert.deepEqual([code, out], [0, `All ${some} cases are as the paper says.\n${last}`]);
    assert.match(err, /^\d+ made-up requests go to this server now, all to your own place\. .* names the line try-\*\/key-in-own, /s);
    assert.doesNotMatch(err, /shared/);
  }
  // What it says about the number of lines is so.
  const server = await smallServer(key);
  const { err } = await tryAt(server.address, key, '--own');
  const { lines, all } = server.place('own', key);
  assert.ok(err.includes(`It keeps ${lines.size} lines with ${all.size} checkpoints there.`), err);
  assert.equal(server.place('shared', key).lines.size, 0);
  // And it finds there what it finds in the shared place.
  const bad = await start(without(...noShared, ["if (found.kind === 'form')", "if (found.kind === 'form!')"], ["!['own', 'shared'].includes(whose) || ", '']));
  const { named, out } = await tryAt(bad.address, bad.secret, '--own');
  const wanted = Object.entries(cases).filter(([name, { answer, push }]) => name === 'request-other-whose' || name === 'request-whose-null' || name === 'request-half-pair' || (/^(form|commit|step)-/.test(name) && push && answer.code === 'bad-push'));
  assert.deepEqual(named, wanted.map(([name]) => name).sort());
  assert.match(out, /^form-state-bell\n.*\n.*\n  It answers 200, and right is 422 bad-push\.\n  It lets this in, and `fetch` brings it to nobody: .*\n$/m);
});

test('it names what a server refuses, forgets or shows to everybody, and an answer that is not whole', async () => {
  const file = without(
    ["if (found.kind === 'form') return badPush('This checkpoint does not keep the form.', { ids: [id] });", "if (found.kind === 'form' || sent.files['state.md'] === '') return refuse(422, 'secret', '');"],
    ["const { whose = 'own', line,", "const { whose = 'shared', line,"],
    ['stored: true, already: false, end: to, noText', 'stored: true, already: false, end: to'],
    ["return refuse(409, 'line-moved', 'This line has something newer.', { end });", "return refuse(409, 'line-moved', '', {});"],
  );
  const { address, secret } = await start(file);
  const { out, named } = await tryAt(address, secret);
  assert.ok(['good-first', 'good-state-empty', 'good-without-whose', 'form-state-bell', 'line-moved'].every((name) => named.includes(name)));
  assert.match(out, /^good-first\n.*\n.*\n  It answers 200, as it should, but `noText` in it is not right\.\n$/m);
  assert.match(out, /^good-state-empty\n.*\n.*\n  It answers 422 secret, and right is 200\.\n  `fetch` would take it, so a push that is right does not work here\.\n$/m);
  assert.match(out, /^good-without-whose\n.*\n.*\n.*\n  It says that it stored this, and the list has no line .*\n$/m);
  assert.match(out, /^form-state-bell\n.*\n.*\n  It answers 422 secret, and right is 422 bad-push\.\n$/m);
  assert.match(out, /^line-moved\n.*\n.*\n  It answers 409 line-moved, as it should, but `end` in it is not right\.\n$/m);
});

test('a server that says the key again gets it into no output, and one that falls ends the call', async () => {
  const secret = madeUpKey();
  let falls = false;
  const server = createServer((request, response) => {
    if (request.method === 'GET') return void response.end(JSON.stringify({ whose: new URL(request.url!, 'http://a').searchParams.get('whose'), total: 0, lines: [], rows: [], older: null, gaps: false }));
    if (falls) return void request.socket.destroy();
    response.writeHead(422).end(JSON.stringify({ code: secret, message: secret, end: secret }));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  after(() => server.close());
  const address = `http://127.0.0.1:${(server.address() as AddressInfo).port}/checkpoints`;
  assert.match((await tryAt(address, secret)).out, /It answers 422 and a code that no paper has, and right is 200\./);
  falls = true;
  const { code, err } = await tryAt(address, secret);
  assert.deepEqual([code, err], [2, `${kept}The server gave no answer three times, the last time to ${Object.keys(cases).map((name) => `${name}.json`).toSorted()[2]!.slice(0, -5)}.\n`]);
  assert.equal((await tryAt('http://checkpoints.example/a', secret)).code, 2);
});

test('a project that is in use is left alone, unless somebody says that it may be here', async () => {
  const server = await smallServer(key);
  for (const [whose, line] of [['shared', 'main'], ['own', 'mail']] as const) {
    putOnLine(server, line, [(cases['good-first']!.push as Push).checkpoints[0]!], whose);
    const { code, out, err } = await tryAt(server.address, key);
    assert.deepEqual([code, out, err], [2, '', 'Nothing was sent. This project is in use: as far as your key can see, it has 1 line that did not come from here. What is tried stays there for good, and everybody in the project gets it. Take a project that was made for this, or say --also-here.\n']);
    assert.equal(server.pushes().length, 0);
    server.place(whose, key).lines.clear();
  }
  putOnLine(server, 'main', [(cases['good-first']!.push as Push).checkpoints[0]!], 'shared');
  const { code, err } = await tryAt(server.address, key, '--also-here');
  assert.deepEqual([code, err], [0, kept]);
  assert.ok(server.place('shared', key).lines.has('main'));
  // The program says how much stays, and so it is.
  const [shared, own] = ['shared', 'own'].map((whose) => server.place(whose, key));
  assert.deepEqual([shared!.lines.size, shared!.all.size, own!.lines.size, own!.all.size], [inShared[0] + 1, inShared[1], ...inOwn]);
});

test('the own place of somebody else is closed to the key, and the papers say so', async () => {
  const [ben, anna] = [key, madeUpKey()];
  const server = await smallServer(ben, anna);
  const { lines, all } = server.place('own', anna);
  putOnLine(server, 'main', [(cases['good-first']!.push as Push).checkpoints[0]!]);
  for (const [id, one] of server.place('own', ben).all) all.set(id, one);
  for (const [line, end] of server.place('own', ben).lines) lines.set(line, end);
  server.place('own', ben).lines.clear();
  const { code, err } = await tryAt(server.address, ben);
  assert.deepEqual([code, err], [0, kept]);
  assert.deepEqual([...lines.keys()], ['main']);
  for (const file of ['CHANGELOG.md', 'examples/cases/README.md', 'examples/try-server.mjs']) assert.match(read(file).replaceAll('\n// ', ' '), /as far as your key can see.* own place of somebody else is closed to/, file);
});

test('afterwards only the own fetch of the caller names a line, as the program said', async () => {
  const anna = madeUpKey();
  const server = await smallServer(key, anna);
  const mine = await storeAt(server);
  const hers = await newStore();
  addRemote(hers, 'home', server.address, keyFile(folder(), anna));
  await saveMany(mine, 1);
  await push(mine, quick);
  await push(mine, { ...quick, shared: true });
  await pull(hers, { ...quick, shared: true });
  await push(hers, quick);
  for (const n of [1, 2]) {
    assert.equal((await tryAt(server.address, key, '--also-here')).code, 0);
    const codes: Record<string, number | null> = {};
    for (const [who, store] of [['mine', mine], ['hers', hers]] as const) {
      for (const call of ['fetch', 'fetch --shared', 'pull', 'pull --shared']) {
        const { code, err } = await cli([...call.split(' '), '--store', store.dir]);
        codes[`${who} ${call}`] = code;
        if (who === 'mine' && call === 'fetch') assert.equal(err.match(/^The line try-[0-9a-f]{8}\/key-in-own did not come: /gm)!.length, n);
        else if (code === 0) assert.equal(err, '');
      }
    }
    assert.deepEqual(codes, { 'mine fetch': 1, 'mine fetch --shared': 0, 'mine pull': 0, 'mine pull --shared': 0, 'hers fetch': 0, 'hers fetch --shared': 0, 'hers pull': 0, 'hers pull --shared': 0 });
  }
});

test('a line that no line can be is no work of anybody', async () => {
  const server = await smallServer(key);
  putOnLine(server, '4'.repeat(40), [(cases['good-first']!.push as Push).checkpoints[0]!], 'shared');
  const { code, err } = await tryAt(server.address, key);
  assert.deepEqual([code, err], [0, kept]);
});

test('nothing is sent before fetch works in both places', async () => {
  const server = await smallServer(key);
  for (const whose of ['shared', 'own']) {
    server.trouble = ({ path }) => (path.includes(`whose=${whose}`) ? { do: 'answer', status: 200, body: {} } : null);
    const { code, err } = await tryAt(server.address, key);
    assert.equal(code, 2);
    assert.match(err, /^Nothing was sent, because `fetch` does not work yet\. /);
    assert.equal(server.pushes().length, 0);
  }
});

test('it waits when the server says that it was too often, and goes on', async () => {
  const server = await smallServer(key);
  let first: number | null = null;
  let again = 0;
  server.trouble = ({ method }) => {
    if (method !== 'POST') return null;
    if (first !== null) return (again ||= performance.now() - first), null;
    first = performance.now();
    return { do: 'answer', status: 429, body: {}, headers: { 'retry-after': '1' } };
  };
  assert.deepEqual((await tryAt(server.address, key)).code, 0);
  assert.ok(again >= 950, `${again} ms`);
});

test('an own checkpoint that everybody can read is named', async () => {
  const { address, secret } = await start(without(['place.store({ line, end: to, at, by: person, checkpoints: fresh });', "for (const one of new Set([place, this.place(project, 'shared', person)])) one.store({ line, end: to, at, checkpoints: fresh });"]));
  const { out } = await tryAt(address, secret);
  assert.match(out, /^good-without-whose\n.*\n.*\n  It was for the own place, and everybody can read it\.\n$/m);
});

test('Ctrl-C ends it, whatever it waits for, and its folder goes', async () => {
  for (const at of ['list', 'push', 'wait']) {
    const server = await smallServer(key);
    const temp = folder();
    const child = spawn(process.execPath, [program, server.address, '--key-file', keyFile(folder(), key)], { env: { ...process.env, TMPDIR: temp, TEMP: temp }, stdio: ['ignore', 'ignore', 'pipe'] });
    let err = '';
    child.stderr.on('data', (part) => (err += part));
    const ended = new Promise((resolve) => child.on('close', (code) => resolve(code)));
    await new Promise<void>((resolve) => {
      server.trouble = ({ method }) => {
        if ((method === 'POST') === (at === 'list')) return null;
        if (at === 'list') assert.equal(readdirSync(temp).length, 1);
        setTimeout(resolve, 100);
        return at === 'wait' ? { do: 'answer', status: 429, body: {}, headers: { 'retry-after': '100' } } : { do: 'silent' };
      };
    });
    child.kill('SIGINT');
    // Windows has no signal that a program could hear.
    if (process.platform === 'win32') continue;
    const late = setTimeout(() => child.kill('SIGKILL'), 4000 * SLOWER);
    assert.equal(await ended, 130, at);
    clearTimeout(late);
    assert.match(err, /Stopped\. What was sent until then stays there\.\n$/);
    assert.deepEqual([existsSync(temp), readdirSync(temp)], [true, []], at);
  }
});
