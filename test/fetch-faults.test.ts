import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fetchFrom, pull, push } from '../src/index.ts';
import { verified } from './help.ts';
import { smallServer, type Trouble } from './small-server.ts';
import { key, longStore, quick, storeAt } from './two-computers.ts';

test('a fetch that breaks anywhere leaves the store whole, and the second try or the next fetch goes on', async () => {
  // Three pages of the list, then sixty checkpoints.
  const places = [0, 1, 2, 3, 30, 58, 62];
  const troubles: Trouble[] = [{ do: 'cut before' }, { do: 'cut inside' }, { do: 'answer', status: 503, body: { code: 'busy', message: 'x' } }];
  await Promise.all(troubles.map(async (trouble) => {
    const server = await smallServer(key);
    const { store: writer, ids } = await longStore(server, 60);
    server.rowsMost = 25;
    await push(writer, quick);
    for (const at of places) {
      for (const once of [true, false]) {
        const what = `${trouble.do} at ${at}, ${once ? 'once' : 'each time'}`;
        const store = await storeAt(server);
        const first = server.seen.length;
        let path = '';
        server.trouble = (seen, count) => {
          if (count - first === at) path = seen.path;
          return seen.path === path && path !== '' && (!once || count - first === at) ? trouble : null;
        };
        const result = await fetchFrom(store, quick).then(({ checkpoints }) => checkpoints, (error: { code: string }) => error.code);
        assert.equal(result, once ? 60 : 'SERVER', what);
        server.trouble = () => null;
        if (!once) assert.equal((await fetchFrom(store, quick)).lines[0]!.end, ids.at(-1), what);
        assert.equal((await pull(store, quick)).checkpoint, ids.at(-1), what);
        assert.deepEqual(await verified(store), { ok: true, checkpoints: 60, problems: [], without_event: 0 }, what);
      }
    }
  }));
});
