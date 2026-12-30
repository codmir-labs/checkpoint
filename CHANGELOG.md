# Changelog

## 0.1.5 (not on npm yet)

The form `checkpoint/0.1` stays as it is. A store gets a folder `servers/` when you add a server.

**What an agent saved on one computer can be there for the next one on another.** You need a server for it, and [`docs/SERVER.md`](docs/SERVER.md) says all that one has to do.

- `checkpoint remote add home <address> --key-file <file>` says where your server is. The key stays in your own file. `remote list` and `remote remove` go with it.
- `checkpoint push` sends what the server lacks of one branch. Before that it says how many checkpoints go where and who can read them there: only you, or with `--shared` everybody in the project. `--dry-run` only says it. When the line breaks, call it again, and it goes on where it was.
- `checkpoint fetch` brings what is new at the server and moves none of your branches. `home:main` is then the name of the line `main` there, for `log`, `diff`, `show`, `brief` and `merge`.
- `checkpoint pull` does the same and moves your branch when nothing is lost by it. When both sides went on, it names the command that brings them together: `checkpoint merge home:main`.
- Everything that comes in is checked like with `verify` before it is stored. A checkpoint that fails, whose answer is longer than 5 MB, or that the server cannot read itself, keeps its own line away and no other: `fetch` names it, ends with 1, and asks for it again the next time. A record never leaves your computer.
- All other commands never ask a server and never wait for one.
- When a `fetch` or a `pull` ends early, for whatever reason, what came until then is kept, from the first checkpoint on, and the next call goes on behind it. That holds for Ctrl-C too: the call says so and ends with 130. No name leads to a part of a line before the rest is there. In a program `signal` stops a call in the same way.
- When the server lets your key ask only so often, `push`, `fetch` and `pull` wait and go on by themselves. At a terminal they say for how long, and how far a long call is.
- A checkpoint of more than 4 MB does not fit into one request. Everything before it goes, and then `push` names it and a way around it. `save` says it already when it writes such a one.
- Two `fetch` at the same moment in one store write each event once. When one is killed, the next one waits for at most some seconds.
- What the store remembers of a server does not go back by a late answer, and `remote remove` leaves nothing of it behind.
- A merge of two lines with the same name has the title "Merge what others saved on main". Until now it was "Merge main into main".
- Your key does not go to a proxy when `no_proxy` is set and empty, whatever `NO_PROXY` says. The message names the one of the two that Node reads on your computer.
- A message about a server says what is the matter: a key that may only read, a computer that has no network for certain or perhaps, a server that speaks `http` where `https` was asked for, and how long a server wants to be left alone when that is longer than three minutes.
- [`docs/SERVER.md`](docs/SERVER.md) asks a server to look at the form of each checkpoint before it keeps it.
- A server whose list comes in more than 5,000 pieces is not read to its end.
- A `fetch` works also when the store remembers an end of the server that a damaged disk took away. When something of a branch of your own is missing, `fetch` and `pull` say so, name `checkpoint verify` and the way out, move no line and end with 1.
- A store with a link in place of `refs` is refused.

And beside it:

