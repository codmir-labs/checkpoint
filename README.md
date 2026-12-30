# Checkpoint

Checkpoint saves what an AI agent did, decided and learned, in a form that another model can go on from.

Real git lies underneath. A checkpoint is a commit in a small repository of its own, and it holds the whole memory at that moment: a picture of where the work stands, and a list of goals, tasks, decisions, questions, facts, rules and lessons, each with who said it and why.

This is a made-up working day of three agents that build a web shop, as `checkpoint log --graph` shows it, the newest on top:

```
* e33c00e5a2  2026-03-02 16:10 UTC  main  Ready for the test order, no phone number is asked  (2 new, 1 closed)
* 68d079f525  2026-03-02 15:00 UTC  main  Card payment comes into main, one matter is disputed  (2 new, 2 closed)
|\
| * 934dce9f20  2026-03-02 14:30 UTC  payment  A refused card gets a clear sentence  (2 closed)
* | ef524e3b6e  2026-03-02 14:45 UTC  main  Orders are kept and can be looked up  (2 new, 1 changed)
* | 3fbd6888ac  2026-03-02 13:20 UTC  main  Take back fact:mail-limit  (1 taken back)
| * 29de88f4d7  2026-03-02 13:10 UTC  payment  Card payment goes through a provider  (2 new, 1 changed)
|/
* e2195c3164  2026-03-02 11:30 UTC  main  The order mail comes into main  (3 new, 1 closed)
|\
| * c51c99ab4b  2026-03-02 11:20 UTC  mail  The mail is tried again when the server is silent  (1 new, 1 closed)
* | 5643a9ac00  2026-03-02 11:05 UTC  main  The basket works, shipping has a price  (2 new, 2 closed)
| * e696332209  2026-03-02 10:20 UTC  mail  The order mail is written as plain text  (2 new, 1 changed)
|/
* 22854bad66  2026-03-02 09:40 UTC  main  The page with the teas stands  (2 new, 1 closed)
* bc7a196b10  2026-03-02 08:35 UTC  main  The shop and its first tasks are known  (6 new)
```

Each time stands by the clock of the one who wrote the notes, with its offset from UTC: `UTC` here, `UTC-8` or `UTC+5:30` elsewhere. A merge and a `take-back` keep the clock of the checkpoint they build on. `--json`, `graph` and `events` give UTC.

It is for people who let agents work for hours or days, and for programs that hand work from one agent to the next. This is version 0.1. The form can still change.

## Begin

You need Node 22 or newer and git 2.45 or newer. Nobody has tried it on Windows yet. The package is not on npm yet. In a copy of this repository, this gives you the command `checkpoint`:

```
npm ci && npm run build && npm link
```

Then, in any folder:

```sh
checkpoint init

checkpoint save <<'END'
{
  "envelope": { "title": "Invite mails are planned", "agent": { "name": "builder" },
                "lines": ["The invite mails are planned.", "Next is the sending."] },
  "state": "The shop needs invite mails. The text is ready. Next is the sending.",
  "items": [
    { "id": "task:invite-mail", "text": "Send the invite mails.", "who": "builder" },
    { "id": "decision:plain-text", "text": "Mails are plain text.", "who": "Ingrid", "quote": "No pictures please.", "sure": "said",
      "reason": "Mails with pictures land in the spam folder." }
  ]
}
END

checkpoint log
checkpoint brief
```

The last command prints the text that you give to the next model. In a store without a checkpoint it says so and ends with 0, so a script can call it before the first piece of work.

Usually a model writes the draft. [`docs/WRITING.md`](docs/WRITING.md) has a prompt for it, and says what your code should check. We tried it on our own work, which we cannot show. Measure it on yours with [`bench/`](bench/README.md). `checkpoint save --written` takes the answer as the model gives it. After the first checkpoint a draft only needs to give what is new and changed, with `--changes`.

The day at the top is in [`examples/`](examples): `node examples/load.mjs` puts it into a store of its own and says how to look at it.

## What the next model reads

`checkpoint brief` puts the text together: the picture first, then what is open, what was decided and why, and what ended. At the top it says when that was, by the clock of the writer. For a writer whose clock is eight hours behind UTC it reads like this:

```
The work was from Monday, March 2, 2026, 09:10 to 10:30 (UTC-8). It was written down at 10:38, 3 minutes ago. A clock time in the notes below is of that clock if this checkpoint wrote the note; older and merged notes can have another.
```

`save` takes the offset from the times in the draft, or from your computer when the draft names none. These are some of the lines for the day above:

