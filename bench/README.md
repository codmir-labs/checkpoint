# Does your checkpoint let another model go on?

A checkpoint can look good and still leave out what the next one needs. This small program finds out. It gives a text to a model that has seen nothing else, asks it questions, lets a second call grade the answers, and prints how many were right.

## Run it

You need the text, a file of questions, and a program that asks a model: it gets the prompt on stdin and writes the answer to stdout. Which model that is, and whose, is up to you.

```
checkpoint brief > brief.txt
node bench/handover.mjs brief.txt questions.json -- my-model --some-option
```

`my-model` is started twice for each question and each side, so 12 questions are 48 calls, four at a time.

It prints only counts, never a question or an answer:

```
With the text
  decided         right 2, does not know 0, wrong 0
  why             right 2, does not know 1, wrong 0
  all             right 4, does not know 1, wrong 0

No text at all
  decided         right 0, does not know 2, wrong 0
  why             right 1, does not know 2, wrong 0
  all             right 1, does not know 4, wrong 0
```

(These numbers are made up, to show the form.)

## Read it

- **No text at all** is the control and always runs. A question that is right there can be guessed. It measures nothing: take it out or ask it in another way.
- **Wrong** is worse than **does not know**. Somebody who knows that they do not know can ask.
- Look at the kinds. When `why` is weak and `decided` is not, the items have no reasons.
- One run is one throw of the dice. Before you believe a difference of one or two questions, run both texts several times.
- Compare texts with the same questions, the same model and the same grader. The grader is not told where an answer came from.

## Good questions

The questions decide what the number is worth.

1. **Somebody writes them who saw the record and never the checkpoint.** Who knows the checkpoint asks what stands in it.
2. **They are frozen before the first run.** Changing a question after an answer was seen turns the measurement into a wish.
3. They ask what somebody needs who goes on: what was decided, by whom and why, what is finished, what is open and for whom it waits, what is different from before, what was learned.
4. Each has one right answer that stands in the record, short, with its number or name.
5. They cover the whole stretch, also its beginning and what was only said in passing.
6. Nobody can answer them by common sense.

The file is a list, and `kind` is any word that you want counted by itself:

```json
[{ "kind": "decided", "question": "What does shipping cost?", "answer": "3.90" }]
```

## The questions here

[`questions.json`](questions.json) has twelve about the made-up day in [`../examples/`](../examples), so that you can try the program:

```
node examples/load.mjs /tmp/day
node dist/cli.js brief --store /tmp/day > brief.txt
node bench/handover.mjs brief.txt bench/questions.json -- my-model
```

They break the first rule: the day, its checkpoints and the questions come from the same hand. So a good result here says that the program runs, and nothing about how good Checkpoint is.
