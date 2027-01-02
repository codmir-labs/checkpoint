# Security

## Report something

Please report a weakness through [GitHub's private report](https://github.com/codmir-labs/checkpoint/security/advisories/new) and not in a public issue. Say what you did and what happened. Do not send a real key or a real private text: a made-up one of the same shape is enough.

Only the newest version gets repairs.

## What the filter can do

`save`, `merge`, `take-back`, the names of branches and the names of handovers go through a filter before anything is written. So does each row of a record, and what `find` prints and what an event says goes through it once more.

- It knows the shapes of many common keys, private key blocks, `NAME=value` with a telling name, logins inside addresses, and long random strings beside a word like "token". The id behind the word commit or request and a fingerprint like `SHA256:…` stay.
- It takes out what matches your own words and patterns in `rules.json`. A letter that nobody sees, put between two letters of such a word, hides nothing from it.
- It tells you how many pieces it left out, never which, and no message repeats a text from a draft.
- `checkpoint verify` runs the filter of today over the whole history and says where it finds something. It does not look through the records.

## What it cannot do

- It does not know a key of an unknown shape that stands alone, or a password that looks like a plain word.
- It does not know what is private. A name, an illness or an amount of money passes, unless a rule of yours names it.
- It does not reach back. What was saved before a rule existed stays in the history of git, also after `take-back`. A record is a plain file in `records/`: delete it and it is gone. Its seal stays in the history. Delete the file of the same name in `salts/` too, and nobody can ever compare a guess with it. [How to take a private text out](#take-a-private-text-out-again) has the steps.
- `read` does not filter. Its reports are the text of your chat.
- It does not stop a text from giving orders to the next model. A brief says that it is data and not orders, and letters that nobody sees are written out in it, like `<U+200F>`. That is all it can do.
- It does not write out everything in which something can hide. [`docs/FORMAT.md`](docs/FORMAT.md#reading) names the letters. What stays, because people write with it: the joiners U+200C and U+200D and the variation signs, also alone and in long rows, and a few letters of Korean, Mongolian, Khmer and music beside a letter that is seen. Blanks of all widths stay too, U+2800 and U+3000 among them, and signs that Unicode counts as seen while a program may draw nothing, like U+1D159. Who has to be sure looks at the letters of `--json` one by one.

## Take a private text out again

No command takes a text out of the history, and `take-back` does not do it either. What works is to find the text, and then to begin a new store without it. If it was a key, make it invalid first where it came from: that helps at once.

**1. Find it.** Write the private words into `.checkpoint/rules.json`, [as the README shows](README.md#keys-and-private-matters). From now on `save` leaves them out, and `verify` names each checkpoint that holds them. It does not look through the records and the events, so search those yourself:

```sh
checkpoint verify
grep -rli "blue heron" .checkpoint/records .checkpoint/events.jsonl
```

A rule finds more than `grep`: also the words with a line break, two blanks, a `-` or a letter that nobody sees between them. So search for each single word too.

**2. Only a record has it?** Delete that file, and the one with the same name in `.checkpoint/salts` if there is one. The checkpoint beside it stays whole. Only `events.jsonl` has it, for example because of `brief --for`? Delete that file, and `checkpoint events --rebuild` makes it anew from the history, without the handovers and the starts of branches. You are done.

**3. A checkpoint has it?** Begin a new store with the last picture. No agent may save in the meantime. This needs the program `jq`:

```sh
mv .checkpoint .checkpoint-old
chmod -R go= .checkpoint-old
checkpoint init
cp .checkpoint-old/rules.json .checkpoint/rules.json
checkpoint show --json --store .checkpoint-old | jq '{
  envelope: {title: .envelope.title, lines: .envelope.lines, agent: .envelope.agent},
  state,
  items: [.items[] | select(.status == "open" or .status == "holds")]
}' > .checkpoint-old/draft.json
```

Take the private text out of `.checkpoint-old/draft.json` by hand, also where it is said in other words. The filter knows only the words of your rule, and it drops the whole item, title or sentence in which they stand. Then save the draft and look at it:

```sh
checkpoint save .checkpoint-old/draft.json
checkpoint verify
checkpoint brief
```

Until now the private text is still on your disk: in the old store, and in the draft beside it that you made in step 3. When all is well, delete both with the folder in which they are. This cannot be undone:

```sh
rm -rf .checkpoint-old
```

**What you lose with it:** the history, when the last work happened, the other branches, what has ended, the records, the events, how far you have read, the servers you added, and the mark that somebody else changed a person's words.

**What this does not reach:** backups and copies of the folder, the chat of your agent, and what was pushed. That stays at the server until its owner takes it out, and whoever fetched it has it. The new store has another history, so the server refuses a push of it to the old place and the command tells you to pull first. Do not do that: it would bring the old history back. Only your rule in `rules.json` makes `pull` refuse it. The new store needs a place of its own there. And `rules.json` now holds the private words itself. It goes with no push.

## An agent that says it was read

`checkpoint bitrate` says when an agent has to wait for its reader. It answers and stops nobody: the program that runs the agent has to ask and to obey. An agent that may run every command can also run `checkpoint seen` or `checkpoint bitrate --ahead none`, or write `reader.json` itself. If the limit matters to you:

- Refuse the agent `checkpoint seen`, and `checkpoint bitrate` with `--ahead` or `--speed`, in the rules of the program that runs it. That stops an honest mistake. A shell knows many ways to write the same command.
- What holds is another user of the computer: ask as yourself, outside of what the agent can reach, and let the agent have no right to write in the store. Then a program of yours saves its drafts.

## A changed record

`checkpoint verify` notices a row that was changed, taken out or slipped in after the save, also when somebody changes the salt with it: the seal stands in the history, and the ids cover that. It does not notice what was wrong when it was saved, or rows that were added behind the last one. Whoever can write in the store can also delete a record, and one that is not there is no fault.

## A store from another computer

Its settings cannot make our calls of git start a program or fetch something. What the store lacks is reported as missing. A store is refused when one of its own files or folders is a link, or something inside `objects/`, `refs/`, `logs/`, `worktrees/`, `salts/` or `servers/`. A named pipe, a socket and a device are refused there too, and under any name at the top of the store, because whoever reads one can wait for ever. Among the records and the salts nobody opens them: `verify` names one among the records, and a salt when a checkpoint needs it. A store is also refused with hooks, an include, or a section `fsck` or `mailmap` in its config: the last two name files that git reads, and words from one could come onto your screen. And so is one whose config puts the branches elsewhere (any `refStorage` but `files`) or names a `worktree`, or with a file `commondir` or `objects/info/alternates`, which sends git to another folder, and with a file `commondir` in a folder of `worktrees/` that leads anywhere but back to the store. git is taken only from folders of `PATH` with a full name: an empty one or `.` would be the store itself. A store brings its own `rules.json`. When a pattern in it takes more than three seconds for a text, longer for a long one, the command ends and names the rule. So it does when the patterns have taken more than a minute for all texts together, and longer for many. `CHECKPOINT_RULES_MINUTES=10` gives your own ones more. Rules of somebody else can also leave out what you want to keep: `verify` says how many there are, and `save` says when they took out more than is left. Look at that file before you save in such a store. A record that is a link is named by `verify`. A link to the whole store is not: it is a way to the store that you chose, and what counts is the folder to which it leads. All this is looked at once, when a command begins: whoever can write into the store while it runs can still put something else there. No text of more than 64 MB is read, and no more than that at once. So a small store with many long texts does not take your memory, but it can take time, about a quarter of a second for each. This holds for `checkpoint` and not for a `git` that you run in the store yourself.

## A server

- `examples/server/` closes its folder in the same way. It does not start, and makes no key, when others can write in the folder, when that belongs to another account, or when something in it does, is a link, or is a folder in which others can write. When the computer goes down while it writes, a text can be left in a file that ends with `.part`. The next start deletes it, and so does taking out a text of that project.
- `checkpoint push` is the only command that sends something, and it says before how many checkpoints go where and who can read them there. No other command talks to a server, except `fetch` and `pull`.
- Your key stays in your own file. The store has the path. The key is in no message and no argument, and it goes only to the address that you gave: no redirect is followed, and `http` is for this computer only. When Node is set to send `http` through a proxy, the call is refused before the key is read, unless your settings leave out this computer. `https` stays closed on its way through a proxy.
- A server can read all that you push to it. It is not encrypted for you.
- What is in the shared place can be read by everybody in the project, with the whole history of the branch. There is no command that takes it back.
- What comes from a server is looked at like with `checkpoint verify` before it is stored. One that does not pass is not stored, and neither is what is built on it. The look proves that it is whole and what its id says. It does not prove who wrote it: a name in a checkpoint is only a text, and the shared place holds what others wrote. Whoever runs the server can put one into your own place too, also a rule with the name of a person and a quote that they never said, and `pull` brings it into the next brief. Read what came before a model of yours goes on with it.

## What does not travel

The records, `salts/`, `rules.json`, `reader.json`, `events.jsonl` and `servers/` are files beside the git data, and no push and no clone takes them along. Only the seal of a record and the number of its rows are in the checkpoint and go with it: they say that there was a record and how long it was, and nothing of what stands in it. `save --no-seal` keeps that back too. Whoever copies the whole folder copies them too. The date of a commit does travel, and with it the offset of a clock from UTC, which says roughly where somebody lives. So does the day of a `due`, which names its clock. [`docs/COMMANDS.md`](docs/COMMANDS.md#dates-and-clocks) says how to keep it out. The records are readable for their owner only, and they are not encrypted.

The next section says who can open the store on your own computer.

## Other accounts of your computer

On Linux and macOS `init` closes the folder of a new store to every other account but the administrator. A folder that it makes is closed from its first moment on. One that was there before is closed, and then looked into: when something in it is a link, belongs to another account or is a folder that no `init` makes, `init` refuses. When it cannot close the folder, because that belongs to somebody else or the disk knows no rights, it makes the store and says that others can open it. That also holds for a folder of somebody else in which you call `init` as the administrator.

**A store can be open all the same.** One of a version before 0.1.7 may be, and 0.1.7 could take over a folder in which another account had put something. An owner can open one again too: `chmod` does it, and so does `git init --bare --shared` in the store. `checkpoint verify` says when a store is open, with the command that closes it:

```sh
chmod -R go= .checkpoint
```

A copy by `git clone --bare` gets the rights that the system gives to new files, so others can often read it. For `checkpoint` it is no store, and `verify` says nothing of it. Close it in the same way: `chmod -R go= <folder>`.

`save` says it too, once a day at most and beside its answer, and with `--json` only as `open_to_others` in the answer. Is the store open on purpose, then make an empty file `open-on-purpose` in it: `save` stays quiet, and `verify` says only that the file is there. Where others can write in the store, one of them can make it too, so look at that line.

**What closing does not do:**

- It takes back nothing that somebody has read or copied.
- Who already watches a folder of the store goes on seeing the names of new files there, and not what stands in them.
- Who already had a file open goes on reading it, and `events.jsonl` grows: it gets the title of each new checkpoint and a few lines of what is new in it. `checkpoint events --rebuild` afterwards makes a new file, which they do not have. The same holds for a folder in which an older `init` was broken off while it was open, and for files that somebody put into an open folder before `init`: who holds one of them open to write can also change `events.jsonl` and `rules.json` later. Make a store in a new folder, and none of this can be.
- With `chmod 700 .checkpoint` alone, as we wrote for 0.1.7, who already stands in a folder inside goes on reading there, new checkpoints too. That is what the `-R` is for, and nothing says so afterwards: `verify` looks at the folder of the store and not at those inside.
- What another account put into the store stays theirs, and they can read along there. `verify` looks through the whole store and names the first such piece, also one that keeps the store from being opened. It tells them by their owner: of a folder of yours that somebody else moved there, or of a second name for one of your files, nothing tells it. When that piece is a link, delete it first: a copy keeps it. A copy is all yours: `(umask 077; cp -R .checkpoint .checkpoint-new; chmod -R go= .checkpoint-new)`, then put it in the place of the old one. When `.checkpoint` is a link, copy the folder to which it leads. The copy does not know your servers any more: call `checkpoint remote remove` and `remote add` for each.
- On a disk that knows no rights the command changes nothing. There an empty `open-on-purpose` is for you.

Nobody looks at the folders above the store. Who can write in one of them can put another folder in the place of yours. On a Mac nobody looks at an access list (`ls -le`) either. We tried all this on Linux with a second account, and not on a Mac or on a network drive. On Windows the rights are those of the folder above.

A store is not made for two accounts of one computer: some of its files are for their owner only. Give each account a store of its own, and bring them together over a server of yours.

A store is as private as the work it is about. Read it before you give it to somebody.
