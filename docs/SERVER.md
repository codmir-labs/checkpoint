# The server

This page says how a store and a server talk to each other. It is enough to write a server, or another program that talks to one. What a checkpoint itself is made of stands in [`FORMAT.md`](FORMAT.md).

A server keeps the checkpoints of a person for one project, so that what an agent saved on one computer is there for the next one on another. `checkpoint push`, `fetch` and `pull` use three of its doors. The others are for a page that shows the checkpoints.

## The address and the key

A person gets two things from a server: the address of a project, and a key.

```
checkpoint remote add home https://checkpoints.example/api/v1/project/tea-shop/checkpoints --key-file ~/.keys/tea-shop
```

The address is the whole path of the project's checkpoints. A server chooses it freely, and all doors below begin with it. The first door is the address itself, with `?whose=…` directly behind it. The program cuts a `/` at the end of the address, so it never asks for one with a `/`, and a server can answer that with `404`.

- Each request has the key in its header: `Authorization: Bearer <key>`. A key is one line of 1 to 4096 visible ASCII letters.
- Only `https`. The program also takes `http` for `localhost`, `127.0.0.1` and `[::1]`.
- **No redirect.** The program follows none, so that the key never gets to another host. It takes each answer from 300 to 399 for a fault.
- Requests and answers are JSON in UTF-8, answers without compression. All times are UTC and end in `Z`.
- An id is the id of the commit: 40 digits out of `0-9 a-f`.

## Two places

A project has two places for each person, and each request says which one it means with `whose`:

| `whose` | Who can read it |
| --- | --- |
| `own` | Only the owner of the key. This is meant when `whose` is left out. |
| `shared` | Everybody in the project. |

The two know nothing of each other. Each has its own lines and its own checkpoints, and one that is in both is stored in both. A checkpoint gets into the shared place only by a push that says `shared`.

A place has **lines**. A line has a name and an end, which is the id of a checkpoint. It is what a branch is in a store, and its name keeps the same rules: at most 100 letters, in parts between `/`, each one a letter or digit and then letters, digits, `.`, `_` and `-`. It is not `HEAD`, has no `..`, no part that ends in `.` or `.lock`, and is not an id. All checkpoints that lead to the end of a line are in the place.

## What a server has to promise

1. **A push is stored whole or not at all.** After a refusal or a fault nothing of it is there, and the line stands where it stood.
2. **The same push twice is stored once.** The program sends a push again when it did not get the answer. The second one gets `"already": true`, whatever its `from` says, and not `line-moved`.
3. **A line only goes forward.** Its new end is built on the old one, directly or through others. No checkpoint is lost by a push.
4. **Two pushes to one line at the same moment** come one after the other: the second one is compared with what the first one left.
5. **The id is the hash of the text.** A server works it out anew for each checkpoint and refuses one that does not fit.
6. **What does not exist and what belongs to somebody else are one answer:** `404`. Nobody learns from an answer that something is there.
7. **The text of a refusal never quotes a checkpoint.**
8. **`own` stays `own`.** Nothing in an answer about the shared place speaks of somebody's own one.
9. **Only a checkpoint that keeps the form gets in.** An id says that a text is whole and not that it is right. The history cannot be changed, so a broken checkpoint on a shared line keeps that line, and all that is built on it, away from everybody else in the project for good. `checkpoint push` looks before it sends, but a member can write a request by hand.

## A push

`POST <address>`

```json
{
  "whose": "own",
  "line": "main",
  "from": "5643a9ac00d2f14b6a0f3f1c7c4f7e0a5b7c9d1e",
  "to": "e2195c3164b80c1d2f7a9e6b5d4c3b2a19080f7e",
  "checkpoints": [
    {
      "id": "e2195c3164b80c1d2f7a9e6b5d4c3b2a19080f7e",
      "commit": "tree 0f1e…\nparent 5643…\nauthor builder <agent@checkpoint.invalid> 1772450000 +0000\ncommitter …\n\nThe order mail comes into main\n\nFormat: checkpoint/0.1\n…",
      "files": { "checkpoint.json": "{\n  \"format\": …", "items.jsonl": "{\"id\":…", "state.md": "The basket works. …" }
    }
  ]
}
```

| Field | What it is |
| --- | --- |
| `whose` | `own` or `shared`. |
| `line` | The line that moves. When it is not there, this push makes it. |
| `from` | Where the sender saw the end of this line last, or `null` when it saw no such line. |
| `to` | The new end. It is one of the `checkpoints`, or it is in this place already. It leads back to all `checkpoints`. |
| `checkpoints` | What the server lacks, parents before their children. None to 50. |