```
- [task:test-order] Make one whole test order with a real card on Thursday. Why: It waits until Thursday, because the bank opens the account for real cards on that day.
- [decision:no-account] Customers order without an account and look up an order with its number and their mail address. Why: An account would keep people from a small order. The number alone could be guessed. Ingrid, 2026-03-02: "Nobody wants another password for tea." Words last changed by builder, not by Ingrid.
- [lesson:mail-retry] Three tries need a longer pause each time: without one the mail server blocks us for ten minutes. Why: The server takes quick tries for an attack.
```

It says when the words are not those of the person they come from, and marks an open task, a fact or a lesson that nobody touched for more than a week: "(unchanged since 2026-03-02)", or "since at least" when it is more than 50 checkpoints ago. The text has room for 8,000 words, and `--words` changes that. When it gets too long, each group keeps a share: first the items with a person's own words, then what changed last. The end names what was left out.

## On several computers

An agent on your desktop saves something, and the one on your laptop goes on with it. For that you need a server that keeps your checkpoints. It gives you an address and a key. Put the key into a file that only you can read, and say once on each computer where both are. A computer without a store needs `checkpoint init` first, also the second one:

```
checkpoint init
chmod 600 ~/.keys/tea-shop
checkpoint remote add home https://checkpoints.example/api/v1/project/tea-shop/checkpoints --key-file ~/.keys/tea-shop
```

On the desktop:

```
$ checkpoint push
3 checkpoints of main go to home (https://checkpoints.example/api/v1/project/tea-shop/checkpoints). Only you can read them there.
Sent 3 checkpoints.
```

On the laptop:

```
$ checkpoint pull
3 new checkpoints on main. It stands at e33c00e5a2 now.
```

When both went on in the meantime, nothing is lost, and you are told what to do:

```
$ checkpoint push
The server has something newer on main: `checkpoint pull home` comes first.
$ checkpoint pull
Both sides went on: 2 checkpoints of main came from home, and 1 is only here. `checkpoint merge home:main` brings them together.
$ checkpoint merge home:main && checkpoint push
```

- `push --shared` sends to a second place, which everybody in the project can read. The whole history of the branch goes there. `pull --shared` gets it.
- `push --dry-run` only says how many would go where.
- `fetch` brings what is new and moves none of your branches. Then `checkpoint log home:main` shows it.
- One checkpoint that is not right, for example from somebody else in the shared place, keeps only its own line away. `fetch` names it and ends with 1.
- When the line breaks, or you stop the command with Ctrl-C, call the same one again. It goes on where it was.
- A long memory can take some minutes to come to a new computer, because a server may let a key ask only so often: the command says how long it waits and goes on by itself.

[`docs/SERVER.md`](docs/SERVER.md) says all that a server has to do, so that you can write your own in any language. [`examples/server/`](examples/server/README.md) is a small one to try it with, and `node examples/try-server.mjs <address> --key-file <file>` says what yours does otherwise than the paper.

## How far an agent may be ahead of you

An agent writes faster than you read. `checkpoint unread` prints what you have not read yet, and `checkpoint seen` says that you have. This lets the agent be at most 15 minutes of reading ahead of you:

```
checkpoint bitrate --ahead 15
```

The first limit counts what is there as read, so look at `checkpoint unread` before you set it. When more is unread, `checkpoint bitrate` ends with the code 3. It stops nobody: the program that runs your agent has to ask. [`docs/BITRATE.md`](docs/BITRATE.md) shows how.

## What it can do

| | |
| --- | --- |
| `save` | Saves a draft, and with `--record` the full record beside it. Several agents can save at the same time, and each save is kept. On one branch they use `--changes`: a whole list says how everything stands, also what others have changed since it was read. |
| `log`, `show`, `diff` | The history, one checkpoint, and what changed between two, item by item, with how things ended. Two writers can give one matter two names, so `diff` pairs items by their id first, and what only one side has by the place it came from (`source`), within one kind. Such a pair is a hint: read both texts. `graph` gives all as JSON, for a page that draws them. |
| `find` | Searches the items and the records by their words, also in scripts without spaces, like Japanese or Thai. Without a model and without an index. |
| `brief` | The text for the next model, with a limit of words. Code puts it together, no model. |
| `blame` | Which checkpoint brought an item, which changed it, and who said it. |
| `unread`, `seen`, `bitrate` | What you have not read yet, that you have read it, and whether the agent has to wait for you. |
| `take-back` | Says that an item was wrong. It is gone from then on, the history keeps it. |
| `branch`, `merge` | Memory on several lines, merged item by item. When both sides changed the same item in different ways, nothing is merged until you settle it: `--take ours:<id>` for one, `--take theirs` for the rest. One matter under two names is not noticed. Both items stand after the merge, until somebody ends one of them. |
| `remote`, `push`, `fetch`, `pull` | Bring a memory to a server and from there to your other computers. No other command asks a server or waits for one. |
| `events` | One JSON line (CloudEvents) for each thing that happens, also for what came from a server. Checkpoint writes to nobody: whoever wants a message in a chat reads this stream. |
| `verify` | Looks whether the store is whole and the filter finds nothing in it. Of what a killed program left behind it names what needs you: a lock file that is older than a minute, and a record without a checkpoint. It says nothing about what does no harm: half a pack, a small file that the next command clears or takes over, or checkpoints that no branch leads to. |
| `read claude-code` | Reads a chat file of Claude Code: turns of a person, notes that came in by themselves, tokens, working and waiting time, and its own reports. Stores nothing. |

