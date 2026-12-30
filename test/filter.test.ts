import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { makeFilter } from '../src/filter/filter.ts';
import { compileRules } from '../src/filter/rules.ts';
import { looksLikeKey } from '../src/filter/shapes.ts';
import { brief, merge, rebuildEvents, save, show, startBranch, takeBack, verify, type Saved, type Store } from '../src/index.ts';
import { allObjects, cli, draft, newStore, refusal, task, SLOWER } from './help.ts';

// Built from parts: a whole one in this file would set off every secret scanner.
const letters = 'q7Zr2Lm9Xv4Tb8Nc1Wd6Yk3Hf5';
const join2 = (...parts: string[]): string => parts.join('');
const key = join2('gh', 'p_', letters, letters.slice(0, 10));
const secretMatter = 'Blue Heron';

const keys: [string, string][] = [
  ['a private key', join2('-----BEGIN ', 'RSA PRIVATE', ' KEY-----')],
  ['Amazon', join2('AK', 'IA', 'Q7ZR2LM9XV4TB8NC')],
  ['GitHub', key],
  ['a model provider', join2('s', 'k-', 'ant-', letters)],
  ['Stripe', join2('sk', '_live_', letters)],
  ['Slack', join2('xo', 'xb-', '1234567890-', letters)],
  ['Google', join2('AI', 'za', letters, 'abcdefghi')],
  ['npm', join2('np', 'm_', letters, letters.slice(0, 10))],
  ['a web token', join2('ey', 'J', letters, '.ey', 'J', letters, '.x')],
  ['NAME=value', join2('DB_PASS', 'WORD=hunter2')],
  ['NAME = "value"', join2('STRIPE_', 'KEY = "abc"')],
  ['a password after a colon', join2('pass', 'word: hunter2')],
  ['a password in prose', join2('The pass', 'word is hunter2')],
  ['JSON', join2('"client_sec', 'ret": "whatever"')],
  ['a bearer', join2('Authorization: Bea', 'rer ', letters)],
  ['a login in an address', join2('postgres://shop:', 'hunter', '@db.example/shop')],
  ['a long string beside a word', join2('the to', 'ken we got was ', letters)],
  ['a long string before the word', join2(letters, ' (api ', 'key)')],
  ['hidden by an invisible letter', join2('gh\u200bp_', letters)],
  ['hidden by a letter that few know', join2('gh\u2063p_', letters)],
];
const word = join2('Tr0ub', '4dor&3');
/** The ways in which people write a password. */
const passwords = [
  `The password is ${word}.`,
  `The password for the admin page is ${word}.`,
  `Password for the shop: ${word}`,
  `Password (shop): ${word}`,
  `The password of the mail server was set to ${word}.`,
  `The password is now "${word}".`,
  `I set the new password ${word} for the shop.`,
  `Use ${word} as the password.`,
  `Login: admin / ${word}`,
  `pw: ${word}`,
  'export DB_PASS=x1y2z3',
  'PIN: 4711',
  'Run it with --password x1y2z3',
  'curl -u admin:x1y2z3 https://shop.example',
  'mysql -u root -px1y2z3 shop',
  `Das Passwort lautet ${word}`,
  `Passwort für den Server: ${word}`,
  `contraseña: ${word}`,
  `mot de passe : ${word}`,
  'The passwords are x1y2z3 and x4y5z6.',
  'postgres://shop:Tr0ub/4dor@db.example/shop',
  // What stands beside a harmless name is still looked at, and a name alone makes nothing harmless.
  'The password was changed to argon2id4711.',
  'The password is AltGr+S7x9.',
  'token c0a1b2d3e4f5061728394a5b6c7d8e9f0a1b2c33',
  'commit c0a1b2d3e4f5061728394a5b6c7d8e9f0a1b2c33 has the token d4c3b2a1908172635445362718f0e1d2c3b4a596',
  'The token of the request is 3f2b8c9e-1d4a-4c7b-9e8f-0a1b2c3d4e5f.',
  'The api key is commit c0a1b2d3e4f5061728394a5b6c7d8e9f0a1b2c334567',
];
const harmless = [
  'The key decision is to send plain mails.',
  'The token check is done, 1200 tokens were used.',
  'inputTokens: 4096, outputTokens=512',
  'input_tokens: 4096, output_tokens=512, cached_tokens: 900000',
  'Refresh tokens last for 30 days.',
  'Who keeps the password: the shop or the customer?',
  'See https://shop.example/docs/invite-mail?page=2 and mail@shop.example.',
  'Commit 3f2a9c4d5e6f7a8b9c0d1e2f3a4b5c6d7e8f9a0b is on main.',
  'git@github.com:example/shop.git',
  'The monkey=banana test is green.',
  'The token stands at the top of the list.',
  'Password reset: B-12',
  'The key for the back door is under the mat.',
  'tokens: 295,000 in',
  'The password for the shop is kept by Osman.',
  'The password is case-sensitive.',
  'The token for the mail server is read-only.',
  'The token for the test is a 30-day one, the other token is 30-day too.',
  'The password was 2026-03-02 for the last time asked for.',
  'The password was changed on 2026-03-02, see B-1234.',
  'First pass: 120,000 rows, second pass: 2026-01-05.',
  'The secret of good tea is water at 80 degrees.',
  'The access key to the cellar: see B-1234.',
  'The API key for the map is still missing.',
  'Take the new card as the key.',
  'The flag --password takes a word, and mysql -u root -p asks for one.',
  'Who has the password: Ingrid or Osman?',
  'The picture is at http://127.0.0.1:3000/tea@2x.png.',
  'Login: page / B-12',
  'The pin is 4711 millimetres from the edge.',
  'The refresh token 2026-01-05T09:00:00Z was the last one.',
  'The password policy: 12 letters or more.',
  'The password was changed to argon2id hashing in PR #90210.',
  'The password is SHA-256 of nothing, and the secret is now AES-256-GCM.',
  'The access key is AltGr+S on this keyboard, the other access key is Ctrl+Shift+F5.',
  'commit c0a1b2d3e4f5061728394a5b6c7d8e9f0a1b2c33 token refresh fixed',
  'The token refresh came with commit `c0a1b2d3e4f5061728394a5b6c7d8e9f0a1b2c33`.',
  'auth token issued request 3f2b8c9e-1d4a-4c7b-9e8f-0a1b2c3d4e5f',
  'token expired, user=4711 requestId=3f2b8c9e-1d4a-4c7b-9e8f-0a1b2c3d4e5f',
  'Deploy key added: SHA256:mAdEuP7kQ2vX9bT4sLw0RzY6cHfJ1nGpDaK8eBiUoWx',
];

