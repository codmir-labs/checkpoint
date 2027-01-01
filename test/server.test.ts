import assert from 'node:assert/strict';
import { chmodSync, cpSync, existsSync, mkdirSync, readFileSync, realpathSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import os from 'node:os';
import { join } from 'node:path';
import { createServer, type AddressInfo } from 'node:net';
import { after, test } from 'node:test';
import { addRemote, brief, openStore, pull, push, remotes, removeRemote, save, verify } from '../src/index.ts';
import { readAddress } from '../src/remote/address.ts';
import { isOpenToOthers } from '../src/remote/key.ts';
import { allObjects, cli, cliFile, draft, folder, newStore, refusal, run, task } from './help.ts';
import { keyFile, madeUpKey, smallServer } from './small-server.ts';
import { key, longStore, quick, saveMany, storeAt } from './two-computers.ts';

const ADDRESS = 'https://checkpoints.example/tea-shop';

test('a server is kept beside the git data, with the path of the key file and not the key', async () => {
  // On a Mac the folder for temporary files is a link, and a program that starts in it hears the real path.
  const cwd = realpathSync(folder());
  await cli(['init'], { cwd });
  const file = keyFile(cwd, key);
  const added = await cli(['remote', 'add', 'home', `${ADDRESS}/`, '--key-file', 'key'], { cwd });
  assert.deepEqual([added.code, added.err], [0, '']);
  const kept = readFileSync(join(cwd, '.checkpoint/servers/home.json'), 'utf8');
  assert.deepEqual(Object.keys(JSON.parse(kept)), ['format', 'address', 'key_file', 'file']);
  const listed = await cli(['remote', 'list'], { cwd });
  assert.equal(listed.out, `home  ${ADDRESS}  key in ${file}\n`);
  assert.deepEqual(JSON.parse((await cli(['remote', 'list', '--json'], { cwd })).out), [{ name: 'home', address: ADDRESS, key_file: file }]);
  assert.equal(statSync(join(cwd, '.checkpoint/servers/home.json')).mode & 0o777, 0o600);
  const store = openStore(join(cwd, '.checkpoint'));
  await save(store, draft('First'));
  assert.doesNotMatch(await allObjects(store), /checkpoints\.example|servers/);
  for (const text of [kept, added.out, listed.out]) assert.ok(!text.includes(key));
  assert.equal((await verify(store)).ok, true);
  assert.equal((await cli(['remote', 'add', 'home', ADDRESS, '--key-file', 'key'], { cwd })).err, 'There is a server "home" already. `checkpoint remote remove home` takes it away.\n');
  assert.equal((await cli(['remote', 'remove', 'home'], { cwd })).out, 'Removed the server home. Your key file and all checkpoints stay.\n');
  assert.ok(existsSync(file));
  assert.equal((await cli(['remote', 'list'], { cwd })).out.startsWith('This store knows no server yet.'), true);
  assert.match((await cli(['push'], { cwd })).err, /^This store knows no server yet\. `checkpoint remote add /);
  assert.match((await cli(['remote', 'remove', 'home'], { cwd })).err, /^There is no server "home"/);
});

test('a key is never repeated, wherever somebody puts it', async () => {
  const cwd = folder();
  await cli(['init'], { cwd });
  keyFile(cwd, key);
  const wrong = [
    ['remote', 'add', 'home', ADDRESS, '--key-file', key],
    ['remote', 'add', 'home', ADDRESS, '--key', key],
    ['remote', 'add', 'home', ADDRESS, `--key=${key}`],
    ['remote', 'add', 'home', ADDRESS, key],
    ['remote', 'add', 'home', ADDRESS, key, '--key-file', 'key'],
    ['remote', 'add', 'home', key, '--key-file', 'key'],
    ['remote', 'add', key, ADDRESS, '--key-file', 'key'],
    ['remote', 'add', 'home', `https://me:${key}@checkpoints.example`, '--key-file', 'key'],
    ['remote', 'add', 'home', `${ADDRESS}?key=${key}`, '--key-file', 'key'],
    ['remote', 'add', 'home', `${ADDRESS}#${key}`, '--key-file', 'key'],
    ['remote', 'remove', key],
    ['push', key],
    ['fetch', `${key}${key}`],
  ];
  await Promise.all(wrong.map(async (args) => {
    const { code, out, err } = await cli(args, { cwd, env: { CHECKPOINT_DEBUG: '1' } });
    assert.ok(code === 1 || code === 2, args.slice(0, 3).join(' '));
    assert.ok(!`${out}${err}`.includes(key), args.slice(0, 3).join(' '));
    assert.match(err, /^[^\n]+\n$/);
  }));
  // A key with a letter that no header can hold: Node would repeat it in its message.
  writeFileSync(join(cwd, 'key'), `${key}\nsecond line`);
  const { err } = await cli(['remote', 'add', 'home', ADDRESS, '--key-file', 'key'], { cwd });
  assert.equal(err, 'The key file does not hold a key. It needs one line with the key and nothing else.\n');
});

test('a key file that others can read is refused with the command that repairs it, also later', async () => {
  const server = await smallServer(key);
  const store = await storeAt(server);
  await saveMany(store, 1);
  const file = remotes(store)[0]!.key_file;
  for (const mode of [0o640, 0o604, 0o644, 0o620, 0o601]) {
    chmodSync(file, mode);
    assert.equal((await refusal(push(store, quick))).message, `Others on this computer can read your key file. This repairs it: chmod 600 ${file}`);
  }
  assert.equal(server.seen.length, 0);
  chmodSync(file, 0o400);
  assert.equal((await push(store, quick)).result, 'sent');
  const odd = join(folder(), "a key's place");
  writeFileSync(odd, key, { mode: 0o644 });
  chmodSync(odd, 0o644);
  const { message } = await refusal(() => addRemote(store, 'other', ADDRESS, odd));
  const repair = message.split('This repairs it: ')[1]!;
  assert.equal((await run('sh', ['-c', repair])).code, 0);
  assert.equal(addRemote(store, 'other', ADDRESS, odd).key_file, odd);
  // On Windows the bits say nothing, and the person is told so.
  assert.deepEqual([isOpenToOthers(0o666, 'win32'), isOpenToOthers(0o666, 'linux'), isOpenToOthers(0o600, 'darwin')], [false, true, false]);
  const { writeAdded } = await import('../src/cli/server.ts');
  assert.match(writeAdded({ name: 'home', address: ADDRESS, key_file: odd }, 'win32'), /cannot see who else can read your key file\. .*icacls/);
});

test('a key file that is a folder, a pipe, empty or gone is said so, and nothing waits', async () => {
  const store = await newStore();
  const at = folder();
  mkdirSync(join(at, 'folder'));
  await run('mkfifo', ['-m', '600', join(at, 'pipe')]);
  writeFileSync(join(at, 'empty'), '\n', { mode: 0o600 });
  for (const [name, says] of [['folder', /is not a file/], ['pipe', /is not a file/], ['empty', /does not hold a key/], ['gone', /is not there/]] as const) {
    assert.match((await refusal(() => addRemote(store, 'home', ADDRESS, join(at, name)))).message, says);
  }
  assert.deepEqual(remotes(store), []);
});

test('only https is taken, and http for this computer', async () => {
  const good = ['https://checkpoints.example/a', 'https://172.16.5.4:8443/a', 'https://nas.local/a', 'http://localhost:3000/a', 'http://127.0.0.1/a', 'http://[::1]:3000/a'];
  for (const address of good) assert.equal(readAddress(address), address);
  const bad = [
    'http://checkpoints.example/a', 'http://172.16.5.4/a', 'http://10.0.0.1/a', 'http://nas.local/a', 'http://localhost.checkpoints.example/a', 'http://localhost.:80/a', 'http://127.0.0.2/a', 'http://0.0.0.0/a', 'http://[::]/a',
    'http://[::ffff:127.0.0.1]/a', 'ftp://checkpoints.example/a', 'file:///etc/hosts', 'checkpoints.example', '', 'https://me@checkpoints.example/a', 'https://:word@checkpoints.example/a', 'https://checkpoints.example/a?', 'https://checkpoints.example/a#',
  ];
  for (const address of bad) assert.equal((await refusal(() => readAddress(address))).code, 'REMOTE', address);
  assert.equal(readAddress('https://checkpoints.example/a//'), 'https://checkpoints.example/a');
});

test('a switch that makes Node believe every server stops the key', async () => {
  const store = await newStore();
  addRemote(store, 'home', 'https://127.0.0.1:9/a', keyFile(folder(), key));
  await saveMany(store, 1);
  const { code, err } = await cli(['push', '--store', store.dir], { env: { NODE_TLS_REJECT_UNAUTHORIZED: '0' } });
  assert.deepEqual([code, /NODE_TLS_REJECT_UNAUTHORIZED=0 is set/.test(err)], [1, true]);
});

/** A proxy that notes how each request begins and refuses it. */
async function listener(): Promise<{ address: string; heard: string[] }> {
  const heard: string[] = [];
  const server = createServer((socket) => {
    socket.on('error', () => {});
    socket.once('data', (part) => {
      heard.push(part.toString('latin1').split(' ')[0]!);
      socket.end('HTTP/1.1 502 Bad Gateway\r\ncontent-length: 0\r\n\r\n');
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  after(() => server.close());
  return { address: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, heard };
}

test('a proxy that Node is set to use does not get the key of a server on this computer', async () => {
  const [server, proxy] = [await smallServer(key), await smallServer(key)];
  const store = await storeAt(server);
  await saveMany(store, 1);
  const use = { HTTP_PROXY: `http://127.0.0.1:${proxy.port}`, http_proxy: '', NO_PROXY: '', no_proxy: '' };
  for (const how of [{ NODE_USE_ENV_PROXY: '1' }, { NODE_OPTIONS: '--use-env-proxy' }, { NODE_OPTIONS: '--use_env_proxy' }, { NODE_OPTIONS: '"--use-env-proxy"' }] as Record<string, string>[]) {
    const { code, err } = await cli(['push', '--store', store.dir], { env: { ...use, ...how } });
    assert.deepEqual([code, /it would get your key in plain text/.test(err)], [1, true]);
  }
  assert.equal(server.seen.length, 0);
  // Node takes the small name when it is set, also when nothing stands in it.
  const both = { HTTP_PROXY: use.HTTP_PROXY, http_proxy: use.HTTP_PROXY, NODE_USE_ENV_PROXY: '1', NO_PROXY: 'localhost,127.0.0.1,[::1]' };
  const opened = await listener();
  const { code, err } = await cli(['push', '--store', store.dir], { env: { ...both, HTTP_PROXY: opened.address, http_proxy: opened.address, no_proxy: '' } });
  assert.deepEqual([server.seen.length, opened.heard], [0, []]);
  assert.deepEqual([code, /it would get your key in plain text/.test(err)], [1, true]);
  // One test runs in a shell that has the small name and the next one in a shell without it.
  assert.equal((await run('env', ['-u', 'no_proxy', process.execPath, cliFile, 'push', '--store', store.dir], { env: both })).code, 0);
  assert.equal((await cli(['pull', '--store', store.dir], { env: { ...both, NO_PROXY: '', no_proxy: '127.0.0.1' } })).code, 0);
  assert.equal(proxy.seen.length, 0);
});

test('the advice about a proxy works when somebody follows it', async () => {
  const [server, proxy] = [await smallServer(key), await listener()];
  const store = await storeAt(server);
  await saveMany(store, 1);
  const env = { HTTP_PROXY: proxy.address, http_proxy: proxy.address, NODE_USE_ENV_PROXY: '1' };
  // The names that the shell of this test has are taken out first.
  const ask = (names: Record<string, string>) => run('env', ['-u', 'no_proxy', '-u', 'NO_PROXY', ...Object.entries(names).map(([name, value]) => `${name}=${value}`), process.execPath, cliFile, 'fetch', '--store', store.dir], { env });
  for (const [names, reads] of [[{}, 'NO_PROXY'], [{ NO_PROXY: 'shop.example' }, 'NO_PROXY'], [{ no_proxy: 'shop.example' }, 'no_proxy'], [{ no_proxy: '' }, 'no_proxy'], [{ no_proxy: '', NO_PROXY: '127.0.0.1' }, 'no_proxy']] as [Record<string, string>, string][]) {
    const { code, err } = await ask(names);
    const [, name, value] = / Set (\w+)=(\S+) and try again\.\n$/.exec(err) ?? [];
    assert.deepEqual([code, name], [1, reads], JSON.stringify(names));
    assert.equal(server.seen.length, 0);
    assert.equal((await ask({ ...names, [name!]: value! })).code, 0, JSON.stringify(names));
    server.seen.length = 0;
  }
  assert.deepEqual(proxy.heard, []);
});

test('a store that came from another computer does not get the key of this one', async () => {
  const server = await smallServer(key);
  const store = await storeAt(server);
  await saveMany(store, 1);
  const copy = join(folder(), 'store');
  cpSync(store.dir, copy, { recursive: true, preserveTimestamps: true });
  const { message } = await refusal(push(openStore(copy), quick));
  assert.equal(message, 'The server "home" was added in another store that this one is a copy of, so it does not get your key. `checkpoint remote remove home` takes it away, then add it again.');
  assert.equal(server.seen.length, 0);
  await removeRemote(openStore(copy), 'home');
  addRemote(openStore(copy), 'home', server.address, keyFile(folder(), key));
  assert.equal((await push(openStore(copy), quick)).result, 'sent');
  // The folder of the servers cannot lead somewhere else, and neither can the names of the lines.
  const linked = await newStore();
  symlinkSync(join(store.dir, 'servers'), join(linked.dir, 'servers'));
  assert.match((await refusal(() => openStore(linked.dir))).message, /"servers" in the store is a link/);
  const led = await storeAt(server);
  const outside = folder();
  symlinkSync(outside, join(led.dir, 'refs/remotes'));
  assert.equal((await refusal(pull(led, quick))).code, 'STORE');
  assert.equal(existsSync(join(outside, 'home/own/main')), false);
  // Taking the server away would otherwise delete a folder outside.
  assert.match((await refusal(() => openStore(led.dir))).message, /"refs\/remotes" in the store is a link/);
});

test('with several servers one has to be named, and a wrong name is said', async () => {
  const server = await smallServer(key);
  const store = await storeAt(server);
  addRemote(store, 'work', server.address, keyFile(folder(), key));
  await saveMany(store, 1);
  assert.equal((await refusal(push(store, quick))).message, 'This store knows several servers. Say which one: home, work.');
  assert.equal((await push(store, { ...quick, remote: 'work' })).remote, 'work');
  assert.match((await refusal(push(store, { ...quick, remote: 'other' }))).message, /^There is no server "other"/);
  for (const name of ['Home', 'a/b', '..', '-a', 'a-', 'a:b', '', 'a'.repeat(41)]) {
    const { code, message } = await refusal(() => addRemote(store, name, server.address, 'key'));
    assert.deepEqual([code, message], ['REMOTE', 'The name of a server has 1 to 40 small letters, digits and "-", and begins and ends with a letter or digit.'], name);
  }
});

test('no other command knows of a server or waits for one', async () => {
  const server = await smallServer(key);
  const store = await storeAt(server);
  server.trouble = () => ({ do: 'silent' });
  const at = ['--store', store.dir];
  const input = JSON.stringify(draft('First', [task('a')]));
  for (const args of [['save'], ['log'], ['log', '--graph'], ['show'], ['brief'], ['branch', 'mail'], ['find', 'first'], ['unread'], ['seen'], ['bitrate'], ['events'], ['graph'], ['verify'], ['remote', 'list']]) {
    assert.equal((await cli([...args, ...at], { input })).code, 0, args.join(' '));
  }
  assert.equal(server.seen.length, 0);
  assert.doesNotMatch((await brief(store)).text, /home|127\.0\.0\.1/);
});

test('a key that the server does not know gets one sentence', async () => {
  const server = await smallServer(madeUpKey());
  const store = await storeAt(server);
  await saveMany(store, 1);
  const { code, message } = await refusal(push(store, quick));
  assert.deepEqual([code, message], ['SERVER', 'The server "home" has nothing at this address for your key. Look at the address and at the key file: `checkpoint remote list` shows both. A key can also have ended, and then you need a new one.']);
});

test('a server that is not there is said so', async () => {
  const server = await smallServer(key);
  const store = await storeAt(server);
  await saveMany(store, 1);
  server.stop();
  assert.equal((await refusal(push(store, quick))).message, 'The server "home" cannot be reached. Try again later: it goes on where it was.');
});

test('no network is said only when that is certain, and a server that is not there is not', async (t) => {
  const store = await newStore();
  addRemote(store, 'home', ADDRESS, keyFile(folder(), key));
  await saveMany(store, 1);
  let [code, addresses] = ['', {}];
  t.mock.method(globalThis, 'fetch', async () => Promise.reject(Object.assign(new TypeError('fetch failed'), { cause: { code } })));
  t.mock.method(os, 'networkInterfaces', () => addresses);
  syncBuiltinESMExports();
  t.after(() => (t.mock.restoreAll(), syncBuiltinESMExports()));
  const again = 'Try again later: it goes on where it was.';
  const http = 'The server "home" does not speak https at this address, most likely http. Nothing was sent. Look at the address and its port: `checkpoint remote list` shows them.';
  const says = async (codes: string[], sentence: string): Promise<void> => {
    for (code of codes) assert.equal((await refusal(push(store, quick))).message, sentence, code);
  };
  const always = async (): Promise<void> => {
    await says(['ENOTFOUND', 'ECONNREFUSED', 'EHOSTUNREACH', 'UND_ERR_CONNECT_TIMEOUT'], `The server "home" cannot be reached. ${again}`);
    await says(['ECONNRESET'], `The line to the server "home" broke, twice. ${again}`);
    await says(['CERT_HAS_EXPIRED'], 'The server "home" cannot prove who it is: its certificate is not valid here. Nothing was sent.');
    // One version of Node has the first code and the next one the second. Here each version knows both.
    await says(['ERR_SSL_WRONG_VERSION_NUMBER', 'ERR_SSL_PACKET_LENGTH_TOO_LONG'], http);
  };
  const perhaps = ['EAI_AGAIN', 'ENETUNREACH', 'ENETDOWN'];
  const lo = [{ address: '127.0.0.1', internal: true }];
  addresses = { lo, eth0: [{ address: '192.0.2.7', internal: false }] };
  await says(perhaps, `The server "home" was not reached. This may be the network or the name server here. ${again}`);
  await always();
  const { networkInterfaces } = os;
  Object.assign(os, { networkInterfaces: () => { throw new Error('not permitted'); } });
  syncBuiltinESMExports();
  await says(perhaps, `The server "home" was not reached. This may be the network or the name server here. ${again}`);
  Object.assign(os, { networkInterfaces });
  syncBuiltinESMExports();
  for (addresses of [{ lo }, {}, { lo, eth0: [] }]) await says(perhaps, `This computer has no network at the moment, so the server "home" was not reached. ${again}`);
  await always();
});

test('https to a server that speaks http is said so, and the certificate is not blamed', async () => {
  const server = await smallServer(key);
  const store = await newStore();
  addRemote(store, 'home', server.address.replace('http:', 'https:'), keyFile(folder(), key));
  await saveMany(store, 1);
  const { message } = await refusal(push(store, quick));
  assert.equal(message, 'The server "home" does not speak https at this address, most likely http. Nothing was sent. Look at the address and its port: `checkpoint remote list` shows them.');
  assert.equal(server.seen.length, 0);
});

test('a key that may only read hears that it may not write', async () => {
  for (const status of [401, 403, 404]) {
    const server = await smallServer(key);
    const { store } = await longStore(server, 60);
    server.trouble = ({ method }) => (method === 'POST' ? { do: 'answer', status, body: { message: 'No.' } } : null);
    const file = remotes(store)[0]!.key_file;
    const says = (what: string): string => `The server "home" lets your key read ${what} and not write there, so nothing was stored. Ask whoever runs it for a key that may write, and put it into ${file}.`;
    assert.equal((await refusal(push(store, quick))).message, says('your checkpoints'));
    assert.equal((await refusal(push(store, { ...quick, shared: true }))).message, says('the shared place'));
    // When a first request got through, the key could write until then.
    let posts = 0;
    server.trouble = ({ method }) => (method === 'POST' && posts++ > 0 ? { do: 'answer', status, body: {} } : null);
    assert.match((await refusal(push(store, quick))).message, /has nothing at this address for your key/);
  }
});

test('an address that was given with a / at its end is asked without one', async () => {
  const server = await smallServer(key);
  // Like many servers this one has nothing at the address with a "/".
  const { status } = await fetch(`${server.address}/?whose=own`, { headers: { authorization: `Bearer ${key}` } });
  assert.equal(status, 404);
  const store = await newStore();
  addRemote(store, 'home', `${server.address}//`, keyFile(folder(), key));
  await saveMany(store, 1);
  assert.equal((await push(store, quick)).result, 'sent');
  assert.equal((await pull(store, quick)).result, 'nothing new');
  assert.ok(server.seen.slice(1).every(({ path }) => path === '' || path.startsWith('?')));
});
