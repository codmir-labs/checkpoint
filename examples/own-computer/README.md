# A model on your own computer writes the checkpoint

Checkpoint calls no model. This small program shows how one on your own computer can do it: it reads the record of a day in pieces, lets the model take notes, lets it write the checkpoint from them, checks what comes back, and saves it with the record beside it.

## What it is good for, and what not

It costs nothing, and nothing leaves your computer.

A small model forgets more than a large one, and it mixes things up more often: who said something, which of two numbers was the last one, whether a thing is finished or only planned. The checks find a wrong quote or a number out of nowhere. They do not find a sentence that is wrong and sounds right. So measure it on your own work with [`bench/`](../../bench/README.md) before you rely on it.

What it forgets is not lost: the record stays beside the checkpoint, and `checkpoint find` finds it either way.

## Run it

Start a server that speaks `/v1/chat/completions` and can hold an answer to a JSON schema. llama.cpp, Ollama, LM Studio and vLLM do. Then, in a copy of this repository:

```
npm run build
node dist/cli.js init my-store
node examples/own-computer/write.mjs examples/own-computer/record.jsonl --store my-store --model my-model
node dist/cli.js find "Why is shipping free from 40 on?" --store my-store
```

| | |
| --- | --- |
| `--address` | Where the model answers. Default: `http://127.0.0.1:11434`. |
| `--model` | Its name. Not needed when the server has only one. |
| `--words` | How long a piece is. Default: 3000. The made-up day is one piece; `--words 600` shows how a longer record is cut. |

Give the model room to read and write at least 32,000 tokens together, more for a long day, and switch off its thinking aloud if it has that. Some servers cut a prompt that is too long and say nothing. The program notices when the server counts fewer tokens than the prompt has words, and stops.

## What it does

1. It cuts the record into pieces. The last six rows of a piece stand at the head of the next one, because a matter does not end where a piece ends. Rows of the kind `thought` are kept in the record and not given to the model.
2. It asks for notes on each piece. Every list and every text in the answer has a limit, because a small model without one can go in circles.
3. It asks for the checkpoint, with the prompt of [`docs/WRITING.md`](../../docs/WRITING.md), the memory so far, the notes, and all words of people as they stand.
4. It does the checks of that page and sends the faults back once. An item that fails again is left out, and you are told which.

## What it refuses

- **An address that is not this computer.** The whole record would go there. It follows no redirect and uses no proxy, for the same reason.
- **A checkpoint with a hole.** When a piece gives no notes after a second try, or the model is stopped because of its length, nothing is saved, and it says which piece it was. A checkpoint with a hole looks like a whole one.

The model gets the record as it is. The filter for keys and for your own rules stands behind it, in `save`.

[`record.jsonl`](record.jsonl) is made up, like the day in [`working-day.json`](../working-day.json): both tell the same story. [`docs/FORMAT.md`](../../docs/FORMAT.md#the-record) says what a record looks like.