test('the shapes of keys are found, plain sentences pass', () => {
  const { hit } = makeFilter([]);
  for (const [name, text] of keys) assert.equal(hit(text), 'keys', name);
  for (const text of passwords) assert.equal(hit(text), 'keys', text);
  for (const text of harmless) assert.equal(hit(text), null, text);
  assert.equal(looksLikeKey(''), false);
});

test('a long strange text does not keep the filter busy', () => {
  const { state } = makeFilter([]);
  for (const piece of ['token', 'a+', 'A_', 'password is ', '-----BEGIN ', 'key ', 'Ab1', 'x://', 'x://a:b', 'password for ', 'password (', 'curl -u ', 'mysql -p', 'login: a / ', 'a1b2c3 as the ', 'pw: ']) {
    const start = performance.now();
    state(piece.repeat(100_000 / piece.length));
    assert.ok(performance.now() - start < 1000 * SLOWER, piece);
  }
});

test("the owner's words match whole words, in any case and across line breaks", () => {
  const { hit } = makeFilter(compileRules({ rules: [{ name: 'client', words: [secretMatter, 'Ada'], patterns: ['project-\\d{4}'] }] }));
  for (const text of ['We work for BLUE HERON.', 'blue-heron.example', 'blue\nheron', 'blue_heron_mail', 'ＢＬＵＥ heron', 'blue\u200b heron', 'Ada said so', 'project-1234']) assert.equal(hit(text), 'rules', text);
  for (const text of ['Canada is far.', 'A blue bird and a heron.', 'project-12']) assert.equal(hit(text), null, text);
});

test("a letter that nobody sees hides none of the owner's words", () => {
  const { hit } = makeFilter(compileRules({ rules: [{ name: 'client', words: [secretMatter] }] }));
  for (const unseen of ['\u00ad', '\u034f', '\u061c', '\u180e', '\u200b', '\u200d', '\u202e', '\u2063', '\u206a', '\u3164', '\ufe0f', '\ufeff', '\ufff9', '\u{1d173}', '\u{e0061}', '\u{e0100}']) {
    assert.equal(hit(`We work for blue her${unseen}on.`), 'rules', unseen.codePointAt(0)!.toString(16));
  }
});

test("the owner's words are found where no space stands beside them", () => {
  const { hit, state } = makeFilter(compileRules({ rules: [{ name: 'client', words: ['青鷺', '山田 太郎', 'Heron', '헤론', 'นกกระสา'] }] }));
  const found = ['青鷺の注文です', 'No3青鷺', '青鷺3件', '注文は青鷺へ', '青\n鷺', '山田太郎さん', '山田 太郎', 'Heronの注文', '注文はHERON様', '헤론의 주문', 'Heron의 주문', 'คำสั่งซื้อของนกกระสาวันนี้'];
  for (const text of found) assert.equal(hit(text), 'rules', text);
  for (const text of ['青い鷺', '山田さんと太郎さん', 'Heronsの注文', 'การส่งนก']) assert.equal(hit(text), null, text);
  assert.equal(state('注文は三件です。青鷺の分は木曜日です。残りは金曜日です。'), '注文は三件です。残りは金曜日です。');
});