- A letter that a model reads and a person does not see is written out wherever a text is made to be read, like `<U+200F>`: at the terminal, and in the text of `brief` and `unread`. Which letters those are is taken from Unicode. The joiners and the variation signs stay, and the flags, Korean, Mongolian, Khmer and music keep what they need. [`docs/FORMAT.md`](docs/FORMAT.md) names all of them, and [`SECURITY.md`](SECURITY.md) says what still can hide something. The store and `--json` keep the text as it is, and nothing new is refused. A program that prints texts itself can do the same with `shown`.
- `blame` refused a checkpoint whose agent has a name with a mark of direction like U+200F in it, which `save` had taken.
- When several agents saved at once and one of them packed the store at that moment, another `save` could end with `git commit-tree failed: fatal: … is not a valid object`. It was rare, nothing was lost, and the same `save` again worked. Now it writes again by itself. (git's `mktree` ends well also when it could not write, so the fault showed only one step later.)
- On a Mac, when several `init` ran at the same moment, one could say that the folder is not empty where it should say that there is a store already. git puts a file with the name `ä` into its folder for a moment, and `init` took it for one of yours.
- `init` waited for ever when a named pipe lay in the folder under the name `rules.json` or `store.json`. Now it says that the folder is not empty, or that there is a store.

## 0.1.4 (not on npm yet)

The form `checkpoint/0.1` and the files of a store stay as they are.

- When `init` was killed, at whatever moment, the next `init` of the same user makes the store. You do not have to delete anything first, and it does not wait. Until now three rare cases were left in which somebody had to delete the folder by hand, and one of them said "There is a store already." when there was none.
- That also holds for what a killed `init` of the versions 0.1.1 to 0.1.3 left in the folder.
- The message that another `init` "began in this folder and did not finish" is gone, because nobody has to wait for another one any more.
- `init` says so when the disk is full. Until now it said that something went wrong inside checkpoint.
- A folder in which a file with a name like `init.lock.notes` lies is not empty any more, so `init` refuses it. A file of yours with the name `init.lock` stays too, unless it is empty or begins like the lock of an older version. `init` says at once that the folder is not empty, also when nothing else lies there. Until now it waited for five seconds.
- An `init` that is killed when the store is just made can leave a small folder `init.new.…` in it. It does no harm, and you can delete it.

## 0.1.3 (not on npm yet)

The form `checkpoint/0.1` stays as it is.

- `init` recognizes more often that an earlier `init` was killed, and goes on. It does so also when another program has the number of the killed one by now (on Linux and macOS), when the lock was only half written (then it waits up to three seconds), and when a second `init` was killed while it cleared up after the first. If it still refuses, the message names exactly the files that you can delete.
- Beside other files `init` leaves an `init.lock` that is not its own alone, and says at once that the folder is not empty. Until now it waited five seconds and spoke of an `init` that did not finish.
- One checkpoint with a title like "Format: json" stopped `log`, `graph`, `find` and `blame` for the whole store: they took the title for the version of the form. They read it now.

## 0.1.2 (not on npm yet)

The form `checkpoint/0.1` stays as it is. Version 0.1.1 reads what this one writes, and the other way round.

- The times that a person or a model reads stand by the clock of the writer, with its offset: `UTC-8`. Notes often hold local times, and UTC beside them can be another day. `brief` names the day too. When the clock is not UTC, it says that a clock time in the notes is of that clock if this checkpoint wrote the note, and that older and merged notes can have another.
- `save` keeps the offset of the times in a draft, or in the record with `--written`, in the dates of the commit. **A push gives it away**, and it says roughly where somebody lives. Times with a `Z` keep it out.
- **Also when you change nothing:** a draft without a time now writes the offset of your computer into the commit, where 0.1.1 wrote `+0000`. `TZ=UTC` keeps it out.
- A merge and a `take-back` keep the offset of the checkpoint they build on, and take nothing from the computer.
- For a program that reads the text and not `--json`: `log` and `find` show the writer's hour, with `UTC` or `UTC-8` behind it, so a script that counts words finds the next column one place further. `unread` and `blame` do the same. `show` has no seconds any more; `--json` has them, with all times in UTC and `offset` beside them.
- A brief needs more words for its first lines, so a very small `--words` can be refused now. The message names the number that is needed.
- `unread` has one word more for each checkpoint, so `bitrate` can say "wait" a little sooner.
- The README says how `diff` pairs the items of two memories.

## 0.1.1 (not on npm yet)

What a fresh reader found on the first day. The form `checkpoint/0.1` stays as it is.

- A new quote, or a new text without one, gets the date of the checkpoint that brought it.
- `brief` chooses by the last change and gives each group a share of the words, so that no group falls away as a whole. It names what it left out, and says of an open task, a fact or a lesson when nobody touched it for more than a week. How old the notes are changes nothing else in it.
- `merge` gives each picture its part of the words, keeps what is next and what waits, and says what it cut. `--take ours:<id>` settles a single item.
- `save --written` takes the answer to the prompt as a model gives it. The code for it on the page is gone, and `readWritten` does the same in a program.
- `brief` on a store without a checkpoint says so and ends with 0. `checkpoint --version` is new.
- `diff` says how an item ended that is gone, and names two items of two memories that come from the same place: with `--json` these stand in `by_source` now, and no longer in `new` and `gone`. `unread` leaves out merges that brought nothing, also with `--json`.
- `save` packs the store by itself. The README had promised 200 MB for 10,000 checkpoints, which is wrong for a memory that grows, and has measured numbers now.
- `init` takes over what a killed `init` left behind, and deletes nothing that somebody else put there.
- `verify` no longer calls a store damaged when a `save` packs it at the same moment.

## 0.1.0 (not on npm yet)

The first version.

- The form `checkpoint/0.1`: an envelope, the picture now, and items with who said them, since when they hold and why.
- `save`, `log`, `show`, `diff`, `blame`, `take-back`, `branch`, `merge`, `verify`, `graph`, on a small git repository of its own.
- `save --record`, which keeps the full record of the work beside the checkpoint, on this computer only, and `find`, which searches it and the items by their words.
- `unread`, `seen` and `bitrate`, which say what a person has not read yet and whether the agent has to wait for them: `docs/BITRATE.md`.
- `thought`, a kind of row in the record for what a model gave out of its own thinking.
- `examples/loop.mjs`, a loop that keeps its goal, measures, asks and learns.
- `brief`, the text for the next model, put together without a model.
- `events`, one CloudEvents line for each thing that happens.
- `read claude-code`, which counts turns, notes, tokens and time in a chat file.
- A filter for keys and for what your own rules forbid.
- A prompt for a model that writes checkpoints, with a schema for its answer: `docs/WRITING.md`.
- An example that runs: a model on your own computer writes the checkpoint: `examples/own-computer/`.
- A program that measures whether a checkpoint lets another model go on: `bench/`.

The form can still change before 1.0. A change of it gets a new number, and an older program refuses a newer form with one sentence.
