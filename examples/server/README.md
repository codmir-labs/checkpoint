# A small server

It keeps the checkpoints of a few people, for `checkpoint push`, `fetch` and `pull`. It does all that [`docs/SERVER.md`](../../docs/SERVER.md) says, in one file and without any dependency, and the tests of this repository run against it. Use it to try things, or to see how a rule of the paper looks in code.

```
npm run build
node examples/server/server.mjs ~/checkpoints key tea-shop ingrid ~/.keys/tea-shop
node examples/server/server.mjs ~/checkpoints --port 8787
checkpoint remote add home http://127.0.0.1:8787/api/v1/project/tea-shop/checkpoints --key-file ~/.keys/tea-shop
```

The first call makes a key for a person in a project and writes it into a new file. The server keeps only its hash, in a file of its own in the folder `_keys`, with the project and the person in its name: delete that file, and the key has ended. `--read-only` makes one that may not write. `take-out <project> <id>` takes the text of a checkpoint out of the files. Stop the server before that, because it has them in its memory too.

Each push is one file, which is there as a whole or not at all. A copy of the folder is a backup.

**What it is not good for**

- **Many people or long memories.** It holds everything in memory, 200 MB for each place at most, and does one thing after the other. It reads a push only from a key that may write, and keeps no more than 4 MB of each.
- **Two of them on one folder.** Neither would see what the other one stored.
- **The open net.** It listens on this computer only and speaks `http`. For others you need something before it that speaks `https`, and that also says how often a key may ask: this server has no such limit.
- **Secrets.** The files are not encrypted. Whoever can read the folder can read every checkpoint.
