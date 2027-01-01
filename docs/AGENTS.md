# Use it with your agent

Checkpoint calls no model, and no agent calls Checkpoint by itself. Three things bring them together:

1. **Lines** that say when to save, and in which form.
2. **A start hook** that puts the brief in front of each new session.
3. **A stop hook** that asks the agent to save before it stops.

Lines are a request, and an agent can forget them: that is what the stop hook is for.

Find your agent here:

| Agent | Where its hooks stand | Lines | Brief at the start | Question at the stop |
| --- | --- | --- | --- | --- |
| [Claude Code](#claude-code) | `.claude/settings.json` | from the hook | yes | yes |
| [Codex CLI](#codex-cli-qwen-code-and-droid) | `.codex/hooks.json` | `AGENTS.md` | yes | yes |
| [Qwen Code](#codex-cli-qwen-code-and-droid) | `.qwen/settings.json` | `AGENTS.md` | yes | yes |
| [Droid](#codex-cli-qwen-code-and-droid) | `.factory/settings.json` | `AGENTS.md` | yes | yes |
| [GitHub Copilot CLI](#github-copilot-cli) | `.github/hooks/checkpoint.json` | `AGENTS.md` | yes | yes |
| [Gemini CLI](#gemini-cli) | `.gemini/settings.json` | `AGENTS.md`, when you name it | yes | yes |
| [Devin CLI](#devin-cli) | `.devin/hooks.v1.json` | `AGENTS.md` | yes | yes |
| [Antigravity CLI](#antigravity-cli) | `.agents/hooks.json` | `AGENTS.md` | yes | yes |
| Grok Build, the app that was Cursor | [`.cursor/hooks.json`](https://docs.grok.com/build/agents-window/hooks.md) | not found in its documents | no sample yet: the brief may come after the first answer has begun. The program for the terminal takes none | the script knows its words |
| Kiro | [`.kiro/hooks/`](https://kiro.dev/docs/hooks/types/) | `AGENTS.md` | no sample yet: its CLI cuts a long text | its page names no way to go on |
| Kimi Code | [only `~/.kimi-code/config.toml`](https://github.com/MoonshotAI/kimi-code/blob/main/docs/en/customization/hooks.md), for all your projects together | `AGENTS.md` | no sample | the script knows its words |
| OpenCode | no command as a hook, only [plugins](https://opencode.ai/docs/build/plugins/server.md) | [`AGENTS.md`](https://opencode.ai/docs/instructions/) | no sample yet | no |
| Zed | none | [the first file it finds](https://github.com/zed-industries/zed/blob/main/docs/src/ai/instructions.md) of a list: `AGENTS.md` stands behind `.rules`, `.cursorrules` and others | no | no |
| Aider | none | what [`read:` in `.aider.conf.yml`](https://aider.chat/docs/usage/conventions.html) names | write it into a file before you start Aider, and name that too | no |

**We tried only Claude Code**, as `claude -p` with version 2.1.354 and the model Sonnet 5.6: [what we saw](#what-we-saw). All the rest is what the documents of each agent say. The commands are for a Unix shell, and nobody has tried them on Windows.

## Set it up

1. Get the command `checkpoint`: [the README says how](../README.md#begin). It needs Node 22 and git 2.45 or newer. Then go to the folder of your project, and not to the clone, and make a store: `checkpoint init`.
2. Copy the two files of [`examples/agents/`](../examples/agents) into a folder `.checkpoint-hooks` in your project: `mkdir -p .checkpoint-hooks`, then `cp "$(npm root -g)"/@codmir/checkpoint/examples/agents/* .checkpoint-hooks/`.
   - [`memory.md`](../examples/agents/memory.md) has the lines. Change them as you like. When you copy again, your own lines are gone: keep them first, or copy only `ask-to-save.mjs`.
   - [`ask-to-save.mjs`](../examples/agents/ask-to-save.mjs) is the stop hook, the same for all agents. It needs only Node.

   With Codex CLI, Droid and GitHub Copilot CLI the project has to be the root of a git repository. If it is not, write the full path of `ask-to-save.mjs` into the command. Otherwise the stop hook fails, and the agent is never asked to save. GitHub Copilot CLI reads `.github/hooks` only in the root of the repository, so there the file goes into that root, and not into your project.
3. Put the sample of your agent into its file. If the file is there already, keep all that is in it, and add one entry for the start and one for the stop beside what stands there.
4. With every agent but Claude Code, put the lines of `memory.md` into `AGENTS.md`.
5. Call `checkpoint brief` in the same terminal. "There is no checkpoint yet" or a brief is right. Anything else is a fault that the start hook would not show.
6. Start the agent in the folder of your project. From a folder below it Claude Code does not read `.claude/settings.json`, [by its documents](https://code.claude.com/docs/en/settings). The hooks begin with the next session. The one that has set them up reads `memory.md` by itself, and saves once before it ends when something was decided.

**Your agent is not in the table?** Then the lines alone are the way: put those of `memory.md` into the file that it reads at the start, for many that is `AGENTS.md`. They tell it to run `checkpoint brief` and to save.

## Where there is no store

The git of your code ignores `.checkpoint`. So a clone, a worktree and a fresh computer in the cloud come without it. There `checkpoint brief` ends with the code 1 and says "There is no store here", the start hook gives the lines and no brief, and the stop hook asks nothing.

- **A worktree inside your project** finds your store, because Checkpoint also looks in the folders above. By its documents `claude --worktree` makes its worktrees there, in `.claude/worktrees/`. Whether Claude Code may then write a draft into the store of the main folder we have not tried.
- **A worktree beside your project** does not find it. Name the store before you start the agent: `export CHECKPOINT_STORE="/path/to/your-project/.checkpoint"`. The commands, the stop hook and the lines for the agent go by it.
- **Another computer** needs `checkpoint init`. The store is empty then. With a server, [`checkpoint pull`](COMMANDS.md#on-several-computers) fills it.
- `.checkpoint-hooks` and the settings have to be there too. Put them into the git of your code if worktrees and clones shall have them.
- Do not copy `.checkpoint` into a worktree, and do not name it in `.worktreeinclude`. The copy would be a second memory, and what is saved in one is not in the other.

The start hook is as quiet about a store that cannot be read, or where there is no program `checkpoint`. The lines tell the agent to run `checkpoint brief` by itself when none stands there, and so it hears the reason. We tried the commands of this section in a shell, and none of it with an agent.

## The stop hook

**It waits 30 minutes before it asks.** That is no fault. An agent stops after each answer, and the script runs each time. At the first stop of a session it only starts its clock. At the first stop after 30 minutes it asks the agent to save what is new, lets it go on once, and starts the clock again. So a session with one answer, or a shorter one, is never asked.

It never asks twice in a row. It goes by its own clock and does not look when the last save was, so it can ask right after one. It does not ask in the middle of one long answer, when somebody closes the window, or where there is no store. In the first two cases only the lines help.

Its clock is an empty file in the folder for temporary files. Where that is full or closed to it, the hook fails with one line that says so, and does not ask.

To have it ask sooner, change `MINUTES` in your copy of `ask-to-save.mjs`.

The hook that runs at the end of a session is no place to save: the model cannot answer there any more, and only the model can write the draft.

## Claude Code

`.claude/settings.json`, the same as in the README:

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

- The start hook gives the lines of `memory.md` and the brief, and the brief also when `memory.md` is missing. The brief goes to Claude Code, and Claude Code sends it to its model. Checkpoint itself sends nothing there.
- The hooks and the `allow` part count once you have accepted the folder in Claude Code. `claude -p` never asks for that: there the hooks run anyway, and the `allow` part is ignored. Give the same rules with `--allowedTools`.
- **To be asked before each save,** leave out the last three rules, `save`, `take-back` and `Edit`, and the comma before them. The four others save no notes.
- What the rules allow: [by the documents](https://code.claude.com/docs/en/permissions#compound-commands) each part of a joined command needs a rule of its own, so `checkpoint save x && rm y` is not covered. For `$(...)` inside a command we did not find it said, and we tried none of this. `save` may read any file as a draft or a record, and with `--delete-draft` it deletes the one draft that it has saved. The `Edit` rule covers only files with such a name in `.checkpoint` in the folder where you started. Its first `/` stands for that folder: without it the rule goes by the folder in which Claude is at the moment.
- By its documents the start hook also runs after `/clear` and after the chat was shortened, so the lines and the brief come back.
- **Why 900 words:** Claude Code takes at most 10,000 characters from a hook. When the text is longer, the model gets only the first 2,000 and the name of a file with the rest. The lines and the brief of the made-up day have about 6,200 together, and nothing is left out. With a made-up memory of 21 days and 617 items they have about 7,400, and about 9,900 when the picture is as long as it may be, in long words. Longer words or addresses can go above the limit. Take fewer words when that happens.
- **With `CLAUDE.md` in place of the hook:** put the lines there and take `checkpoint brief --words 1200 2>/dev/null || true` alone as the start hook. Claude Code reads `AGENTS.md` by itself only from version 2.1.277 on, and only where no `CLAUDE.md` or `CLAUDE.local.md` is in the folder or in one above it. Where there is one, put the line `@AGENTS.md` into a `CLAUDE.md`. And it reads none of them in a folder that nobody has accepted, and says nothing about it: start `claude` there once and accept it.

## Codex CLI, Qwen Code and Droid

The three take the same text, each in its own file: `.codex/hooks.json`, `.qwen/settings.json` or `.factory/settings.json`.

```json
{
  "hooks": {
    "SessionStart": [
      { "hooks": [{ "type": "command", "command": "checkpoint brief --words 1200 2>/dev/null || true", "timeout": 30 }] }
    ],
    "Stop": [
      { "hooks": [{ "type": "command", "command": "node \"${QWEN_PROJECT_DIR:-$(git rev-parse --show-toplevel)}/.checkpoint-hooks/ask-to-save.mjs\"", "timeout": 10 }] }
    ]
  }
}
```

- **Codex CLI.** Written from its documentation on January 1, 2027, not tried. Trust the project, then look at both hooks with `/hooks` and allow them. [Until then none runs](https://learn.chatgpt.com/docs/hooks.md), and after each change you have to allow it again. Codex shows the model about 2,500 tokens of a hook, and its source counts four bytes as one token. Of a longer text it shows the beginning and the end, and the name of a file with all of it. The brief of a made-up memory of 21 days had 7,476 bytes. In Chinese or Cyrillic the limit comes much sooner.
- **Qwen Code.** Written from its documentation on January 1, 2027, not tried. At the next start it lists [the hooks of a project](https://github.com/QwenLM/qwen-code/blob/main/docs/users/features/hooks.md) and asks you to approve them, and after each change again. With `qwen -p` it does not ask, and runs them unless you have refused them. It names the folder of your project in `QWEN_PROJECT_DIR`, so that need not be the root of a git repository. Codex CLI and Droid do not set this name, and there the command asks git.
- **Droid.** Written from its documentation on January 1, 2027, not tried. `.factory` stands in the root of your git, or in a folder between that and the one where you start. It runs [no hook](https://docs.factory.com/harness/hooks.md) before you have trusted the folder, but `droid exec` does not ask for that and runs them anyway. If you have a `.factory/hooks.json`, put both hooks there, with no `hooks` around them: what it has for an event replaces what `settings.json` has for it.

## GitHub Copilot CLI

`.github/hooks/checkpoint.json`:

```json
{
  "version": 1,
  "hooks": {
    "sessionStart": [
      { "type": "command", "bash": "checkpoint brief --words 1200 2>/dev/null | node -p 'JSON.stringify({ additionalContext: require(\"fs\").readFileSync(0, \"utf8\") })'", "timeoutSec": 30 }
    ],
    "agentStop": [
      { "type": "command", "bash": "node \"$(git rev-parse --show-toplevel)/.checkpoint-hooks/ask-to-save.mjs\"", "timeoutSec": 10 }
    ]
  }
}
```

Written from its documentation on January 1, 2027, not tried.

- [Copilot takes only JSON from a start hook](https://docs.github.com/en/copilot/reference/hooks-reference), so the second half of the command wraps the brief.
- **Copilot also reads `.claude/settings.json`, but that file is not enough.** Its start hook prints text and no JSON, so Copilot gets no brief from it. Both hooks there need `CLAUDE_PROJECT_DIR`, which the documents of Copilot do not name. With both files you are still asked only once, because they go by the same clock.
- **Copilot's agent in the cloud runs this file too**, from the clone of your repository. There is no store there, so both hooks do nothing. Put `.checkpoint-hooks` into your git as well: without it the stop hook fails there.
- With its [sandbox](https://github.com/github/docs/blob/main/content/copilot/concepts/security-governance-and-network-settings/understanding-local-sandboxing.md) on and started below the root of a repository, it writes only in that folder and in `.git`, by its documents: then `save` does not reach a store above it.

## Gemini CLI

`.gemini/settings.json`:

```json
{
  "context": { "fileName": ["AGENTS.md", "GEMINI.md"] },
  "hooks": {
    "SessionStart": [
      { "hooks": [{ "type": "command", "command": "checkpoint brief --words 1200 2>/dev/null | node -p 'JSON.stringify({ hookSpecificOutput: { hookEventName: \"SessionStart\", additionalContext: require(\"fs\").readFileSync(0, \"utf8\") } })'", "timeout": 30000 }] }
    ],
    "AfterAgent": [
      { "hooks": [{ "type": "command", "command": "node \"${GEMINI_PROJECT_DIR:-$(git rev-parse --show-toplevel)}/.checkpoint-hooks/ask-to-save.mjs\"", "timeout": 10000 }] }
    ]
  }
}
```

Written from its documentation on January 1, 2027, not tried. Three things go wrong easily:

- **Is it Gemini CLI that you have?** Since June 18, 2026 the free plan and the Google AI plans are on [Antigravity CLI](https://github.com/google-gemini/gemini-cli#readme), which does not read this file: [its own sample](#antigravity-cli).
- **Its [times are milliseconds](https://github.com/google-gemini/gemini-cli/blob/main/docs/hooks/reference.md).** A `30` from another sample would end the hook after 0.03 seconds.
- **It reads `AGENTS.md` only when `context.fileName` names it.** Without that line it looks for `GEMINI.md` alone.

It names the folder of your project in `GEMINI_PROJECT_DIR`, so that need not be the root of a git repository. Keep the braces around the name: by its source Gemini CLI puts the path in place of a bare `$GEMINI_PROJECT_DIR` by itself, with quotes of its own when there is a space in it, and inside the quotes of the command that path is wrong.

When Gemini CLI shortens a long chat, [it does not run the start hook again](https://github.com/google-gemini/gemini-cli/blob/main/docs/hooks/reference.md#sessionstart), so the brief does not come back there. After `/clear` it does.

## Devin CLI

`.devin/hooks.v1.json`, with no `hooks` around it:

```json
{
  "SessionStart": [
    { "hooks": [{ "type": "command", "command": "cd \"$DEVIN_PROJECT_DIR\" && checkpoint brief --words 1200 2>/dev/null | node -p 'JSON.stringify({ hookSpecificOutput: { hookEventName: \"SessionStart\", additionalContext: require(\"fs\").readFileSync(0, \"utf8\") } })'", "timeout": 30 }] }
  ],
  "Stop": [
    { "hooks": [{ "type": "command", "command": "cd \"$DEVIN_PROJECT_DIR\" && node .checkpoint-hooks/ask-to-save.mjs", "timeout": 10 }] }
  ]
}
```

Written from its documentation on January 1, 2027, not tried. [Its documents](https://docs.devin.ai/cli/extensibility/hooks/overview.md) name no folder in what a hook gets, so each command goes to `DEVIN_PROJECT_DIR` first. They call that the root of the project, and do not say which folder it is when your project lies below the root of a git repository. If it is the root of the repository, the brief is empty and the stop hook fails: write the full path of your project in its place. Devin also runs the hooks of `.claude/settings.json`, unless you switch that off. With both files the brief may come twice.

## Antigravity CLI

`.agents/hooks.json`:

```json
{
  "checkpoint": {
    "SessionStart": [
      { "type": "command", "command": "checkpoint brief --words 1200 2>/dev/null | node -p 'const brief = require(\"fs\").readFileSync(0, \"utf8\"); JSON.stringify(brief ? { injectSteps: [{ systemMessage: { systemMessage: brief } }] } : {})'", "timeout": 30 }
    ],
    "Stop": [
      { "type": "command", "command": "node ../.checkpoint-hooks/ask-to-save.mjs", "timeout": 10 }
    ]
  }
}
```

Written from its documentation on January 1, 2027, not tried. `checkpoint` at the top is only a name for the two hooks. A path in a command [counts from the folder of this file](https://antigravity.google/docs/hooks.md), so `..` is your project. A hook that fails is logged, and the agent goes on without it.

## What we saw

Nine sessions of `claude -p` with the model Sonnet 5.6, in a made-up tea shop, in folders that nobody had accepted. We started them with `--setting-sources project` and without the own memory of Claude Code, so that nothing else could tell the agent what it should know.

**With the setup above, two sessions, one after the other, and a third one:**

- The first one did a small piece of work and saved by itself before it ended, in the right form at the first try: two decisions with the exact words and the reasons, and a task that waits.
- The second one was asked what had been decided and why. It answered right from the brief. Then it did the next piece of work and saved by itself again: the task that waited was closed, and a new decision was there.
- Both still deleted the draft with `rm`. A third session did the first piece of work again in a new folder with `--delete-draft`, and without a right to `rm`: it saved by itself at the first try, and the draft was gone.
- The stop hook did not ask in any of them, because 30 minutes were not over. So nothing but the lines made the agent save.
- So these three show that the lines and the brief worked with this model. They do not show the stop hook at work, and they do not show a handover to a different model.

**In the six sessions before, with the lines only in `AGENTS.md` or `CLAUDE.md`:**

- Claude Code never loaded the file, because nobody had accepted the folder. In an accepted one it knew the file at once. A whole piece of work there we have not tried.
- In three sessions the agent opened the file by itself while it looked around, and saved. In the two others that had work to save, nothing was saved until the stop hook asked.
- The stop hook has to name the form. When it only said "save", the agent guessed the fields one by one until its turns were used up. With the form in the question it saved, after one refused draft, but left a finished task open and a decision standing that no longer held. So we added to the question what a new item needs and how a task ends. Later somebody followed this page, and a decision of a person was saved as one that the agent had concluded, so the question now names `quote` and `sure` too. These sentences we did not try with a model. To see the hook at work we set its clock back by 31 minutes.

**The draft goes through a file,** because `claude -p` refused the JSON as a `<<'END'` in the command line: it could not check it.

**Not tried: the `allow` part above.** In a folder that nobody has accepted it is ignored, so we gave the same rules with `--allowedTools`, and let Claude Code edit files with `--permission-mode acceptEdits`.
