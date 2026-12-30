# An agent writes faster than you read

This page says what to do about that: how to look inside the work of an agent, how to set how far it may be ahead of you, and how to build on both.

## The gap

An adult reads about 238 words of English non-fiction a minute ([Brysbaert 2019](https://doi.org/10.1016/j.jml.2019.104047)). In whatever people do, they take in and decide about 10 bits a second by one estimate, while their senses deliver about a billion ([Zheng and Meister 2025](https://arxiv.org/abs/2408.10234)).

Now an example, not a measurement: say a model writes 60 tokens a second, about 45 words. One minute of it is eleven minutes of reading. Often several agents run at once.

So nobody can follow by reading along. A slower agent would not solve it: this one would have to be eleven times slower, and you would do nothing but read. What helps is to read less without losing the way to the rest.

## What bitrate means here

In music, a lower bitrate leaves something out, and you choose how much. The same work can be read at several rates. This is the made-up day of [`examples/`](../examples), three agents that build a web shop. In a copy of this repository, `node examples/load.mjs <your folder>/.checkpoint` puts it where you can try every command of this page:

| Rate | Words | Minutes | Which command | What it leaves out |
| --- | --- | --- | --- | --- |
| The full record | 2,020 | 9 | `bitrate`, second line | What commands printed, and what the model did not give out. |
| What is unread | 1,241 | 6 | `unread`, counted by `bitrate` | The steps, and the older pictures. |
| The titles and lines | 419 | 2 | `events`: `title` and `lines` | Each item with its reason and its quote. |
| The brief for the next model | 744 | 4 | `brief` | The way there: it says how things stand, not what happened. |

![Three bars, as wide as their words: the full record with 2,020 words and 9 minutes to read, what is unread with 1,241 words and 6 minutes, the titles and lines with 419 words and 2 minutes.](bitrate.svg)

The day is short because it is made up, and the record of a real one is longer.

Each rate leads down to the one below it:

- A line in a chat comes with the id of its checkpoint. `checkpoint show <id>` opens it.
- `unread` and `brief` name each item by its id. `checkpoint blame <item>` says who brought it and who changed it.
- The `source` of an item names the turn that it came from. `checkpoint find` shows the rows around it.
- What the filter took out is counted, so you know that something is missing: `unread` says how many pieces.

## Looking inside goes before speed

Where the two are against each other, Checkpoint takes the slower way:

- **Nothing is rewritten.** What was wrong is taken back and stays in the history. The store only grows.
- **A contradiction about the same item stops a merge.** The work stands still until somebody settles it, and the checkpoint of the merge says which side was taken.
- **Words that somebody else changed are marked.** This makes the text longer.
- **A save is refused rather than guessed.** The agent has to write its draft again.

## The dial

`unread` shows what you have not read, `seen` says that you have, and `bitrate` says where it stands. If something is waiting for you already, read it before you set the first limit: that one counts everything there as read, because an old store would otherwise stop the agent at once.

```console
$ checkpoint bitrate --ahead 5
The limit counts from now on. 12 checkpoints that you had not read count as read.
main: nothing is unread.
The agent may be 5 minutes ahead of you. It can go on.
$ checkpoint seen e2195c3164 --back
You have read main up to e2195c3164. 6 checkpoints are still unread.
$ checkpoint bitrate
main: 6 checkpoints are unread, 644 words, 3 minutes to read.
The record behind them has 57 rows and 785 words, 4 minutes to read.
The agent may be 5 minutes ahead of you. It can go on.
$ checkpoint bitrate --ahead 2
main: 6 checkpoints are unread, 644 words, 3 minutes to read.
The record behind them has 57 rows and 785 words, 4 minutes to read.
The agent has to wait: 3 minutes are unread, and 2 are allowed. `checkpoint unread` shows them, `checkpoint seen` says that you have read them.
```

The last one ends with the code 3, which no fault has. Above its last part, how things stand, `unread` names the newest checkpoint. Give that id to `seen`, because another one may have come while you read.

`seen <id> --back` makes what comes after that id unread again, on one branch. And only the first limit counts what is there as read: after `none`, a new number also counts what came in between.

**Which number?** A small one where a step cannot be taken back. A large one for a night of work that can. `none` for a trial. `--speed` sets your own words a minute.

**What does the agent do when it has to wait?** It finishes what it began, does nothing that cannot be undone, and says that it waits. So ask before a step begins, not in the middle.

**What the dial does not see:** work without a checkpoint. An agent that never saves is never too far ahead. Each branch is asked for by itself, with `--branch`.

**It stops nobody.** It answers, and the program that runs the agent asks. An agent could call `seen` itself. Keep that command for the person: [`SECURITY.md`](../SECURITY.md#an-agent-that-says-it-was-read) says how.

There are two other dials. How much work goes into one checkpoint: [`WRITING.md`](WRITING.md) says every four to six hours. And `brief --words`, how much the next model reads.

## Watching an agent

| Command | The question it answers | One line of it |
| --- | --- | --- |
| `events --follow` | What happens right now? | `"branch":"main","title":"The basket works, shipping has a price"` |
| `log --graph` | Who works on what, and where did it come together? | `* e33c00e5a2  2026-03-02 16:10 UTC  main  Ready for the test order, no phone number is asked  (2 new, 1 closed)` |
| `unread` | What do I not know yet? | `  done  task:basket  Build the basket.` |
| `show 5643a9ac00` | How did everything stand then? | `record     24 rows, only on this computer` |
| `blame decision:no-account` | Who said this, and who changed it? | `29de88f4d7  2026-03-02 13:11 UTC  payment  changed by payer  (Card payment goes through a provider)` |
| `find "card numbers"` | What was said about it? | `2026-03-02 11:58 UTC  asked  29de88f4d7  95  Ingrid: I do not want to see card numbers. Not in the shop, not in a mail, nowhere.` |

`find` goes down to the record, which has five kinds of rows: `asked`, `said`, `did`, `told` and `thought`. The last is what the model gave out of its own thinking. Many models give out none, or only a summary, and nobody can write down what a model does not give out. The record stays on your computer.

## Building on top

**A loop that waits for its reader.** It asks before each step. The folder needs the package for this: after the `npm link` of the [README](../README.md#begin), `npm link @codmir/checkpoint` puts it there.

```js
// work.mjs
import { setTimeout as pause } from 'node:timers/promises';
import { bitrate, openStore, save } from '@codmir/checkpoint';

const store = openStore('.checkpoint');

/** Comes back when the reader is near enough. A reader.json that cannot be read throws, and the work stops. */
async function reader() {
  for (let said = false; ; said = true) {
    const { wait, minutes, ahead } = await bitrate(store);
    if (!wait) return;
    if (!said) console.log(`I wait. Unread: ${minutes} min, allowed: ${ahead} min.`);
    await pause(2000);
  }
}

for (const name of ['basket', 'payment', 'mail']) {
  await reader();
  // Here your agent works. What it did goes into a checkpoint.
  const draft = {
    envelope: { title: `The ${name} is planned`, agent: { name: 'builder' } },
    state: `The ${name} is planned.`,
    items: [{ id: `task:${name}`, text: `Build the ${name}.`, who: 'Ingrid' }],
  };
  await save(store, draft, { changes: true });
  console.log(`Saved: ${name}`);
}
```

**A loop that keeps its goal.** At the speed above, a loop writes more in an hour than you read in a day. So what it needs from you stands in the memory, and each round reads it anew:

| What a loop needs | Where it stands |
| --- | --- |
| Why it runs | A `goal`, in the words of the person who set it. The last round reads the same one as the first. |
| When it is done | The goal says what is measured. Each round measures before and after. |
| When it ends without the goal | When no idea is left, or after a number of rounds. It says so, and ends with another code. |
| What was tried | A `lesson` for each idea, also for one that failed or made it worse and was undone. |
| What you think | A `question`, asked early. The loop goes on with what does not need the answer. Your answer is a `decision` in your own words, also when it is a no. |
| How far it may go alone | The dial above. |
| How it goes on after a stop | It reads the memory, and first brings the work back to the last checkpoint. Otherwise it measures a step that is half done. |
| What it sets off | Each round is an event. Another program can follow `events` and begin its own work from it. |

[`examples/loop.mjs`](../examples/loop.mjs) is such a loop, for a made-up shop whose start page is too heavy:

```console
$ node examples/loop.mjs
Ingrid: "On the train the shop takes forever." The start page weighs at most 500 KB. Now it weighs 1030.
I ask, and go on with what does not need the answer: Smaller pictures are a little less sharp. Is that all right?
Load the map only when somebody scrolls to it: 1030 KB became 810.
Put the three fonts into one file: 810 KB became 840, so it was undone.
Take the fonts from another server: it failed, so it was undone.
I wait. Nothing is left that does not need an answer.
   Ingrid reads 4 checkpoints.
   Ingrid: "Yes. On a phone nobody sees that."
Send smaller pictures: 810 KB became 460.
The goal is reached: 460 KB.
```

In a new folder, `node examples/loop.mjs <folder> --rounds 3` stops in the middle, and the same call without `--rounds` goes on from there. With `--says no` in another new folder, the pictures stay as they are.

Its ideas are a list, and Ingrid is a function. In a loop of your own the ideas come from a model, and the answers from a person, so the loop has to wait until that person has said yes or no. What must not come from the model is the measurement: a loop that judges itself by its own words finds that everything works. Let only one loop work on one store, because two would try each idea twice.

**A hook for Claude Code.** A `PreToolUse` hook runs before each tool. When it ends with the code 2, the tool is refused, and Claude reads what the hook wrote to stderr ([documentation](https://code.claude.com/docs/en/hooks)). Other codes would let the tool run, so the script turns every code but 0 into 2:

```sh
#!/bin/sh
# .claude/hooks/reader.sh
cd "$CLAUDE_PROJECT_DIR" || exit 2
said=$(checkpoint bitrate 2>&1) && exit 0
echo "$said" >&2
echo "Say that you wait for your reader, and stop. Only the reader calls checkpoint seen." >&2
exit 2
```

A hook asks before every tool, so it can stop an agent in the middle of a step. A loop of your own can ask at a better moment. And this script asks only for `main`: for an agent on another branch, add `--branch` and its name.

Make it executable, and name it in `.claude/settings.json`. `onFailure` also refuses the tool when the script is missing or takes too long; it needs version 2.1.295. A `matcher` like `"Bash|Edit|Write"` beside `hooks` would leave reading allowed.

```json
{
  "permissions": { "deny": ["Bash(checkpoint seen)", "Bash(checkpoint seen *)", "Bash(checkpoint bitrate *)"] },
  "hooks": {
    "PreToolUse": [
      { "hooks": [{ "type": "command", "command": "\"$CLAUDE_PROJECT_DIR\"/.claude/hooks/reader.sh", "onFailure": "block" }] }
    ]
  }
}
```

**The lines in a chat.** Checkpoint writes to no chat itself. This sends the lines of each new checkpoint to an address, and they leave your computer with it:

```js
// chat.mjs
import { createInterface } from 'node:readline';

for await (const line of createInterface({ input: process.stdin })) {
  const { type, data } = JSON.parse(line);
  if (type !== 'checkpoint.saved' && type !== 'checkpoint.merged') continue;
  const text = [`${data.title} (${data.checkpoint.slice(0, 10)})`, ...data.lines].join('\n');
  // Write the body as your chat wants it.
  const answer = await fetch(process.env.CHAT_ADDRESS, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text }) });
  if (!answer.ok) throw new Error(`The chat answered ${answer.status}.`);
}
```

Run it with `checkpoint events --follow | node chat.mjs`. It begins with the oldest event; `--since <id>` begins behind one that you know.

**A page that draws the graph:**

```js
// draw.mjs
import { readFileSync } from 'node:fs';

const all = JSON.parse(readFileSync(0, 'utf8'));
const branches = [...new Set(all.map(({ branch }) => branch))];
const at = new Map(all.map(({ id, branch }, row) => [id, { x: 20 + 24 * branches.indexOf(branch), y: 20 + 28 * row }]));
const safe = (text) => text.replace(/[&<>"]/g, (letter) => `&#${letter.charCodeAt(0)};`);
const lines = all.flatMap(({ id, parents }) => parents.filter((parent) => at.has(parent)).map((parent) => {
  const [a, b] = [at.get(id), at.get(parent)];
  return `<path d="M${a.x} ${a.y}L${b.x} ${b.y}" stroke="gray"/>`;
}));
const dots = all.map(({ id, title, branch }) => {
  const { x, y } = at.get(id);
  return `<circle cx="${x}" cy="${y}" r="5"/><text x="${40 + 24 * branches.length}" y="${y + 5}">${safe(`${branch}: ${title}`)}</text>`;
});
console.log(`<!doctype html><meta charset="utf-8"><title>Checkpoints</title><svg width="900" height="${40 + 28 * all.length}">${lines.join('')}${dots.join('')}</svg>`);
```

Run it with `checkpoint graph | node draw.mjs > graph.html`.

**A writer of your own** makes the checkpoints from the record: [`WRITING.md`](WRITING.md) has the prompt and the checks, and [`examples/own-computer/`](../examples/own-computer/README.md) is a whole program.

## What is not there yet

A thought is a row of the record, and no event of its own. So nothing can react to one. It could be useful: a pattern brings back an old lesson when a thought names the same matter, or asks the person when a thought says "I am not sure".

Before that, three things have to be decided: who may set off what, how it is made sure that a pattern can never set off itself again, and that everything a pattern does stands in the events. There is also a rule that it would touch: no row of a record leaves the computer, and events are made to be passed on.
