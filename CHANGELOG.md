# Changelog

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
