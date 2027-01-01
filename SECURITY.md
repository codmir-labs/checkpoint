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

When all is well, delete the old store. This cannot be undone:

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

Its settings cannot make our calls of git start a program or fetch something. What the store lacks is reported as missing. A store with a link in place of one of its files, or with hooks or an include in its config, is refused. This holds for `checkpoint` and not for a `git` that you run in the store yourself.

## A server

- `checkpoint push` is the only command that sends something, and it says before how many checkpoints go where and who can read them there. No other command talks to a server, except `fetch` and `pull`.
- Your key stays in your own file. The store has the path. The key is in no message and no argument, and it goes only to the address that you gave: no redirect is followed, and `http` is for this computer only. When Node is set to send `http` through a proxy, the call is refused before the key is read, unless your settings leave out this computer. `https` stays closed on its way through a proxy.
- A server can read all that you push to it. It is not encrypted for you.
- What is in the shared place can be read by everybody in the project, with the whole history of the branch. There is no command that takes it back.
- What comes from a server is looked at like with `checkpoint verify` before it is stored. One that does not pass is not stored, and neither is what is built on it. The look proves that it is whole and what its id says. It does not prove who wrote it: a name in a checkpoint is only a text, and the shared place holds what others wrote. Read it before a model of yours goes on with it.

## What does not travel

The records, `salts/`, `rules.json`, `reader.json`, `events.jsonl` and `servers/` are files beside the git data, and no push and no clone takes them along. Only the seal of a record and the number of its rows are in the checkpoint and go with it: they say that there was a record and how long it was, and nothing of what stands in it. `save --no-seal` keeps that back too. Whoever copies the whole folder copies them too. The date of a commit does travel, and with it the offset of a clock from UTC, which says roughly where somebody lives. So does the day of a `due`, which names its clock. [`docs/COMMANDS.md`](docs/COMMANDS.md#dates-and-clocks) says how to keep it out. The records are readable for their owner only, and they are not encrypted.

On your own computer `init` closes the folder of a new store to every other account. When it cannot, because the folder belongs to somebody else or the disk knows no rights, it makes the store and says that others can open it. A store of a version before 0.1.7 may be open: `chmod 700 .checkpoint` closes it. A store is not made for two accounts of one computer: some of its files are for their owner only. Give each account a store of its own, and bring them together over a server of yours. On Windows the rights are those of the folder above.

A store is as private as the work it is about. Read it before you give it to somebody.
