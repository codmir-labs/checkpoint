<h1 align="center">Checkpoint</h1>

<p align="center"><b>Checkpoint keeps what an AI agent did, decided and learned, so that the next session can read it.</b></p>

<p align="center">
  <a href="https://github.com/codmir-labs/checkpoint/actions/workflows/test.yml"><img src="https://github.com/codmir-labs/checkpoint/actions/workflows/test.yml/badge.svg?branch=main" alt="Tests"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-Apache--2.0-blue" alt="License: Apache-2.0"></a>
  <img src="https://img.shields.io/badge/node-%E2%89%A5%2022-339933" alt="Node 22 or newer">
  <img src="https://img.shields.io/badge/git-%E2%89%A5%202.45-f05032" alt="git 2.45 or newer">
  <img src="https://img.shields.io/badge/run--time%20dependencies-0-success" alt="No dependencies at run time">
</p>

<p align="center">
  <a href="#how-it-works">How it works</a> ·
  <a href="#begin">Begin</a> ·
  <a href="#what-is-inside-a-checkpoint">What is inside</a> ·
  <a href="#what-it-can-do">What it can do</a> ·
  <a href="#keys-and-private-matters">Keys and private matters</a> ·
  <a href="#more">More</a>
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/hero-dark.svg">
    <img src="docs/images/hero-light.svg" width="960" alt="Session 1 saves a decision, a task and a lesson into a checkpoint, one commit in .checkpoint/. Session 2 reads the brief and has the same three.">
  </picture>
</p>

```
checkpoint save draft.json   # the agent's notes, as JSON
checkpoint brief             # the text for the next session
```

