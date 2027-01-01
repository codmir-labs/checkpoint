# Use it with your agent

Checkpoint calls no model, and no agent calls Checkpoint by itself. Three things bring them together:

1. **Lines** that say when to save, and in which form.
2. **A start hook** that puts the brief in front of each new session.
3. **A stop hook** that asks the agent to save before it stops.

With Claude Code the start hook brings the lines too, so they arrive each time. The other agents read them in `AGENTS.md`. Lines are a request, and an agent can forget them: that is what the stop hook is for.

| | Tried? |
| --- | --- |
| Claude Code | Yes, with version 2.1.354. [What we saw](#what-we-saw). |
| Codex CLI, GitHub Copilot CLI | **No.** The setup follows their documents, read on 31 December 2026. |
| The others | **No.** Only what their documents say. |

Make a store in the folder of your project first: `checkpoint init`.

Then copy the two files of [`examples/agents/`](../examples/agents) into a folder `.checkpoint-hooks` in your project:

- [`memory.md`](../examples/agents/memory.md) has the lines. Change them as you like.
- [`ask-to-save.mjs`](../examples/agents/ask-to-save.mjs) is the stop hook. It is for all three agents below and needs only Node.

An agent that starts on a fresh computer each time, as many do in the cloud, finds no store there.

## The stop hook

An agent stops after each answer. When 30 minutes have gone by since its first stop, or since it was asked last, the script lets it go on once and asks it to save what is new. It never asks twice in a row, and never where there is no store, for example in the copy of a colleague.

It does not ask in the first 30 minutes, or in the middle of one long answer. When somebody closes the window, it does not ask either. There only the lines help.

The hook that runs at the end of a session is no place to save: the model cannot answer there any more, and only the model can write the draft.

## Claude Code

`.claude/settings.json`:

```json
{
  "hooks": {
    "SessionStart": [
      { "hooks": [{ "type": "command", "command": "cat \"$CLAUDE_PROJECT_DIR/.checkpoint-hooks/memory.md\" && checkpoint brief --words 900", "timeout": 30 }] }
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
      "Edit(.checkpoint/draft-*.json)"
    ]
  }
}
```

- The hooks and the `allow` part count once you have accepted the folder in Claude Code. `claude -p` never asks for that: there the hooks run anyway, and the `allow` part is ignored. Give the same rules with `--allowedTools`.
- What the rules allow: [by the documents](https://code.claude.com/docs/en/permissions#compound-commands) each part of a joined command needs a rule of its own, so `checkpoint save x && rm y` is not covered. For `$(...)` inside a command we did not find it said, and we tried none of this. `save` may read any file as a draft or a record, and with `--delete-draft` it deletes the one draft that it has saved. The `Edit` rule covers only files with such a name in `.checkpoint`.
- By its documents the start hook also runs after `/clear` and after the chat was shortened, so the lines and the brief come back.
- **Why 900 words:** Claude Code takes at most 10,000 characters from a hook. When the text is longer, the model gets only the first 2,000 and the name of a file with the rest. The lines and the brief of the made-up day have about 6,200 together, and nothing is left out. With a made-up memory of 21 days and 617 items they have about 7,400, and about 9,900 when the picture is as long as it may be, in long words. Longer words or addresses can go above the limit. Take fewer words when that happens.
- **With `CLAUDE.md` in place of the hook:** put the lines there and take `checkpoint brief --words 1200` alone as the start hook. Claude Code reads `AGENTS.md` by itself only from version 2.1.277 on, and only where no `CLAUDE.md` or `CLAUDE.local.md` is in the folder or in one above it. Where there is one, put the line `@AGENTS.md` into a `CLAUDE.md`. And it reads none of them in a folder that nobody has accepted, and says nothing about it: start `claude` there once and accept it.

## Codex CLI

Put the lines of `memory.md` into `AGENTS.md`, and this into `.codex/hooks.json`:

```json
{
  "hooks": {
    "SessionStart": [
      { "hooks": [{ "type": "command", "command": "checkpoint brief --words 1200", "timeout": 30 }] }
    ],
    "Stop": [
      { "hooks": [{ "type": "command", "command": "node \"$(git rev-parse --show-toplevel)/.checkpoint-hooks/ask-to-save.mjs\"", "timeout": 10 }] }
    ]
  }
}
```

Trust the project, then look at both hooks with `/hooks` and allow them. [Until then none runs](https://learn.chatgpt.com/docs/hooks.md), and after each change you have to allow it again. Codex shows the model about 2,500 tokens of a hook. Of a longer text it shows the beginning and the end, and the name of a file with all of it. We did not count the tokens of a brief.

## GitHub Copilot CLI

Put the lines of `memory.md` into `AGENTS.md`, and this into `.github/hooks/checkpoint.json`:

```json
{
  "version": 1,
  "hooks": {
    "sessionStart": [
      { "type": "command", "bash": "checkpoint brief --words 1200 | node -p 'JSON.stringify({ additionalContext: require(\"fs\").readFileSync(0, \"utf8\") })'", "timeoutSec": 30 }
    ],
    "agentStop": [
      { "type": "command", "bash": "node .checkpoint-hooks/ask-to-save.mjs", "timeoutSec": 10 }
    ]
  }
}
```

[Copilot takes only JSON from a start hook](https://docs.github.com/en/copilot/reference/hooks-reference), so the second half of the command wraps the brief. Copilot CLI also reads `.claude/settings.json`. Where both files are, a hook may run twice.

## Others

- **OpenCode** reads [`AGENTS.md`](https://opencode.ai/docs/instructions/), so the lines work without more. We know of no hook for a command.
- **Zed** takes [the first file it finds](https://github.com/zed-industries/zed/blob/main/docs/src/ai/rules.md) of a list. `AGENTS.md` is on it, behind `.rules`, `.cursorrules` and others.
- **Gemini CLI** has [a start hook](https://github.com/google-gemini/gemini-cli/blob/main/docs/hooks/reference.md) that takes JSON, in another form than Copilot's.
- **Cursor**, now Grok Build, has [hooks](https://docs.grok.com/build/agents-window/hooks.md) for the start and the stop, with other names for the fields. The script does not fit them as it is.
- **Aider** reads a file when [`read:` in `.aider.conf.yml`](https://aider.chat/docs/usage/conventions.html) names it. So write the brief into a file before you start it.

## What we saw

Nine sessions of `claude -p` with the model Sonnet 5.6, in a made-up tea shop, in folders that nobody had accepted. We started them with `--setting-sources project` and without the own memory of Claude Code, so that nothing else could tell the agent what it should know.

**With the setup above, two sessions, one after the other, and a third one:**

- The first one did a small piece of work and saved by itself before it ended, in the right form at the first try: two decisions with the exact words and the reasons, and a task that waits.
- The second one was asked what had been decided and why. It answered right from the brief. Then it did the next piece of work and saved by itself again: the task that waited was closed, and a new decision was there.
- Both still deleted the draft with `rm`. A third session did the first piece of work again in a new folder with `--delete-draft`, and without a right to `rm`: it saved by itself at the first try, and the draft was gone.
- The stop hook did not ask in any of them, because 30 minutes were not over. So nothing but the lines made the agent save.

**In the six sessions before, with the lines only in `AGENTS.md` or `CLAUDE.md`:**

- Claude Code never loaded the file, because nobody had accepted the folder. In an accepted one it knew the file at once. A whole piece of work there we have not tried.
- In three sessions the agent opened the file by itself while it looked around, and saved. In the two others that had work to save, nothing was saved until the stop hook asked.
- The stop hook has to name the form. When it only said "save", the agent guessed the fields one by one until its turns were used up. With the form in the question it saved, after one refused draft, but left a finished task open and a decision standing that no longer held. So we added to the question what a new item needs and how a task ends. These sentences we did not try with a model. To see the hook at work we set its clock back by 31 minutes.

**The draft goes through a file,** because `claude -p` refused the JSON as a `<<'END'` in the command line: it could not check it.

**Not tried: the `allow` part above.** In a folder that nobody has accepted it is ignored, so we gave the same rules with `--allowedTools`, and let Claude Code edit files with `--permission-mode acceptEdits`.