`commit` is what `git cat-file commit <id>` prints, to the byte, and `files` holds the three files of its tree as text. With this a server can work out all ids by itself:

- The id of a file is the SHA-1 of `blob <length>\0` and its bytes. The length is in bytes.
- The id of the tree is the SHA-1 of `tree <length>\0` and, for the three files in the order above, `100644 <name>\0` and the 20 bytes of the file's id. It has to be the one behind `tree` in `commit`.
- The id of the checkpoint is the SHA-1 of `commit <length>\0` and the bytes of `commit`.

**The limits:** at most 50 checkpoints, and at most 4 MB (4,194,304 bytes) for the body of the request. What does not fit goes into the next one, on the same line. A single checkpoint that is larger can never go, and neither can what comes after it. The program sends everything before it and says so.

### In which order a server looks

1. The form and the limits: `bad-push`, `too-many`, `too-large`.
2. The ids: `not-whole`. The form of each checkpoint: `bad-push`, with its id in `ids`. See [below](#the-form-of-a-checkpoint). For the shared place also whether a text looks like a key: `secret`.
3. Was the text of one of the `checkpoints` taken out here? A server that does not take it again says `removed`.
4. Is `to` the end of the line, or does it lead to it, and are all `checkpoints` here? Then all of it was there before: answer with `"already": true` and the end as it is now.
5. Is `from` the end of the line as it is now, or `null` when there is no such line? Otherwise `line-moved`.
6. Is every parent of every checkpoint here, or before it in the list? Otherwise `parent-missing`.
7. Is `to` one of the `checkpoints`, or here? Otherwise `bad-push`. Is it built on `from`? Otherwise `not-after-end`. With `from` being `null` this always holds.
8. Does `to` lead back to each of the `checkpoints` that is new here? Otherwise `bad-push`: no line would lead to the others, and nobody would find them.
9. Is there room? Otherwise `place-full`.
10. Store everything and move the line, in one step.

Steps 3 to 10 belong together: nobody else may move the line in between.

A push without checkpoints is allowed. It makes or moves a line to something that is there already, for example for a branch on which nothing was saved yet.

### The form of a checkpoint

What a server looks at in each one, by the rules of [`FORMAT.md`](FORMAT.md):

- `files` has exactly the three files, and each one is written in the one form.
- The envelope and each item keep [the schema](../schema/checkpoint-0.1.schema.json), and the state its length. No text has control characters or characters that turn the direction.
- The parents in the envelope are those of the commit, in the same order.
- The message of the commit says the same as the tree.
- The first lines of the commit are as it is said at the end of this page, also the dates.
- No item that was open or held in the first parent is gone without having been closed. For this one the server needs the first parent, which is here or in the same push.

`checkpoint verify` does all of it for a store, except for the first lines of the commit. What a member's own rules find cannot be looked at by a server, because the rules never leave a computer.

### The answer

`200`:

```json
{ "stored": true, "already": false, "end": "e2195c3164b80c1d2f7a9e6b5d4c3b2a19080f7e", "noText": [] }
```

| Field | What it is |
| --- | --- |
| `already` | All of it was here before this call. |
| `end` | Where the line ends now. After an `already` that can be further than `to`. |
| `noText` | Ids out of the push whose text the server does not keep any more, because somebody took it out there. |
| `message` | Only with a `noText` that is not empty, and it can be left out: the same in a sentence for a person. It never quotes a checkpoint, and `checkpoint` does not print it. |

### How a merge travels

A line that has merges is not one chain, and in each request the new end has to be built on the old one. This is how `checkpoint push` cuts it. Another program can do it in another way, as long as the rules above hold.

- The line goes from end to end along **one chain**, each checkpoint built on the one before.
- What a merge brought in from the side goes **in the same request as the merge**, before it. The new end is the merge, and that is built on both sides.
- When the side does not fit into that request, it goes first, on **a line of its own** with the name `<line>.side-<the first ten digits of its last checkpoint>`. On that line the rule holds as well, in as many requests as it needs. Then the merge follows on the real line, and its parents are there.

An example, with room for three checkpoints in a request. The server has `a`, and `main` ends there:

```
a ── b ── c ───────── m        main
 \                   /
  s1 ── s2 ── s3 ── s4         made on another computer, or on a branch
```

| | Line | `from` | `to` | `checkpoints` |
| --- | --- | --- | --- | --- |
| 1 | `main` | `a` | `c` | `b`, `c` |
| 2 | `main.side-s4` | `null` | `s3` | `s1`, `s2`, `s3` |
| 3 | `main.side-s4` | `s3` | `s4` | `s4` |
| 4 | `main` | `c` | `m` | `m` |

With 50 checkpoints and 4 MB for each request most merges need no such line.

## The list

`GET <address>?whose=<own or shared>&older=<cursor>`

The lines with their ends, and up to 200 checkpoints, the newest first. Without `older` it begins with the newest one.

```json
{
  "whose": "own",
  "total": 12,
  "lines": [{ "name": "main", "end": "e33c…", "moved": "2026-03-02T16:12:00Z" }],
  "rows": [
    {
      "id": "e33c…",
      "parents": ["68d0…"],
      "line": "main",
      "happened": { "from": "2026-03-02T15:10:00Z", "to": "2026-03-02T16:10:00Z" },
      "recorded": "2026-03-02T16:11:00Z",
      "stored": "2026-03-02T16:12:00Z",
      "about": {
        "title": "Ready for the test order, no phone number is asked",
        "lines": ["Everything is ready for the test order."],
        "agent": { "name": "builder", "model": "model-a" },
        "counts": { "new": 2, "changed": 0, "closed": 1, "taken_back": 0 }
      },
      "removed": null
    }
  ],
  "older": null,
  "gaps": false
}
```

| Field | What it is |
| --- | --- |
| `total` | How many checkpoints this place holds, also those that are not in this answer. |
| `lines` | All lines, in each answer. `moved` is when the line moved last. |
| `rows` | **A parent always stands below its children**, over all answers of one list. |
| `rows[].line` | The branch that the checkpoint itself names. |
| `rows[].stored` | When the server stored it. |
| `rows[].about` | `null` when its text was taken out or cannot be read at the moment. |
| `rows[].removed` | When its text was taken out, or `null`. Its id, its parents and its place in the list stay. |
| `older` | Send it back as `older` to get the rows below these. `null` at the end. It is any text of at most 1000 letters. |
| `gaps` | Something in this place cannot be read, so rows may be missing. |

A new checkpoint can come in while somebody goes through the list. The rows below a cursor stay the same then, and what was stored after the first answer is not in the ones that follow it.

The program goes through the list only as far as it needs to. When the end of a line is not built on the one that it remembers, it asks once more. A server that gives the older end again has moved the line back, for example because it came out of a backup, and is believed. Otherwise the first answer was only late.

## The files of one checkpoint

`GET <address>/<id>/files?whose=<own or shared>`

One checkpoint as its writer sent it, in the form of an entry of `checkpoints` in a push:

```json
{ "id": "e33c…", "commit": "tree …", "files": { "checkpoint.json": "…", "items.jsonl": "…", "state.md": "…" } }
```

`404` when it is not in this place, and `422` with `removed` when its text was taken out. The program takes a `404` there for the same. `checkpoint fetch` asks for up to six at the same time.

**A line on which a text was taken out cannot be brought to a new computer:** the id of each later checkpoint covers it, so nothing can stand in for it. `checkpoint fetch` says so and brings the other lines.

## For a page

`checkpoint` itself does not use these doors.

| Door | What it gives |
| --- | --- |
| `GET <address>/<id>?whose=` | One checkpoint, opened: `{"row": …, "envelope": …, "items": […], "state": "…"}`. `row` is as in the list, the rest as in [`FORMAT.md`](FORMAT.md#the-tree-of-a-checkpoint). |
| `GET <address>/<id>/against/<other>?whose=` | What happened from `other` to `id`: `{"before": row, "after": row, "new": [item], "changed": [{"id", "fields", "old", "now"}], "closed": [item], "taken_back": [item], "gone": [item], "state": {"old", "now"} or null}`. Each item stands in exactly one of the five lists, by the rules of [`FORMAT.md`](FORMAT.md#what-happened-to-an-item). `state` is `null` when the two pictures are the same. |
| `GET <address>/brief?whose=&line=` | The text with which another model goes on, for the end of a line: `{"id", "line", "recorded", "words", "text"}`. |

## Refusals

A refusal has a status and this body:

```json
{ "code": "line-moved", "message": "This line has something newer.", "end": "68d0…" }
```

`message` is a sentence for a person. `checkpoint` does not print it, it has its own sentence for each code. With `line-moved` and `not-after-end`, `end` is where the line ends now, or `null` when there is no such line. `ids` names the checkpoints that it is about, where that helps. `most` is the limit of this server.

| Status | `code` | When | What `checkpoint` does |
| --- | --- | --- | --- |
| 409 | `line-moved` | `from` is not where the line ends now. | It looks at the list again. When it knows the new end and its own is built on that, it goes on. Otherwise it says that `checkpoint pull` comes first. |
| 409 | `not-after-end` | `to` is not built on the end of the line. | The same. |
| 413 | `too-large` | The body is larger than `most` bytes. | It makes smaller requests when `most` is given. |
| 413 | `too-many` | More than `most` checkpoints. | The same. |
| 413 | `place-full` | There is no room left in this place. | It stops and says so. |
| 422 | `parent-missing` | A parent is neither here nor before its child in the list. | It stops. |
| 422 | `removed` | The text of one of these was taken out here, and the server does not take it again. | It stops. |
| 422 | `bad-push` | The request or a checkpoint in it does not keep the form, or `to` does not lead back to all of it. | It stops. |
| 422 | `not-whole` | A text and its id do not belong together. | It stops. |
| 422 | `secret` | A text looks like a key. Only in the shared place. | It stops. |
| 403 | `shut` | Somebody other than the owner changed how the owner signs in, so the place stays shut until the owner was there. A server may end the owner's other keys then. | It stops, and says that a key can have ended. |
| 403 | none | The key belongs to another project. | It stops, as with `404`. |
| 403 | none | On a push: the key may read this place and not write there. | It stops and says that. It knows it from the list, which the same key got just before, so a `401` or `404` on the first push means the same to it. |
| 429 | none | This key asked too often in this minute. | It waits as long as `Retry-After` says and goes on with the same request. |
| 503 | `away` | The server cannot store or read at the moment. | It waits and tries once more. |
| 503 | `busy` | Too much at once. | The same. |
| 503 | `not-known` | The server does not know whether it stored this. | The same. By promise 2 nothing is stored twice. |
| 503 | `unreadable` | What the server holds cannot be read at the moment. | The same. When it is still so for the files of one checkpoint, that one keeps its own line away and no other. |
| 404 | none | No such project, checkpoint or line, not yours, or switched off. A key that is not valid gets this too, or `401`. | It stops. |

`Retry-After` is a number of seconds or a date. The date counts by the clock of the server, when the answer has a `Date`. Beside a `503` it is kept up to 15 seconds, and without it the pause is two seconds.

**How often a key may ask** is the server's own choice, and `429` says that it was too often. A memory of 1,100 checkpoints needs about 1,110 requests to come to a new computer, because each one is asked for alone, and some dozens to leave the old one. With 120 reads a minute that takes ten minutes, so a server that allows more is kinder. The program waits as `Retry-After` says, or a minute without it, and at least two seconds. All its requests wait together. When the server asks for more than three minutes, it says how many and ends without waiting. It gives up when it has waited three times and nothing at all got through. Whatever came until then is kept, from the first checkpoint on. So with a server that allows 40 reads an hour and no more, 120 checkpoints come in four calls.

## What the program does about a server that is wrong

It does not trust one, so a server that keeps this page has nothing to fear from it:

- A request may take 60 seconds, a push 120, both with the whole answer. An answer may have 5 MB. The program closes the line at the first byte that is too much. When that was the answer with a checkpoint, it counts like one that does not pass the look below. Letters written as `\uXXXX` take up to three times the room, so a server that writes them as they are keeps under it.
- An answer that does not keep the form is not used at all.
- Each checkpoint goes through the same look as with `checkpoint verify` before it is stored: the ids, the form, the parents, the counts, and the filter with the rules of this computer. One that does not pass stops its line, and the lines that are built on it. The others come, `fetch` ends with 1 and names it, and each later `fetch` asks for it again. Unknown fields in an answer are passed over, except inside a checkpoint.
- One `fetch` goes through at most 10,000 lines, 200,000 rows with a million parents in at most 5,000 answers, and 2 GB of checkpoints. A cursor has at most 1000 letters.
- The author line of a `commit` is `author <name> <agent@checkpoint.invalid> <seconds> <offset>` and the next one `committer checkpoint <checkpoint@checkpoint.invalid> <seconds> <offset>`. The name is one line without control characters. The seconds have at most 11 digits and no `0` in front. Everything else is refused.
- After a broken line and after a `503` a request is sent once more, to the byte the same, and after a `429` when the wait is over. After any other answer it is not.