`checkpoint help` shows all options. The same is there as a library:

```js
import { openStore, save, brief } from '@codmir/checkpoint';

const store = openStore('.checkpoint');
await save(store, draft, { changes: true });
const { text } = await brief(store, { words: 5000 });
```

## What stays on your computer

A checkpoint says how things stand. The record says the rest: each question, answer and step, one row per line, [in this form](docs/FORMAT.md#the-record). `checkpoint save --record day.jsonl` keeps it beside the checkpoint, and `find` searches both. Some lines of `checkpoint find "Why is shipping free from 40 on?"` for the day above:

```
2026-03-02 11:05 UTC  decision  5643a9ac00  decision:shipping [holds] Shipping costs 3.90, from an order of 40 on it is free. Why: A packet costs us 3.90, and most orders above 40 earn enough to carry it. Osman: "Take 3.90, and from 40 on we pay it."
2026-03-02 09:54 UTC  asked  5643a9ac00  53  Osman: Most orders above 40 earn enough to carry it. Below that we would lose money on each parcel.
```

The records, your rules, the events, how far you have read and the servers you know are files beside the git data. No push and no clone takes them along.

A checkpoint does travel with a push, and like every git commit it carries the offset of a clock from UTC, which says roughly where somebody lives. Times with a `Z` in the draft and in the record keep it out. For a draft without times `TZ=UTC` does. A merge and a `take-back` add nothing from your computer: they keep the offset of the checkpoint they build on.

## Keys and private matters

`save` looks at every text before it is written. Lines that look like a key, a password or a login are left out whole, and so is everything that matches your own rules in `.checkpoint/rules.json`:

```json
{ "rules": [{ "name": "client", "words": ["Blue Heron"], "patterns": ["project-\\d{4}"] }] }
```

You are told how many pieces were left out, never which. The filter cannot know everything: do not put a store in public without reading it. [`SECURITY.md`](SECURITY.md) says what it does not find.

## What it is not

- It does not restore files or chats. For that there is `/rewind` in your agent and the git of your code.
- It does not write the memory for you. It takes drafts, and it does not call a model. [`examples/own-computer/`](examples/own-computer/README.md) shows how a model on your own computer can write them.
- `find` goes by words and not by meaning: what was said in quite other words, it does not find.

## More

- [`docs/FORMAT.md`](docs/FORMAT.md): the form, so that other programs can read and write it.
- [`docs/SERVER.md`](docs/SERVER.md): how a store and a server talk to each other, so that you can write one.
- [`docs/WRITING.md`](docs/WRITING.md): how a model writes a checkpoint, with the prompt to copy.
- [`docs/BITRATE.md`](docs/BITRATE.md): how to look inside the work of an agent, set how far it may be ahead, and build on top. With a loop that keeps its goal, measures, asks and learns.
- [`bench/`](bench/README.md): how to measure whether your checkpoint lets another model go on.
- [`docs/NEIGHBOURS.md`](docs/NEIGHBOURS.md): what Entire, Letta Code, Contexa and mnem do. Checkpoint does less: one form for a handover, in plain git, for any agent.
- [`docs/DECISIONS.md`](docs/DECISIONS.md): what was decided while building it, and why.
- Every checkpoint holds the whole list, so a memory that grows takes more room with each one. `save` packs the store by itself when more than 300 loose objects lie in it, which is after about 60 checkpoints. Measured with a made-up memory that grows by about 30 items a day, at five checkpoints a day:

  | | Items that stand | All loose | As `save` leaves it | All packed |
  | --- | --- | --- | --- | --- |
  | 21 days, 105 checkpoints | 617 | 5.6 MB | 3.4 MB | 0.5 MB |
  | 35 days, 175 checkpoints | 1,021 | 11.3 MB | 5.7 MB | 0.8 MB |

  Longer texts take more. Records are not in these numbers.
- `save` waits until the checkpoint is really on the disk. On a computer with an NVMe disk one `save` took about 25 ms with a small memory and 130 ms with 1,000 items, and the one in about 60 that packs took 45 to 70 ms more. A slower disk takes longer.

To work on it, read [`CONTRIBUTING.md`](CONTRIBUTING.md). For a weakness, read [`SECURITY.md`](SECURITY.md). License: Apache-2.0.
