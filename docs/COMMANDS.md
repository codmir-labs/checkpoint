# The commands, one by one

What the [README](../README.md) leaves out, because few people need it on the first day. `checkpoint help` shows all options. `CHECKPOINT_STORE` names the store when `--store` does not. `CHECKPOINT_RULES_MINUTES` gives slow patterns in `rules.json` more time than the one minute that they have for all texts of a command. `CHECKPOINT_DEBUG=1` shows more when something goes wrong inside the program, and that can hold a piece of your draft.

| | |
| --- | --- |
| `init` | Makes a store in `.checkpoint`, or in the folder that you name. When a folder above has a `.checkpoint` already, it says so in one line and makes the new one all the same: from there on down the commands use the new one. With `--json` the other one is `store_above`. |
| `save` | Saves a draft, and with `--record` [the full record](#the-record) beside it. `--written` takes the answer of a model as it came, when it got the prompt of [`WRITING.md`](WRITING.md). It counts as `--changes`, and `--agent` says who wrote it. Several agents can save at the same time, and each save is kept. On one branch they use `--changes`: a whole list says how everything stands, also what others have changed since it was read. `--delete-draft`, only with `--changes` and a file, deletes that file once the checkpoint is saved, also when it says "no change", because then there is a checkpoint too. When the draft is refused, the file stays. Of a link only the link goes. When the file cannot be deleted, a note says so, and the call still ends with 0. When `rules.json` took out more than is left, a sentence says so, and `--json` has `mostly_left_out`. |
| `log`, `show`, `diff` | The history, one checkpoint, and what changed between two, item by item, with how things ended. Two writers can give one matter two names, so `diff` pairs items by their id first, and what only one side has by the place it came from (`source`), within one kind. Such a pair is a hint: read both texts. `graph` gives all as JSON, for a page that draws them, and `--limit 50` only the newest 50. |
| `find` | Searches the items and the records by their words, also in scripts without spaces, like Japanese or Thai. Without a model and without an index. What was said in quite other words, it does not find. |
| `brief` | The text for the next model. Code puts it together, no model. [More below](#the-brief). |
| `blame` | Which checkpoint brought an item, which changed it, and who said it. |
| `unread`, `seen`, `bitrate` | What you have not read yet, that you have read it, and whether the agent [has to wait for you](#how-far-an-agent-may-be-ahead-of-you). |
| `due` | The open tasks and questions that have a date, the soonest first: what is late, then what comes. `--within 2d` leaves out what comes later. |
| `take-back` | Says that an item was wrong. It needs a `--reason`. The next checkpoint no longer has it, and the history keeps it. The brief names it under "Finished or ended last" as long as there is room and it is among the newest 50 checkpoints, and a note below the state says it too when there is room. |
| `branch`, `merge` | Memory on several lines, merged item by item. When both sides changed the same item in different ways, nothing is merged until you settle it: `--take ours:<id>` for one, `--take theirs` for the rest. `--both` keeps both: theirs gets the id `<id>~<branch>` and says that it contradicts yours. One matter under two names is not noticed. Both items stand after the merge, until somebody ends one of them. |
| `remote`, `push`, `fetch`, `pull` | Bring a memory to a server and from there to your other computers. No other command asks a server or waits for one. |
| `events` | One JSON line (CloudEvents) for each checkpoint, merge, item taken back, new branch, brief made with `--for`, and date that passed. Checkpoints that came from a server have theirs too. A date counts once, also when nothing ran at that moment: it is written down when somebody next calls `events`. Dates on a line of a server count once you take it into a branch of yours. Checkpoint writes to nobody: whoever wants a message in a chat reads this stream. |
| `verify` | Looks whether the store is whole, the filter finds nothing in it, and the records are still the ones that were saved. Of what a killed program left behind it names what needs you: a lock file that is older than a minute, and a record without a checkpoint. It says nothing about what does no harm: half a pack, a small file that the next command clears or takes over, or checkpoints that no branch leads to. A commit that cannot be read is named, and the others are looked at all the same. It says when other accounts of the computer can open the store, and how to close it. That is no fault, so the exit code stays 0. [`SECURITY.md`](../SECURITY.md#other-accounts-of-your-computer) has more. It also says when `rules.json` is gone, and how many rules it has when it has some, because a store from somebody else brings theirs. Neither is a fault. `--json` has `rules_file` and `rules`. |
| `read claude-code` | Reads a chat file of Claude Code: turns of a person, notes that came in by themselves, tokens, working and waiting time, and its own reports. Stores nothing, and makes no record. |

## The command itself

`npm link` makes no copy, only a link to the folder that you cloned. When that folder is moved or deleted, `checkpoint` is gone, and the start hook of an agent does not say so.

- **A newer version:** `git pull && npm ci && npm run build` in that folder. `cd "$(npm root -g)/@codmir/checkpoint"` goes there. What you have copied into `.checkpoint-hooks` stays as it was, so copy it again when the [changelog](../CHANGELOG.md) says so. Your own lines in `memory.md` are gone then: keep them first, or copy only `ask-to-save.mjs`.
- **Away with it:** `npm rm -g @codmir/checkpoint`. Your stores stay.
- **When `npm link` may not write there:** `npm config set prefix ~/.local`, put `~/.local/bin` into your `PATH`, and call `npm link` again. From then on all packages that you install with `npm -g` go there, not only this one.

## How an item ends

Each item has a `status`, and there are six:

| | |
| --- | --- |
| `open` | A goal, task or question goes on. A new one has it by itself. |
| `holds` | A decision, fact, rule or lesson is true. A new one has it by itself. |
| `done` | A goal is reached, a task finished, a question answered. |
| `dropped` | It ended without being done, or it no longer applies. It needs a `reason`. |
| `superseded` | Another item took its place. You do not write it: name the old item in `supersedes` of the new one. |
| `taken_back` | It was wrong from the beginning. It needs a `reason`, and `checkpoint take-back` writes both. |

## The brief

`checkpoint brief` puts the text together: the picture first, then what is open, what was decided and why, and what ended. In a store without a checkpoint it says so and ends with 0, so a script can call it before the first piece of work. Without a store it ends with 1.

It marks an open task, a fact or a lesson that nobody had touched for more than a week when the work of this checkpoint ended: "(unchanged since 2026-03-02)", or "since at least" when the newest 50 checkpoints do not show the change.

The text has room for 8,000 words, and `--words` changes that. When it gets too long, each group keeps a share: first the goals, then what has a date, the soonest first, then the items with a person's own words, then what changed last. The end says how much was left out of each group, and names as many of these items as there is room for. When not even the shortest brief fits, it is refused and says how many words it needs.

## Dates and clocks

A task and a question can have a date: `"due": "2026-03-05"`, or a minute with its offset, `"2026-03-05T17:00-08:00"`. `checkpoint due` lists them. A day ends at midnight by the clock of the draft. When the draft has `Z` times, or an agent runs in UTC, that is midnight in UTC, and `"2026-03-05-08:00"` says it better.

Each time stands by the clock of the one who wrote the notes, with its offset from UTC: `UTC` in the made-up day, `UTC-8` or `UTC+5:30` elsewhere. `save` takes the offset from `happened` in the envelope of the draft, without that from `recorded`, and from your computer when it has neither. Times in the items do not count for this. `--json`, `graph` and `events` give UTC. For a writer whose clock is eight hours behind UTC the top of a brief reads like this:

```
The work was from Monday, March 2, 2026, 09:10 to 10:30 (UTC-8). It was written down at 10:38, 3 minutes ago. A clock time in the notes below is of that clock if this checkpoint wrote the note; older and merged notes can have another.
```

A checkpoint travels with a push, and like every git commit it carries this offset, which says roughly where somebody lives. A `happened` with a `Z` keeps it out, or a `recorded` with one when the draft has no `happened`, and with `--written` the times of the record do. For a draft with neither, `TZ=UTC` does. A day in `due` holds the offset of its clock as well, and with `Z` times it is `Z`. A merge and a `take-back` add nothing from your computer: they keep the offset of the checkpoint they build on.

## The record

A checkpoint says how things stand. The record says the rest: each question, answer and step, one row per line, [in this form](FORMAT.md#the-record). You make this file from the chat of your agent; there is no command for it. `checkpoint save --record day.jsonl` keeps it beside the checkpoint, and `find` searches both. Some lines of `checkpoint find "Why is shipping free from 40 on?"` for the made-up day:

```
2026-03-02 11:05 UTC  decision  5643a9ac00  decision:shipping [holds] Shipping costs 3.90, from an order of 40 on it is free. Why: A packet costs us 3.90, and most orders above 40 earn enough to carry it. Osman: "Take 3.90, and from 40 on we pay it."
2026-03-02 09:54 UTC  asked  5643a9ac00  53  Osman: Most orders above 40 earn enough to carry it. Below that we would lose money on each parcel.
```

`verify` notices when somebody changes a letter in a record afterwards. For that the checkpoint holds a seal and the number of rows. The salt that belongs to it stays here, so nobody can guess from the checkpoint what stood in the record. `--no-seal` leaves it out.

The records with their salts, your rules, the events, how far you have read and the servers you know are files beside the git data. No push and no clone takes them along.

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
- When the line breaks, or you stop the command with Ctrl-C, call the same one again. It goes on where it was. `pull` moves your branch as soon as its own line is here, so a stop while the lines of others come takes nothing of that back.
- A long memory can take some minutes to come to a new computer, because a server may let a key ask only so often. The command waits and goes on by itself, and at a terminal it says how long. When nothing gets through after three waits, or the server wants a pause of more than three minutes, it ends. Call it again later: it goes on where it was.

[`SERVER.md`](SERVER.md) says all that a server has to do, so that you can write your own in any language. [`examples/server/`](../examples/server/README.md) is a small one to try it with, and `node examples/try-server.mjs <address> --key-file <file>` says what yours does otherwise than the paper.

## How far an agent may be ahead of you

An agent writes faster than you read. `checkpoint unread` prints what you have not read yet, and `checkpoint seen` says that you have. This lets the agent be at most 15 minutes of reading ahead of you:

```
checkpoint bitrate --ahead 15
```

The first limit counts what is there as read, so look at `checkpoint unread` before you set it. When more is unread, `checkpoint bitrate` ends with the code 3. It stops nobody: the program that runs your agent has to ask. [`BITRATE.md`](BITRATE.md) shows how, and how to build a loop on top that keeps its goal, measures, asks and learns.

## Exit codes

| | |
| --- | --- |
| 0 | Done. Also when `find` found nothing, and when there was nothing to merge, send or fetch. |
| 1 | Refused or not finished, and a sentence says why. Also a `merge` with open conflicts, a `verify` that found a fault, a `push` when the server has something newer, a `pull` when both sides went on, and a `fetch` or `pull` with a line that could not come. |
| 2 | The command was called in a wrong way. |
| 3 | Only `bitrate`: the agent has to wait. |
| 130 | `fetch` or `pull` was stopped with Ctrl-C. What came until then is kept. |

## The library

```js
import { openStore, save, brief } from '@codmir/checkpoint';

const store = openStore('my-agent-memory');
const draft = {
  envelope: { title: 'The mail is written', agent: { name: 'my-agent' } },
  state: 'The mail is written. Next is the sending.',
  items: [{ id: 'task:mail', status: 'done' }, { id: 'task:send', text: 'Send the mail.', who: 'my-agent' }],
};
const { quoted_as_inferred } = await save(store, draft, { changes: true });
const { text } = await brief(store, { words: 5000 });
```

This goes on where [the example of the README](../README.md#in-your-own-program) ends. `npm link @codmir/checkpoint` in the folder of your program is what makes the import work, because the package is not on npm. `npm link` does not write it into your `package.json`, so call it again when the import is not found.

- `openStore` needs a store that is there. `initStore` makes one, and refuses when there is one already.
- `save` takes the draft as an object or as its text. What was refused comes as a `CheckpointError`, with a `code` and a sentence, and then nothing was saved.
- `quoted_as_inferred` names the items that have a quote and no `sure`. They were saved as concluded by the agent. When a person said it, save them again with `"sure": "said"`. The command says the same in a line, and with `--json` in this field.

## Size and speed

Every checkpoint holds the whole list, so a memory that grows takes more room with each one. `save` packs the store by itself when more than 300 loose objects lie in it, which is after about 60 checkpoints. Measured with a made-up memory that grows by about 30 items a day, at five checkpoints a day:

| | Items that stand | All loose | As `save` leaves it | All packed |
| --- | --- | --- | --- | --- |
| 21 days, 105 checkpoints | 617 | 5.6 MB | 3.4 MB | 0.5 MB |
| 35 days, 175 checkpoints | 1,021 | 11.3 MB | 5.7 MB | 0.8 MB |

Longer texts take more. Records are not in these numbers.

`save` waits until the checkpoint is really on the disk. On a computer with an NVMe disk one `save` took about 25 ms with a small memory and 130 ms with 1,000 items, and the one in about 60 that packs took 45 to 70 ms more. A slower disk takes longer.
