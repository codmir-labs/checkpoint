# A small server

It keeps the checkpoints of a few people, for `checkpoint push`, `fetch` and `pull`. It has all doors of [`docs/SERVER.md`](../../docs/SERVER.md) and answers every made-up push in [`examples/cases/`](../cases/README.md) as that page wants, in one file and without any dependency, and the tests of this repository run against it. What it does not do stands [below](#what-it-lacks). Use it to try things, or to see how a rule of the paper looks in code.

```
npm run build
mkdir -p ~/.keys
node examples/server/server.mjs ~/checkpoints key tea-shop ingrid ~/.keys/tea-shop
node examples/server/server.mjs ~/checkpoints --port 8787
checkpoint remote add home http://127.0.0.1:8787/api/v1/project/tea-shop/checkpoints --key-file ~/.keys/tea-shop
```

The first call makes a key for a person in a project and writes it into a new file. The server keeps only its hash, in a file of its own in the folder `_keys`, with the project and the person in its name: delete that file, and the key has ended. `--read-only` makes one that may not write. `take-out <project> <id>` takes the text of a checkpoint out of the files. Stop the server before that, because it has them in its memory too. One call takes one checkpoint out of all places of the project. A sentence mostly stands in the later ones too, so call it for each of them. What a push that was cut off left half written goes with it, and at each start.

Each push is one file, which is there as a whole or not at all. A copy of the folder is a backup.

The server closes its folder to other accounts of the computer. It does not start, and makes no key, in a folder that others can write in or that holds something of another account. `chmod -R go= <folder>` closes an open one.

## What it lacks

- **`https`, and a limit on how often a key may ask.** It never answers `429`.
- **One damaged file keeps the whole place away.** It answers `503` with `away` for all that is in this place, and never `unreadable` for one checkpoint or `gaps` in the list. The other places go on.
- **The first push into a new place** is not safe against a loss of power on every disk: its file is forced onto the disk, and the name of the new folder around it is not.

## What it is not good for

- **Many people or long memories.** It holds everything in memory, 200 MB of text for each place at most, which can take twice as much there, and does one thing after the other. It keeps a push only from a key that may write, and no more than 4 MB of each. In the shared place one person may fill 50 MB, with 20,000 checkpoints and 1,000 lines at most. `each` and `linesEach` in `server.mjs` are these numbers, and `room` has those of the whole place.
- **Pushing for ever.** Each push is a file here for good, also one that only moves a line, so one person may push 100,000 times into each place (`pushesEach`). A real server writes the new end of a line over the old one, and then such a push leaves nothing behind.
- **Two of them on one folder.** Neither would see what the other one stored, so together they can also pass each limit.
- **The open net.** It listens on this computer only and speaks `http`. For others you need something before it that speaks `https` and says how often a key may ask.
- **Secrets.** The files are not encrypted. Whoever can read the folder can read every checkpoint.