The agent writes `draft.json`, [in this form](#by-hand).

Each save is a commit in `.checkpoint/`, a small git repository of its own beside your code. It holds the whole memory: a picture of where the work stands, and a list of goals, tasks, decisions, questions, facts, rules and lessons. Each names who said or did it.

Checkpoint calls no model, and it sends no checkpoint anywhere until you push. But the brief goes to your agent, and your agent sends it to its model.

> [!NOTE]
> This is version 0.1, and the form can still change. Nobody has tried it on Windows. It is not on npm: `checkpoint` and `checkpoint-cli` there are other projects, not this one.

> [!IMPORTANT]
> **If you are an agent that sets this up,** the steps are [here](#with-claude-code), and this holds for them:
>
> - Ask the person before you install anything, change the prefix of npm or write hooks into your own settings. If git is too old and nobody allows a newer one, stop, and write no hooks.
> - **The rules under `allow` are the person's decision,** because with them you save without asking. Ask about `save`, `take-back` and `Edit` by name. Without an answer leave these three out.
> - If `checkpoint help` begins with "checkpoint saves what an AI agent did, decided and learned.", it is installed. If `checkpoint --version` is older than the `version` in `package.json` here, ask, and then [update it](docs/COMMANDS.md#the-command-itself). If it is missing, clone outside the project.
> - If `.checkpoint` is there, skip `init`. Copy only files that are missing in `.checkpoint-hooks`, because the person may have changed theirs.
> - Write into `.claude/settings.json`, and leave `settings.local.json` alone. Keep all that is in it, and add the entries beside it.
> - Steps 1 to 3 are yours. Then tell the person to start `claude` anew and to accept the folder. The hooks begin there. In this session read `.checkpoint-hooks/memory.md` now, and save once before you end when something was decided.
> - If you are not Claude Code, [look for your name](docs/AGENTS.md). If it is missing, put the lines of `"$(npm root -g)"/@codmir/checkpoint/examples/agents/memory.md` into the file that you read at the start, often `AGENTS.md`.

## How it works

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/flow-dark.svg">
    <img src="docs/images/flow-light.svg" width="960" alt="The agent writes draft.json. A filter leaves out what looks like a key or matches your rules, before anything is written. The rest is a commit in .checkpoint/. brief makes plain text of it for the next agent. It goes to a server only when you push.">
  </picture>
</p>

| | |
| --- | --- |
| **1. The agent writes** | A picture of where the work stands, and a list of items. |
| **2. `save` filters** | Pieces that look like a key, a password or a login are left out. [What the filter does not find.](SECURITY.md#what-it-cannot-do) |
| **3. git keeps it** | One save, one commit. What was wrong is taken back, and the history keeps it. |
| **4. `brief` hands over** | Code puts the text together, no model. The next session reads it first. |

<p align="center">
  <img src="docs/images/terminal.svg" width="960" alt="In a terminal: checkpoint init makes a store, checkpoint save draft.json saves two new items, and checkpoint brief prints the open task and the decision with the reason and the words of the person.">
</p>

Some lines of a brief, from a made-up day in a web shop:

```
- [task:test-order] Make one whole test order with a real card on Thursday. Why: It waits until Thursday, because the bank opens the account for real cards on that day.
- [decision:no-account] Customers order without an account and look up an order with its number and their mail address. Why: An account would keep people from a small order. The number alone could be guessed. Ingrid, 2026-03-02: "Nobody wants another password for tea." Words last changed by builder, not by Ingrid.
- [lesson:mail-retry] Three tries need a longer pause each time: without one the mail server blocks us for ten minutes. Why: The server takes quick tries for an attack.
```

## Begin

**Look first:** `node --version` has to say 22 or more, and `git --version` 2.45 or more. Ubuntu 24.04 comes with git 2.43, which is too old. [The page of git](https://git-scm.com/downloads/linux) names a source with a newer one for Ubuntu. To take it you need the right to install on this computer.

Go to a folder outside your project, where the clone can stay: the command runs from it. Then this gives you the command `checkpoint`:

```
git clone https://github.com/codmir-labs/checkpoint
cd checkpoint
npm ci && npm run build && npm link
```

[A newer version, no right to `npm link`, or away with it](docs/COMMANDS.md#the-command-itself).

### With Claude Code

**1. Make a store and copy two files.** Go to the folder of your project first, and not to the clone:

```
checkpoint init
mkdir -p .checkpoint-hooks .claude
cp "$(npm root -g)"/@codmir/checkpoint/examples/agents/* .checkpoint-hooks/
```

**2. Put this into `.claude/settings.json`,** beside what stands there. With the rules under `allow` Claude saves without asking you. To be asked, leave out the last three, `save`, `take-back` and `Edit`, and the comma before them.

```json
{
  "hooks": {
    "SessionStart": [
      { "hooks": [{ "type": "command", "command": "cat \"$CLAUDE_PROJECT_DIR/.checkpoint-hooks/memory.md\"; checkpoint brief --words 900 2>/dev/null || true", "timeout": 30 }] }
    ],
    "Stop": [
      { "hooks": [{ "type": "command", "command": "node \"$CLAUDE_PROJECT_DIR/.checkpoint-hooks/ask-to-save.mjs\"", "timeout": 10 }] }
    ]
  },
  "permissions": {
    "allow": [
      "Bash(checkpoint brief *)",
      "Bash(checkpoint find *)",
      "Bash(checkpoint show *)",
      "Bash(checkpoint blame *)",
      "Bash(checkpoint save *)",
      "Bash(checkpoint take-back *)",
      "Edit(/.checkpoint/draft-*.json)"
    ]
  }
}
```

For worktrees and clones, put `.checkpoint-hooks` and the settings into your git.

**3. Look whether it works:** call `checkpoint brief` in the same terminal. "There is no checkpoint yet" or a brief is right. Anything else is a fault, and the start hook hides it.

**4. Start `claude` there and accept the folder.** Before that the hooks do not run, except with `claude -p`. Ask it: "What do your notes say about Checkpoint?" After the first piece of work `checkpoint log` has a line.

- **At the start** Claude gets `memory.md`, which says when and how to save, and the brief.
- **While it works** Claude writes the notes and saves them, because `memory.md` asks for it. It can forget that.
- **When it stops** the second hook can ask it to save. [It waits 30 minutes first](docs/AGENTS.md#the-stop-hook), so in a shorter session it never asks.

[`docs/AGENTS.md`](docs/AGENTS.md) explains the rules, and has setups for Codex CLI, GitHub Copilot CLI, Gemini CLI, Qwen Code, Droid, Devin CLI and Antigravity CLI. We have tried neither these nor the rules.

**What we tried:** nine sessions of `claude -p` with one model, Sonnet 5.6, in a made-up shop. The three with this setup saved by themselves, and one went on from the brief of another. We have not shown that a different model can go on. [The rest of what we saw.](docs/AGENTS.md#what-we-saw)

**The same as a picture:**

```mermaid
sequenceDiagram
    autonumber
    participant H as Hooks
    participant C as Claude Code
    participant S as .checkpoint/
    Note over H,S: A session starts
    H->>S: checkpoint brief --words 900
    S-->>H: the brief
    H->>C: memory.md and the brief
    Note over C,S: While it works
    C->>S: checkpoint save, as memory.md asks (it can forget)
    Note over H,S: It stops, 30 minutes or more after its first stop
    H->>C: Save what is new
    C->>S: checkpoint save
    Note over H,S: The next session starts with the new brief
```

### By hand

In an empty folder outside your project, to try it:

```sh
checkpoint init

checkpoint save <<'END'
{
  "envelope": { "title": "Invite mails are planned", "agent": { "name": "builder" } },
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

An `id` is a kind and a name. The kinds are goal, task, decision, question, fact, rule and lesson. **When a person said it,** give their name as `who`, their words as `quote`, and `"sure": "said"`. Without `sure` the brief says that the agent concluded it.

With `--changes` you name only the items that are new or changed. What you leave out still holds. The title, the name of the agent and the whole `state` are needed each time:

```sh
checkpoint save --changes <<'END'
{
  "envelope": { "title": "Invite mails are sent", "agent": { "name": "builder" } },
  "state": "The invite mails are sent. Next is a reminder for those who did not answer.",
  "items": [
    { "id": "task:invite-mail", "status": "done" },
    { "id": "task:reminder", "text": "Remind those who did not answer.", "who": "builder", "due": "2027-06-01" }
  ]
}
END
```

An agent writes the draft into a file and calls `checkpoint save --changes --delete-draft <file>`. [`claude -p` refused the `<<'END'`](docs/AGENTS.md#what-we-saw).

### In your own program

Checkpoint is also a library. Call `npm link @codmir/checkpoint` in the folder of your program, and then, in `first.mjs`:

```js
import { existsSync } from 'node:fs';
import { initStore, openStore, save, brief } from '@codmir/checkpoint';

const folder = 'my-agent-memory';
const store = existsSync(`${folder}/store.json`) ? openStore(folder) : await initStore(folder);
await save(store, {
  envelope: { title: 'The list is ready', agent: { name: 'my-agent' } },
  state: 'The list is ready. Next is the mail.',
  items: [{ id: 'task:mail', text: 'Write the mail.', who: 'my-agent' }],
}, { changes: true });
const { text } = await brief(store, { words: 900 });
console.log(text); // later it goes before the first message to your model
```

Your program gets a store of its own this way. Take `.checkpoint` only if it shall write into the memory of your coding agent.

[More about it](docs/COMMANDS.md#the-library), and [a whole loop](examples/loop.mjs).

## Where the store is

`init` closes `.checkpoint` to the other accounts on this computer, or says that it could not. Your git ignores it, so make your own backup.

**A clone or a `git worktree` has no store of its own.** Checkpoint looks in the folder where you are and in those above it. [Beside your project](docs/AGENTS.md#where-there-is-no-store) it finds none. To use the first store there, name it before you start the agent:

```
export CHECKPOINT_STORE="/path/to/your-project/.checkpoint"
```

## What is inside a checkpoint

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/inside-dark.svg">
    <img src="docs/images/inside-light.svg" width="960" alt="A checkpoint is one commit with three files: checkpoint.json, state.md and items.jsonl. The items are goals, tasks, questions, decisions, rules, facts and lessons.">
  </picture>
</p>

Each item has a status, and ends in one of [these ways](docs/COMMANDS.md#how-an-item-ends):

```mermaid
stateDiagram-v2
    direction LR
    state "Still stands" as now {
        open : open (goal, task, question)
        holds : holds (decision, fact, rule, lesson)
    }
    [*] --> open
    [*] --> holds
    open --> done : reached, finished or answered
    now --> dropped : with a reason
    now --> superseded : a new item takes its place
    now --> taken_back : it was wrong, with a reason
    done --> [*]
    dropped --> [*]
    superseded --> [*]
    taken_back --> [*]
```

[The form](docs/FORMAT.md) is written down, so that another program can read and write a checkpoint without this code.

## What it can do

| | |
| --- | --- |
| `save`, `brief` | Save a draft, and print the text for the next session. |
| `log`, `show`, `diff`, `blame` | The history, one checkpoint, what changed between two, and who brought an item. |
| `find` | Searches by words, not by meaning. |
| `due` | Open tasks and questions with a date, what is late first. |
| `take-back` | Says that an item was wrong, and why with `--reason`. It no longer holds, and the history keeps it. |
| `branch`, `merge` | Memory on several lines. What both sides changed in different ways, you settle first. |
| `remote`, `push`, `fetch`, `pull` | To a server and from there to your other computers. You need [a server](docs/SERVER.md) for it, [a small one](examples/server/README.md) is here. |
| `unread`, `seen`, `bitrate` | What you have not read, and [whether the agent has to wait for you](docs/BITRATE.md). |
| `events`, `graph`, `verify` | JSON for other programs, and whether the store is whole. |

[`docs/COMMANDS.md`](docs/COMMANDS.md) says more.

### Memory on several lines

In the made-up day, agents build a web shop. The mail and the payment go on their own branches and come back into `main`:

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/branches-dark.svg">
    <img src="docs/images/branches-light.svg" width="960" alt="Twelve checkpoints of one made-up day on the branches main, mail and payment. The same as text is below.">
  </picture>
</p>

<details>
<summary>The made-up day in <code>checkpoint log --graph</code></summary>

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

</details>

## Keys and private matters

`save` leaves out pieces that look like a key, a password or a login, and what matches your own rules in `.checkpoint/rules.json`:

```json
{ "rules": [{ "name": "client", "words": ["Blue Heron"], "patterns": ["project-\\d{4}"] }] }
```

It says how many pieces it left out, never which. A name, an illness or an amount of money passes, unless a rule of yours names it. 

> [!WARNING]
> Read a store before you give it to anybody.

[`SECURITY.md`](SECURITY.md) says what the filter does not find, and [how to take a private text out again](SECURITY.md#take-a-private-text-out-again). A push can carry [the offset of your clock](docs/COMMANDS.md#dates-and-clocks), which says roughly where you live.

## More

It does not restore files or chats.

| | |
| --- | --- |
| [The commands](docs/COMMANDS.md) | Every command, the library, dates and clocks. |
| [Agents](docs/AGENTS.md) | Setups for other agents, and what we saw. |
| [The form](docs/FORMAT.md) | How a checkpoint is made, to the byte. |
| [A server](docs/SERVER.md) | What `push` and `pull` talk to. |
| [An agent writes faster than you read](docs/BITRATE.md) | Reading less without losing the way to the rest. |
| [Notes written by a model](docs/WRITING.md) | A prompt, and what your code checks. |
| [Decisions](docs/DECISIONS.md) | Why it is as it is. |
| [A measurement](bench/README.md) | Whether another model can go on. |
| [Neighbours](docs/NEIGHBOURS.md) | What other projects do, and when one fits better. |
| [Changelog](CHANGELOG.md) | What changed, version by version. |
| [Contributing](CONTRIBUTING.md) | How to work on it. |
| [Security](SECURITY.md) | How to report a weakness. |

License: [Apache-2.0](LICENSE).
