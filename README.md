# Checkpoint

Checkpoint keeps what an AI agent did, decided and learned, so that the next session can read it.

```
checkpoint save draft.json   # the agent's notes, as JSON
checkpoint brief             # the text for the next session
```

Each save is a commit in `.checkpoint/`, a small git repository of its own beside your code. It holds the whole memory: a picture of where the work stands, and a list of goals, tasks, decisions, questions, facts, rules and lessons. Each names who said or did it. The reason can be missing.

Checkpoint calls no model, and it sends no checkpoint anywhere until you push. But the brief goes to your agent, and your agent sends it to its model.

This is version 0.1, and the form can still change. It is not on npm, and nobody has tried it on Windows.

Some lines of a brief, from a made-up day in a web shop:

```
- [task:test-order] Make one whole test order with a real card on Thursday. Why: It waits until Thursday, because the bank opens the account for real cards on that day.
- [decision:no-account] Customers order without an account and look up an order with its number and their mail address. Why: An account would keep people from a small order. The number alone could be guessed. Ingrid, 2026-03-02: "Nobody wants another password for tea." Words last changed by builder, not by Ingrid.
- [lesson:mail-retry] Three tries need a longer pause each time: without one the mail server blocks us for ten minutes. Why: The server takes quick tries for an attack.
```

## Begin

You need Node 22 or newer and git 2.45 or newer. This gives you the command `checkpoint`:

```
git clone https://github.com/codmir-labs/checkpoint
cd checkpoint
npm ci && npm run build && npm link
```

When `npm link` says that it may not write there, give npm a folder of your own first: `npm config set prefix ~/.local`, with `~/.local/bin` in your `PATH`.

### With Claude Code

**1. Make a store and copy two files**, in the folder of your project. Here this repository lies beside it:

```
checkpoint init
mkdir .checkpoint-hooks
cp ../checkpoint/examples/agents/* .checkpoint-hooks/
```

**2. Put this into `.claude/settings.json`.** If you have hooks there, add these two:

```json
{
  "hooks": {
    "SessionStart": [
      { "hooks": [{ "type": "command", "command": "cat \"$CLAUDE_PROJECT_DIR/.checkpoint-hooks/memory.md\"; checkpoint brief --words 900 2>/dev/null || true", "timeout": 30 }] }
    ],
    "Stop": [
      { "hooks": [{ "type": "command", "command": "node \"$CLAUDE_PROJECT_DIR/.checkpoint-hooks/ask-to-save.mjs\"", "timeout": 10 }] }
    ]
  }
}
```

Put both into the git of your project if worktrees and clones shall have them.

**3. Start `claude` there and accept the folder.** Before that the hooks do not run, except with `claude -p`.

- **At the start** Claude gets `memory.md`, which says when and how to save, and the brief.
- **While it works** Claude writes the notes and saves them, because `memory.md` asks for it. An agent can forget that.
- **When it stops** the second hook can ask it to save. **It waits 30 minutes first.** Its clock begins at the first answer of a session, and again each time it has asked. In a shorter session it never asks, and that is no fault. It does not ask when you close the window.

`checkpoint log` shows what was saved. [`docs/AGENTS.md`](docs/AGENTS.md) has the rules that let Claude save without asking you, and setups for Codex CLI, GitHub Copilot CLI, Gemini CLI, Qwen Code, Droid, Devin CLI and Antigravity CLI. We tried none of them as they stand there.

**What we tried:** nine sessions of `claude -p` with one model, Sonnet 5.6, in a made-up shop. Three of them had this setup, and each saved by itself. One of the three began with the brief of another: it said what had been decided and why, and did the next piece of work. We have not shown that a different model can go on. [The rest of what we saw.](docs/AGENTS.md#what-we-saw)

### By hand

In an empty folder:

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

With `--changes` you name only the items that are new or changed. The title, the name of the agent and the whole `state` are needed each time:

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

## Where the store is

`init` closes `.checkpoint` to the other accounts on this computer, or says that it could not. The git of your code ignores it, so make your own backup.

**A clone or a `git worktree` has no store of its own.** Checkpoint looks in the folder where you are and in those above it. A worktree inside your project finds your store. One beside it does not: `brief` and `save` end with "There is no store here", and the stop hook asks nothing. To use the first store there, name it before you start the agent:

```
export CHECKPOINT_STORE=/path/to/your-project/.checkpoint
```

On another computer `checkpoint init` makes an empty one, and with a server `pull` can fill it.

## What it can do

| | |
| --- | --- |
| `save`, `brief` | Save a draft, and print the text for the next session. |
| `log`, `show`, `diff`, `blame` | The history, one checkpoint, what changed between two, and who brought an item. |
| `find` | Searches by words, not by meaning. |
| `due` | Open tasks and questions with a date, what is late first. |
| `take-back` | Says that an item was wrong, and why. It no longer holds. The brief still prints it for a while, under "Finished or ended last" and marked "Taken back". The history keeps it. |
| `branch`, `merge` | Memory on several lines. What both sides changed in different ways, you settle first. |
| `remote`, `push`, `fetch`, `pull` | To a server and from there to your other computers. You need [a server](docs/SERVER.md) for it, [a small one](examples/server/README.md) is here. |
| `unread`, `seen`, `bitrate` | What you have not read, and [whether the agent has to wait for you](docs/BITRATE.md). |
| `events`, `graph`, `verify` | JSON for other programs, and whether the store is whole. |

[`docs/COMMANDS.md`](docs/COMMANDS.md) says more. The made-up day in `checkpoint log --graph`:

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

## Keys and private matters

`save` leaves out pieces that look like a key, a password or a login, and what matches your own rules in `.checkpoint/rules.json`:

```json
{ "rules": [{ "name": "client", "words": ["Blue Heron"], "patterns": ["project-\\d{4}"] }] }
```

It says how many pieces it left out, never which. A name, an illness or an amount of money passes, unless a rule of yours names it. Read a store before you give it to anybody. [`SECURITY.md`](SECURITY.md) says what the filter does not find, and [how to take a private text out again](SECURITY.md#take-a-private-text-out-again). A push can carry [the offset of your clock](docs/COMMANDS.md#dates-and-clocks), which says roughly where you live.

## More

- It does not restore files or chats. [`docs/NEIGHBOURS.md`](docs/NEIGHBOURS.md) says what other projects do, and when one fits better.
- [The form](docs/FORMAT.md), [decisions](docs/DECISIONS.md), [notes written by a model](docs/WRITING.md), [a measurement](bench/README.md), [how to work on it](CONTRIBUTING.md), [how to report a weakness](SECURITY.md). License: Apache-2.0.
