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
- It does not reach back. What was saved before a rule existed stays in the history of git, also after `take-back`. A record is a plain file in `records/`: delete it and it is gone.
- `read` does not filter. Its reports are the text of your chat.
- It does not stop a text from giving orders to the next model. A brief says that it is data and not orders, and letters that nobody sees are written out in it, like `<U+200F>`. That is all it can do.
- It does not write out everything in which something can hide. [`docs/FORMAT.md`](docs/FORMAT.md#reading) names the letters. What stays, because people write with it: the joiners U+200C and U+200D and the variation signs, also alone and in long rows, and a few letters of Korean, Mongolian, Khmer and music beside a letter that is seen. Blanks of all widths stay too, U+2800 and U+3000 among them, and signs that Unicode counts as seen while a program may draw nothing, like U+1D159. Who has to be sure looks at the letters of `--json` one by one.

## An agent that says it was read

`checkpoint bitrate` says when an agent has to wait for its reader. It answers and stops nobody: the program that runs the agent has to ask and to obey. An agent that may run every command can also run `checkpoint seen` or `checkpoint bitrate --ahead none`, or write `reader.json` itself. If the limit matters to you:

- Refuse the agent `checkpoint seen`, and `checkpoint bitrate` with `--ahead` or `--speed`, in the rules of the program that runs it. That stops an honest mistake. A shell knows many ways to write the same command.
- What holds is another user of the computer: ask as yourself, outside of what the agent can reach, and let the agent have no right to write in the store. Then a program of yours saves its drafts.

## A store from another computer

Its settings cannot make our calls of git start a program or fetch something. What the store lacks is reported as missing. A store with a link in place of one of its files, or with hooks or an include in its config, is refused. This holds for `checkpoint` and not for a `git` that you run in the store yourself.

## A server

- `checkpoint push` is the only command that sends something, and it says before how many checkpoints go where and who can read them there. No other command talks to a server, except `fetch` and `pull`.
- Your key stays in your own file. The store has the path. The key is in no message and no argument, and it goes only to the address that you gave: no redirect is followed, and `http` is for this computer only. When Node is set to send `http` through a proxy, the call is refused before the key is read, unless your settings leave out this computer. `https` stays closed on its way through a proxy.
- A server can read all that you push to it. It is not encrypted for you.
- What is in the shared place can be read by everybody in the project, with the whole history of the branch. There is no command that takes it back.
- What comes from a server is looked at like with `checkpoint verify` before it is stored. One that does not pass is not stored, and neither is what is built on it. The look proves that it is whole and what its id says. It does not prove who wrote it: a name in a checkpoint is only a text, and the shared place holds what others wrote. Read it before a model of yours goes on with it.

## What does not travel

The records, `rules.json`, `reader.json`, `events.jsonl` and `servers/` are files beside the git data, and no push and no clone takes them along. `checkpoint push` says nothing about them either. Whoever copies the whole folder copies them too. The date of a commit does travel, and with it the offset of a clock from UTC, which says roughly where somebody lives. The [README](README.md#what-stays-on-your-computer) says how to keep it out. The records are readable for their owner only, and they are not encrypted.

A store is as private as the work it is about. Read it before you give it to somebody.