test('in the state only the sentence goes', () => {
  const clean = (text: string): string => makeFilter(compileRules({ rules: [{ name: 'client', words: [secretMatter] }] })).state(text);
  assert.equal(clean(`It stands. We used ${key} for it. It goes on.`), 'It stands. It goes on.');
  assert.equal(clean('It stands.\n\n- one\n- for Blue Heron\n- two'), 'It stands.\n\n- one\n- two');
  assert.equal(clean('It is for Blue\nHeron. It goes on.'), 'It goes on.');
  assert.equal(clean(`Before.\n\n${keys[0]![1]}\n${letters}\n${letters}\n${join2('-----END ', 'RSA PRIVATE KEY-----')}\n\nAfter.`), 'Before.\n\nAfter.');
  assert.equal(clean(`Before.\n\n${keys[0]![1]}\n${letters}\nno end`), 'Before.');
  assert.equal(clean(join2('First.\n\n## To', 'ken\n\n', letters, '\n\nLast.')), 'First.\n\nLast.');
});

test('of the lines only the one with a hit goes, and all when only together they give one', () => {
  const clean = (lines: string[]): unknown => {
    const filter = makeFilter(compileRules({ rules: [{ name: 'client', words: [secretMatter] }] }));
    return [(filter.draft({ envelope: { lines } }) as { envelope: { lines: string[] } }).envelope.lines, filter.leftOut];
  };
  assert.deepEqual(clean(['It stands.', `Use ${key}.`, 'For Blue Heron.', 'It goes on.']), [['It stands.', 'It goes on.'], { keys: 1, rules: 1 }]);
  assert.deepEqual(clean(['This is for Blue', 'Heron flies on.']), [[], { keys: 0, rules: 1 }]);
});

/** Everything that is in the store: all objects, and every file as it lies there. */
async function everything(store: Store): Promise<string> {
  const files = readdirSync(store.dir, { recursive: true, encoding: 'utf8' }).filter((name) => statSync(join(store.dir, name)).isFile() && name !== 'rules.json');
  return [await allObjects(store), ...files, ...files.map((name) => readFileSync(join(store.dir, name), 'latin1'))].join('\n');
}

const withRules = async (): Promise<Store> => {
  const store = await newStore();
  writeFileSync(join(store.dir, 'rules.json'), JSON.stringify({ rules: [{ name: 'client', words: [secretMatter] }] }));
  return store;
};
const noTrace = (text: string, place: string): void => {
  for (const piece of [key, letters, 'Heron', 'heron', 'client']) assert.equal(text.includes(piece), false, `${place} holds a trace`);
};

type Outcome = [Saved | null, Error | null];

test('a key and a private sentence in every place of a draft leave no trace', async () => {
  const good = JSON.stringify({ ...draft('Good', [task('a', 'Do a.', { quote: 'Do it.', reason: 'Because.', source: ['turn-1'], supersedes: ['task:old'], contradicts: ['task:other'], changed_by: 'mailer' })]), envelope: { ...draft('Good').envelope, lines: ['It goes on.'], format: 'checkpoint/0.1', branch: 'main', session: 's', source: { kind: 'chat', session: 's', from: 'x', to: 'y' }, happened: { from: '2026-01-05T09:00:00Z', to: '2026-01-05T09:10:00Z' }, recorded: '2026-01-05T09:11:00Z', time: { worked_ms: 1 }, use: { turns: 1 } } });
  const places: (string | number)[][] = [];
  (function collect(value: unknown, path: (string | number)[]): void {
    if (typeof value !== 'object' || value === null) return void places.push(path);
    for (const [name, part] of Object.entries(value)) collect(part, [...path, Array.isArray(value) ? Number(name) : name]);
  })(JSON.parse(good), []);
  assert.equal(places.length, 26);

  const store = await withRules();
  let saved = 0;
  for (const place of places) {
    for (const text of [`Look: ${key} there.`, `This is for ${secretMatter} only.`, key, 'task:blue-heron']) {
      const spoiled = JSON.parse(good);
      const last = place.at(-1)!;
      const part = place.slice(0, -1).reduce((inner, name) => inner[name], spoiled);
      part[last] = text;
      // Also as the name of a field.
      const named = JSON.parse(good);
      place.slice(0, -1).reduce((inner, name) => inner[name], named)[text] = 1;
      // A list has no names of fields.
      for (const input of typeof last === 'number' ? [spoiled] : [spoiled, named]) {
        const where = `${place.join('.')} with ${input === spoiled ? 'the text' : 'the name'}`;
        const [result, error] = await save(store, input).then((made): Outcome => [made, null], (reason: Error): Outcome => [null, reason]);
        noTrace(JSON.stringify(result) + String(error?.stack), where);
        // An item goes as a whole before its form is looked at, so a hit in it never stops the saving.
        if (place[0] === 'items') assert.equal(error, null, where);
        if (result) {
          assert.ok(result.left_out.keys + result.left_out.rules > 0, where);
          saved++;
        }
      }
    }
  }
  assert.ok(saved > 40);
  noTrace(await everything(store), 'the store');
  await rebuildEvents(store);
  noTrace(await everything(store), 'the events');
  noTrace((await brief(store)).text, 'the brief');
  assert.deepEqual((await verify(store)).problems, []);
});

