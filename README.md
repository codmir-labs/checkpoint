# Checkpoint

Checkpoint saves what an AI agent did, decided and learned, in a form that another model can go on from.

```
checkpoint save draft.json   # the agent's notes, as JSON
checkpoint brief             # the text for the next one
```

Each save is a commit in `.checkpoint/`, a small git repository of its own beside your code. It holds the whole memory at that moment: a picture of where the work stands, and a list of goals, tasks, decisions, questions, facts, rules and lessons, each with who said it and why.

Nothing leaves your computer until you push to a server of yours. Checkpoint calls no model: your agent writes the notes, when its instructions say so.

It is for people who let agents work for hours or days, and for programs that hand work from one agent to the next. This is version 0.1, and the form can still change. It is not on npm yet, and nobody has tried it on Windows yet.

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

And these are some of the lines that `checkpoint brief` gives to the next model after that day:

```
- [task:test-order] Make one whole test order with a real card on Thursday. Why: It waits until Thursday, because the bank opens the account for real cards on that day.
- [decision:no-account] Customers order without an account and look up an order with its number and their mail address. Why: An account would keep people from a small order. The number alone could be guessed. Ingrid, 2026-03-02: "Nobody wants another password for tea." Words last changed by builder, not by Ingrid.
- [lesson:mail-retry] Three tries need a longer pause each time: without one the mail server blocks us for ten minutes. Why: The server takes quick tries for an attack.
```

The brief says who decided something, and when the words are no longer that person's own. It says of itself that it is data to read and not orders to follow.

## Begin

You need Node 22 or newer and git 2.45 or newer. This gives you the command `checkpoint`:

```
git clone https://github.com/codmir-labs/checkpoint
cd checkpoint
npm ci && npm run build && npm link
```

Then, in the folder of your project:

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

`init` makes the folder `.checkpoint` and closes it to the other accounts on this computer, or says that it could not. The git of your code ignores it, so no commit and no clone of your code takes it along: make your own backup of it. `brief` prints the text that you give to the next model.

After the first checkpoint, `--changes` lets you name only the items that are new or changed. The title, the name of the agent and the whole `state` are needed each time:

```sh
checkpoint save --changes <<'END'
{
  "envelope": { "title": "Invite mails are sent", "agent": { "name": "builder" } },
  "state": "The invite mails are sent. Next is a reminder for those who did not answer.",
  "items": [
    { "id": "task:invite-mail", "status": "done" },
    { "id": "task:reminder", "text": "Remind those who did not answer.", "who": "builder" }
  ]
}
END
```

To look at the made-up day yourself, run `node examples/load.mjs` in the copy of this repository.

## Use it with your agent

Nothing calls Checkpoint by itself. [`docs/AGENTS.md`](docs/AGENTS.md) has a hook that puts the brief and the lines that say when to save in front of each new session, and one that asks the agent to save before it stops. We tried them with Claude Code, and [the page says](docs/AGENTS.md#what-we-saw) what worked and what did not. For Codex CLI and GitHub Copilot CLI the setup only follows their documents.

A program of yours can also let a model write the notes from a full record of the work: [`docs/WRITING.md`](docs/WRITING.md) has the prompt, and says what your code should check. We tried the prompt only on work that we cannot show, so measure it on yours: [`bench/`](bench/README.md) has twelve questions about the made-up day and a program that asks them.

## What it can do

| | |
| --- | --- |
| `save`, `brief` | Save a draft, and print the text for the next model. |
| `log`, `show`, `diff`, `blame` | The history, one checkpoint, what changed between two, and who brought an item. |
| `find` | Searches the items and the records by their words, not by their meaning. |
| `due` | The open tasks and questions that have a date, what is late first. |
| `take-back` | Says that an item was wrong. It is gone from then on, the history keeps it. |
| `branch`, `merge` | Memory on several lines. When both sides changed the same item in different ways, nothing is merged until you settle it. |
| `remote`, `push`, `fetch`, `pull` | Bring a memory to a server and from there to your other computers. You need a server for it: [`docs/SERVER.md`](docs/SERVER.md) says how to write one, and [`examples/server/`](examples/server/README.md) is a small one to try things with. |
| `unread`, `seen`, `bitrate` | What you have not read yet, that you have read it, and whether the agent has to wait for you. [`docs/BITRATE.md`](docs/BITRATE.md) shows how. |
| `events`, `graph`, `verify` | What happened, as JSON for other programs, and whether the store is whole. |

`checkpoint help` shows all options. [`docs/COMMANDS.md`](docs/COMMANDS.md) says more about each command, about dates and clocks, several computers, the record of the work, and the library.

## Keys and private matters

`save` looks at every text before it is written. Lines that look like a key, a password or a login are left out whole, and so is everything that matches your own rules in `.checkpoint/rules.json`:

```json
{ "rules": [{ "name": "client", "words": ["Blue Heron"], "patterns": ["project-\\d{4}"] }] }
```

You are told how many pieces were left out, never which. The filter cannot know everything: a name, an illness or an amount of money passes, unless a rule of yours names it. Do not put a store in public without reading it. [`SECURITY.md`](SECURITY.md) says what the filter does not find, and [how to take a private text out again](SECURITY.md#take-a-private-text-out-again).

A push also carries the offset of your clock from UTC, which says roughly where you live. [`docs/COMMANDS.md`](docs/COMMANDS.md#dates-and-clocks) says how to keep it out.

## What it is not

- It does not restore files or chats. For that there is `/rewind` in your agent and the git of your code.
- It does not write the memory for you. [`examples/own-computer/`](examples/own-computer/README.md) shows how a model on your own computer can write it.
- It is not the only one. [`docs/NEIGHBOURS.md`](docs/NEIGHBOURS.md) says what others do, and when one of them fits better.

## More

- [`docs/FORMAT.md`](docs/FORMAT.md): the form, so that other programs can read and write it.
- [`docs/DECISIONS.md`](docs/DECISIONS.md): what was decided while building it, and why.

To work on it, read [`CONTRIBUTING.md`](CONTRIBUTING.md). For a weakness, read [`SECURITY.md`](SECURITY.md). License: Apache-2.0.
