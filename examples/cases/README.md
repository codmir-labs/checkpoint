# Cases for whoever writes a server

Each file is one push, right or wrong, with the answer that [`docs/SERVER.md`](../../docs/SERVER.md) wants for it. All of it is made up. This sends them to a server and names each one where it answers something else, or where it lets in what `checkpoint fetch` then brings to nobody:

```
npm run build
node examples/try-server.mjs http://127.0.0.1:8787/api/v1/project/try/checkpoints --key-file ~/.keys/try
```

With `--own` all goes to your own place. That is for a server that has no shared one yet. The cases that want `secret` are left out then, because nobody looks for keys there. What no case tries stands in [`docs/SERVER.md`](../../docs/SERVER.md#try-it).

It ends with 0 when all is right, with 1 when something is not, and with 2 when it could not try. What a server lets in stays there, so use a project that was made for this: before it sends anything it says how much that is, and a project with other lines, as far as your key can see, it leaves alone, unless you say `--also-here`. The own place of somebody else is closed to your key, so ask the others first. The key is in no output.

What stays behind changes one thing for you, and the program says it before it starts:

| Afterwards | You | Everybody else in the project |
| --- | --- | --- |
| `fetch` | Names the line `try-…/key-in-own` and ends with 1, each time and on each of your computers. All other lines come. Each call of the program leaves one more such line. | As before. |
| `fetch --shared` | Brings the lines that are named `try-…`, and ends as before. | The same. |
| `pull`, also with `--shared` | As before. | As before. |

In the own place a server has to take a text that looks like a key, and `fetch` has to refuse it. No push can try the first and leave nothing for the second. A server that lets in too much keeps more: then `fetch --shared` can name lines and end with 1 for everybody.

The files are for a program in any language too:

| Field | What it is |
| --- | --- |
| `what` | The case in a sentence. |
| `rule` | The words of the paper, or of [`FORMAT.md`](../../docs/FORMAT.md), to look for. |
| `before` | Pushes that come first, one after the other. The server takes each. |
| `push` | The push that is tried. Instead of it there can be `body`, which is sent as it is, or `get`: then this is no push, and `get` stands behind the address. |
| `bytes` | Fill the body up with blanks at its end until it has so many. |
| `fill` | The letter for that, when it is not a blank. |
| `answer` | The `status`, the `code`, and other fields that the answer has to have. After a push `201` is as good as `200`. |
| `fetch` | What `checkpoint fetch` does with it when a server lets it in: `takes` or `refuses`. Not there when `fetch` cannot see what is wrong. |

Two things are to be replaced before a case is sent:

- `<line>` becomes a name that this server has never seen. It is the same one in the whole file.
- `~~` goes away. It stands inside of what looks like a key, so that nobody's search for keys finds one in this folder.

`npm run cases` writes the files anew from `test/cases.ts`.