test('the command says only how many pieces were left out', async () => {
  const store = await withRules();
  const input = JSON.stringify(draft('Mails', [task('a', `Use ${key}.`), task('b', 'For Blue Heron.'), task('c')], {}, `Good. The key is ${key}.`));
  const { code, out, err } = await cli(['save', '--store', store.dir], { input });
  assert.equal(code, 0);
  assert.match(out, /The filter left out 3 pieces: 2 looked like a key, 1 by your own rules\./);
  noTrace(out + err, 'the output');
  const { envelope, items, state } = await show(store);
  assert.deepEqual([envelope.left_out, items.map((item) => item.id), state], [{ keys: 2, rules: 1 }, ['task:c'], 'Good.\n']);
  for (const broken of [`{"envelope": ${key}}`, `${key}`, `{"state": "Blue Heron`]) {
    const failed = await cli(['save', '--store', store.dir], { input: broken, env: { CHECKPOINT_DEBUG: '1' } });
    assert.equal(failed.code, 1);
    noTrace(failed.out + failed.err, 'the error');
  }
});

test('other ways in are filtered too: a branch, a reason, a title, a state, a handover, a resolver', async () => {
  const store = await withRules();
  await save(store, draft('First', [task('a')]));
  assert.equal((await refusal(startBranch(store, 'blue-heron'))).code, 'REFUSED');
  assert.equal((await refusal(save(store, draft('x'), { branch: 'blue-heron' }))).code, 'REFUSED');
  assert.equal((await refusal(brief(store, { for: 'Blue Heron' }))).code, 'REFUSED');
  await startBranch(store, 'side');
  await save(store, draft('Ours', [task('a', 'Ours.')]));
  await save(store, draft('Theirs', [task('a', 'Theirs.')]), { branch: 'side' });
  assert.equal((await refusal(merge(store, 'side', { resolve: ({ ours }) => ({ ...ours!, text: `Use ${key}.` }) }))).code, 'REFUSED');
  const merged = await merge(store, 'side', { take: 'both', title: secretMatter, state: `Fine. ${key}`, agent: { name: 'Blue Heron' } });
  assert.deepEqual(merged.result === 'merged' && merged.left_out, { keys: 1, rules: 2 });
  const back = await takeBack(store, 'task:a', { reason: 'Blue Heron said so.' });
  assert.deepEqual(back.left_out, { keys: 0, rules: 1 });
  noTrace(await everything(store), 'the store');
});

test('rules that cannot be read stop the writing, and no message repeats them', async () => {
  const store = await newStore();
  const bad = [`{"rules": [${key}`, { rules: 'Blue Heron' }, { rules: [{ name: 'Blue Heron' }] }, { rules: [{ name: 'x', patterns: ['Blue Heron('] }] }, { rules: [{ name: 'x', words: ['a'], heron: 1 }] }, { rules: [{ name: 'x', words: ['--'] }] }];
  for (const rules of bad) {
    writeFileSync(join(store.dir, 'rules.json'), typeof rules === 'string' ? rules : JSON.stringify(rules));
    const { code, message } = await refusal(save(store, draft('x')));
    assert.equal(code, 'RULES');
    noTrace(message, 'the message');
  }
});

test('verify finds what a rule of today forbids in a checkpoint of yesterday, without saying what', async () => {
  const store = await newStore();
  await save(store, draft('First', [task('a', 'For Blue Heron.')]));
  assert.equal((await verify(store)).ok, true);
  writeFileSync(join(store.dir, 'rules.json'), JSON.stringify({ rules: [{ name: 'client', words: [secretMatter] }] }));
  const { problems } = await verify(store);
  assert.match(problems[0]!.problem, /The filter finds 1 piece in it/);
  noTrace(problems[0]!.problem, 'the problem');
});

test('a word of nothing but letters that nobody sees is no word, because it would stand in every text', () => {
  for (const word of ['\u3164', '\u115f\u1160', '\uffa0']) assert.throws(() => compileRules({ rules: [{ name: 'x', words: [word] }] }), /has a word without letters/);
});
