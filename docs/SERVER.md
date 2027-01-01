# The server

This page says how a store and a server talk to each other. It is enough to write a server, or another program that talks to one. What a checkpoint itself is made of stands in [`FORMAT.md`](FORMAT.md). A small server that does all of it is in [`examples/server/`](../examples/server/README.md).

[`examples/cases/`](../examples/cases/README.md) has more than a hundred made-up pushes, right and wrong, each with the answer that this page wants. `node examples/try-server.mjs <address> --key-file <file>` sends them to a server, unless your key sees other lines in the project, and names each one where the answer is another, or where the server lets in what `checkpoint fetch` then refuses.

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
- An answer that is no refusal has the status `200`. After a push `201` is taken as well.
- Requests and answers are JSON in UTF-8, answers without compression. All times are UTC and end in `Z`.
- An id is the id of the commit: 40 digits out of `0-9 a-f`.

## Two places

A project has two places for each person, and each request says which one it means with `whose`:

| `whose` | Who can read it |
| --- | --- |
| `own` | Only the owner of the key. This is meant when `whose` is left out. |
| `shared` | Everybody in the project. |

Any other word is a `bad-push` in a push, and a `404` everywhere else.

The two know nothing of each other. Each has its own lines and its own checkpoints, and one that is in both is stored in both. A checkpoint gets into the shared place only by a push that says `shared`.

A place has **lines**. A line has a name and an end, which is the id of a checkpoint. It is what a branch is in a store. All checkpoints that lead to the end of a line are in the place. Its name keeps the rules of a branch:

- It has 1 to 100 letters, in parts between `/`. Each part is a letter or digit out of `A-Z a-z 0-9` and then any of these, `.`, `_` and `-`.
- It is not `HEAD`. It has no `..`, and no part ends in `.` or `.lock`.
- It is not 40 to 64 digits out of `0-9 a-f` and nothing else, because that reads like an id.

The name of a line need not be the `branch` that its checkpoints name.

## What a server has to promise

1. **A push is stored whole or not at all.** After a refusal or a fault nothing of it is there, and the line stands where it stood.
2. **The same push twice is stored once.** The program sends a push again when it did not get the answer. The second one gets `"already": true`, whatever its `from` says, and not `line-moved`.
3. **A line only goes forward.** Its new end is built on the old one, directly or through others. No checkpoint is lost by a push.
4. **Two pushes to one line at the same moment** come one after the other: the second one is compared with what the first one left.
5. **The id is the hash of the text.** A server works it out anew for each checkpoint and refuses one that does not fit.
6. **What does not exist and what belongs to somebody else are one answer:** `404`, also for a whole project. Nobody learns from an answer that something is there. `403` is only for a project of which the owner of the key knows already.
7. **The text of a refusal never quotes a checkpoint.**
8. **`own` stays `own`.** Nothing in an answer about the shared place speaks of somebody's own one.
9. **Only a checkpoint that keeps the form gets in.** An id says that a text is whole and not that it is right. The history cannot be changed, so a broken checkpoint on a shared line keeps that line, and all that is built on it, away from everybody else in the project for good. `checkpoint push` looks before it sends, but a member can write a request by hand.
10. **A place stays small enough to be read.** The program goes through at most 10,000 lines, 200,000 checkpoints and a million parents of one place, and no answer may have more than 5 MB. These numbers themselves are allowed. Behind them a place comes to nobody, so a server says `place-full` before one member gets it there. The texts have no such limit: `fetch` ends after 2 GB, keeps what came, and the next call goes on behind it.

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
| `whose` | `own` or `shared`. Left out it means `own`, and `null` is a `bad-push`. |
| `line` | The line that moves. When it is not there, this push makes it. |
| `from` | Where the sender saw the end of this line last, or `null` when it saw no such line. It is never left out. |
| `to` | The new end. It is one of the `checkpoints`, or it is in this place already. It leads back to all `checkpoints`. |
| `checkpoints` | What the server lacks, parents before their children, each id once. None to 50. The program knows only the ends of the lines, so some of these can be here already. They are no fault, and are not stored again. |

A field that is not in this table is a `bad-push`, and so is one in an entry of `checkpoints` beside `id`, `commit` and `files`.

`commit` is what `git cat-file commit <id>` prints, to the byte, and `files` holds the three files of its tree as text. With this a server can work out all ids by itself:

- The id of a file is the SHA-1 of `blob <length>\0` and its bytes. The length is in bytes.
- The id of the tree is the SHA-1 of `tree <length>\0` and, for the three files in the order above, `100644 <name>\0` and the 20 bytes of the file's id. It has to be the one behind `tree` in `commit`.
- The id of the checkpoint is the SHA-1 of `commit <length>\0` and the bytes of `commit`.

Half of a surrogate pair, like `\ud800` alone in the JSON, has no bytes in UTF-8. A text with one is refused, as `not-whole` or as `bad-push`.

**The limits:** at most 50 checkpoints, and at most 4 MB (4,194,304 bytes) for the body of the request. What does not fit goes into the next one, on the same line. A single checkpoint that is larger can never go, and neither can what comes after it. The program sends everything before it and says so. It names the length of each body in `Content-Length`. A server can count while it reads, or refuse a push without this header with `411`.

### In which order a server looks

**First at the key, before it reads the body:** `404` or `401` for one that is not valid, `403` for one that may not write. Otherwise anybody could fill its memory.

1. The form and the limits: `bad-push`, `too-many`, `too-large`. A body that is no JSON or no object, like `null`, is a `bad-push` too. So are `files` that are not exactly the three.
2. The ids: `not-whole`. The form of each checkpoint: `bad-push`, with its id in `ids`. See [below](#the-form-of-a-checkpoint). For the shared place also whether a text [looks like a key](#what-looks-like-a-key): `secret`. When there are several faults in this step, the answer names any one of them: a server can go through all ids first, or through one checkpoint after the other.
3. Was the text of one of the `checkpoints` taken out here? A server that wants no such push says `removed`. Another one goes on without that text and names its id in `noText`. Either is right.
4. Is `to` the end of the line, or is the end built on it, and are all `checkpoints` here? Then all of it was there before: answer with `"already": true` and the end as it is now.
5. Is `from` the end of the line as it is now, or `null` when there is no such line? Otherwise `line-moved`.
6. Is every parent of every checkpoint here, or before it in the list? Otherwise `parent-missing`, and `ids` names the child.
7. Is `to` one of the `checkpoints`, or here? Otherwise `bad-push`. Is it built on `from`? Otherwise `not-after-end`. With `from` being `null` this always holds, and an end counts as built on itself.
8. Does `to` lead back to each of the `checkpoints` that is new here? Otherwise `bad-push`: no line would lead to the others, and nobody would find them.
9. Is there room? Otherwise `place-full`.
10. Store everything and move the line, in one step.

Steps 3 to 10 belong together: nobody else may move the line in between.

A push without checkpoints is allowed. It makes or moves a line to something that is there already, for example for a branch on which nothing was saved yet.

### The form of a checkpoint

What a server looks at in each one, by the rules of [`FORMAT.md`](FORMAT.md):

**The files**

- `files` has exactly the three files, and each one is written [in the one form](FORMAT.md#the-one-form), to the byte.
- The envelope and each item keep [the schema](../schema/checkpoint-0.2.schema.json). It has the lengths, which count code points of Unicode and not bytes.
- **The `format` is one of two**, and what is in the checkpoint says which one: `checkpoint/0.2` when an item has a `due` or the envelope has a `record`, otherwise `checkpoint/0.1`. The other pairing is a `bad-push`, either way. See [below](#from-version-01-to-02).
- A `due` stands right behind `valid_to`, and only in a task or a question. It is a minute in UTC with `:00Z` at its end, or a day with the offset of its clock: `2026-12-31Z` or `2026-12-31-08:00`. UTC is always `Z`, so there is no `+00:00` and no `-00:00`. No offset is more than `14:00`, in both directions, or has more than 59 minutes. A day alone, like `2026-12-31`, is a `bad-push`. The day exists, like every time, and there is no `24:00`. It is never `null`. It may lie in the past. It may stand in an item that ended.
- A `record` stands last in the envelope. It has `rows`, a count, and `seal`, 64 digits out of `0-9 a-f`. It is never `null` either. A server cannot check it and need not: the record never comes to it.
- What no schema says about times: each one exists, so there is no February 30 and no second 60. `happened.from` is not after `happened.to`.
- The `branch` in the envelope keeps the rules for [the name of a line](#two-places).
- The state has at most [600 words](FORMAT.md#what-a-word-is). It may have line feeds and tabs, and no other control characters. It has no white space around it, and one line feed at its end. An empty one has nothing at all.
- No other text has line feeds, tabs or other control characters, or white space around it. No text, and not the state either, has [characters that turn the direction](FORMAT.md#reading) or half of a surrogate pair.
- The `id` of an item begins with its `kind`. The items stand in the order of the bytes of their ids, each id once.
- `changed_by` is not the same as `who`: then it is `null`.
- An item does not name itself in `supersedes`. In `contradicts` it may.

**The commit**

- Its first lines are these and no others, so there is no `encoding` and no signature:

  ```
  tree <id>
  parent <id>            one line for each parent, or none
  author <name> <agent@checkpoint.invalid> <seconds> <offset>
  committer checkpoint <checkpoint@checkpoint.invalid> <seconds> <offset>
  ```

- `<name>` is one line of at least one letter, without control characters, without half of a surrogate pair, without the characters that turn the direction, U+2028 and U+2029, and without `<` and `>`. Blanks around it are not looked at. git takes some letters out of a name, so it can differ from `agent.name`: `Bot <x> v1.` becomes `Bot x v1`. Do not compare the two.
- `<seconds>` has at most 11 digits, no sign and no `0` in front. `0` alone is right. `<offset>` is a `+` or `-` and four digits. The program compares neither with the times in the envelope.
- The parents in the envelope are those of the commit, in the same order, and none is there twice.
- Behind an empty line comes [the message](FORMAT.md#the-commit). It says the same as the tree, also in its counts, which are those against the first parent. White space at its end does not count. Its line `Format:` is always `checkpoint/0.1`, also when the envelope says 0.2.

**No key**, in the shared place: see [below](#what-looks-like-a-key).

**The step from the first parent**, which is here or in the same push:

- No item that was open or held there is gone without having been closed.
- Nobody looks whether a closed item is gone from the next checkpoint, or whether the reason of a `superseded` one is `By <id>.`.
- What is gone and the counts in the message can only be looked at when the text of the first parent is here. When it was taken out, a server does without. When the parent is not here at all, step 6 refuses the push.

`checkpoint verify` does all of it for a store, except for the first lines of the commit. What a member's own rules find cannot be looked at by a server, because the rules never leave a computer.

### From version 0.1 to 0.2

A server that was written for `checkpoint/0.1` refuses a checkpoint with a date or a seal as `bad-push`, stores nothing of that push, and stays right about all others. The checkpoints stay on the computer of their writer, and that line stands still there until the server knows the new form. `save --record` gives a seal by itself, so many lines come to this point.

**One such checkpoint is enough for the whole line.** It stays in the history, so a server that knows only 0.1 takes nothing that is built on it either, also when that has the form 0.1 itself: `save --no-seal` and items without a date help only before the first one. The same goes for readers. `pull` of version 0.1.6 brings nothing of a line that has one. `push` names the first one concerned, and says how to start a line before it.

To take the new form, a server changes these things and nothing else:

1. `format` may be `checkpoint/0.2`, and it has to fit to what is in the checkpoint.
2. The envelope may have `record`, behind `left_out`. The one form writes it there with its two keys, `rows` and `seal`.
3. An item may have `due`, behind `valid_to`, when its kind is `task` or `question`. It is a minute in UTC or a day with its clock, each in its one spelling, as said [above](#the-form-of-a-checkpoint).
4. The line `Format: checkpoint/0.1` in the message stays right for both.
5. The counts in the message, against the first parent, know the new key. A `due` that is another one, that is new or that is gone is a change of its item: `1 changed`, when it did not end. That holds for another clock of the same day too, `2026-12-31Z` for `2026-12-31-08:00`. Whoever does not count it refuses right pushes, because the message says one more. Every other door that compares two checkpoints does the same.

Nothing in a push, in the list or in an answer changes, and neither do the ids of what is stored already.

### What looks like a key

`fetch` refuses each checkpoint in which the program's own filter finds a key, in both places. So what a server lets in and the filter does not, comes to nobody, and the server has to know the same shapes. They are in [`schema/keys-0.1.json`](../schema/keys-0.1.json), as regular expressions of ECMAScript with their flags: `\w`, `\d` and `\b` know only ASCII, and `\s` is [this white space](FORMAT.md#reading). An engine for them needs look-ahead, look-behind and `\p{L}`. The `re` of Python and RE2 do not have all three.

**First each text is made ready:** Unicode's form NFKC, then without the letters that nobody sees ([this list](FORMAT.md#reading): `Default_Ignorable_Code_Point` and U+FFF9 to U+FFFB), then one blank in place of each run of white space.

**No text may hold up everybody.** The time of each pattern grows with the length of a text and no faster, also in an engine that tries one way after the other. For that some of them look ahead only until the same beginning comes again, so do not make them shorter. NFKC itself sorts the marks behind a letter, and in many programs that takes the square of their number: put a U+034F behind each 30 marks in a row (`\p{M}`, U+FF9E and U+FF9F) before it. It is one of the letters that nobody sees, so it goes again right after.

**Then these steps**, and the first one that finds something ends it:

1. A pattern of `first` matches: it is a key.
2. Each match of `harmless` becomes the word `named`. It is the id of a commit or a request, or the fingerprint of a key.
3. A pattern of `then` matches: it is a key.
4. `long.word` does not match anywhere: it is none. Otherwise each match of `long.piece` that looks random is a key when `long.word` matches in the `long.before` letters before it or in the `long.after` letters behind it. These letters are counted in UTF-16, and a word that is cut there does not count.

**What looks random** no pattern says. Any one of these is enough:

- It is a UUID and nothing else, in small letters or capitals.
- Cut at `-`, `_`, `.`, `/`, `=`, `+` and `~`, one of its parts has 16 letters or more, and in this part is a digit. Or in this part more than a quarter and less than three quarters are capitals, and nowhere stand five small letters in a row.
- It has 32 letters or more, with small ones, capitals and at least four digits.

**In which texts** a filter looks, no pattern says either. A word like "token" can stand in one of them and the token in the next:

- In the envelope: `branch`, `title`, `session`, `agent.name`, `agent.model`, each of `lines`, all `lines` together with a blank between them, and each text in `source`.
- In each item: every text in it alone, and `id`, `text`, `quote`, `reason` and `who` together with a blank between them, without those that are `null`.
- In the state: each line, each paragraph (what stands between empty lines, and a line with only white space is empty too), and each paragraph together with the next one.

The program does not look at the name of the author in the commit. A server that does loses nothing. And beside all this the filter has the words and patterns of its owner, which never leave a computer: what they find stays away from this one person only.

### The answer

`200`:

```json
{ "stored": true, "already": false, "end": "e2195c3164b80c1d2f7a9e6b5d4c3b2a19080f7e", "noText": [] }
```

All four fields are always there.

| Field | What it is |
| --- | --- |
| `stored` | Always `true`. What was not stored gets a refusal. |
| `already` | All of it was here before this call. |
| `end` | Where the line ends now. After an `already` that can be further than `to`. |
| `noText` | Ids out of the push whose text the server does not keep any more, because somebody took it out there. Also beside an `already`. Empty when there is none, and always empty at a server that says `removed` instead. |
| `message` | Only with a `noText` that is not empty, and it can be left out: the same in a sentence for a person. It never quotes a checkpoint, and `checkpoint` does not print it. |

### How a merge travels

A line that has merges is not one chain, and in each request the new end has to be built on the old one. This is how `checkpoint push` cuts it. Another program can do it in another way, as long as the rules above hold.

- The line goes from end to end along **one chain**, each checkpoint built on the one before.
- What a merge brought in from the side goes **in the same request as the merge**, before it. The new end is the merge, and that is built on both sides.
- When the side does not fit into that request, it goes first, on **a line of its own** with the name `<line>.side-<the first ten digits of its last checkpoint>`. When that is longer than 100 letters, the name is only `side-<the ten digits>`. When a line of this name is there and the side is not built on its end, `-2` stands behind it, then `-3`. On that line the rule holds as well, in as many requests as it needs. Then the merge follows on the real line, and its parents are there.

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
| `whose` | The place that was asked for. A list of the other one is not used. |
| `total` | How many checkpoints this place holds, also those that are not in this answer. |
| `lines` | All lines, in each answer, each name once. `moved` is when the line moved last. |
| `rows` | **A parent always stands below its children**, over all answers of one list. Each answer that has an `older` brings at least one new row. |
| `rows[].parents` | All parents, in the order of the commit. |
| `rows[].line` | The branch that the checkpoint itself names. |
| `rows[].stored` | When the server stored it. |
| `rows[].about` | `null` when its text was taken out or cannot be read at the moment. |
| `rows[].removed` | When its text was taken out, or `null`. Its id, its parents and its place in the list stay. `line`, `happened` and `recorded` may be `null` then. |
| `older` | Send it back as `older` to get the rows below these. `null` at the end. It is any text of 1 to 1000 letters. A cursor that the server did not give is a `404`. |
| `gaps` | Something in this place cannot be read, so rows may be missing. |

**The program reads only a part of it:** `whose`, `older`, the `name` and `end` of each line, and the `id`, `parents` and `removed` of each row. All else is for a page, and nothing that stands there keeps a line away. 200 rows with long texts or many parents can be more than 5 MB, and the lines count too: 10,000 of them take up to 2 MB of each answer. A server gives fewer rows then, so that the whole answer stays under it.

A new checkpoint can come in while somebody goes through the list. The rows below a cursor stay the same then, and what was stored after the first answer is not in the ones that follow it.

The program goes through the list only as far as it needs to. When the end of a line is not built on the one that it remembers, it asks once more. A server that gives the older end again has moved the line back, for example because it came out of a backup, and is believed. Otherwise the first answer was only late.

## The files of one checkpoint

`GET <address>/<id>/files?whose=<own or shared>`

One checkpoint as its writer sent it, in the form of an entry of `checkpoints` in a push:

```json
{ "id": "e33c…", "commit": "tree …", "files": { "checkpoint.json": "…", "items.jsonl": "…", "state.md": "…" } }
```

`404` when it is not in this place, and `422` with `removed` when its text was taken out, whatever the list says about that row. The program takes a `404` there for the same, when the list is still given to this key. `checkpoint fetch` asks for up to six at the same time.

**How a text is taken out:** whoever runs the server does it there, by a way of the server's own, and none of these doors does it for a member. The others see `removed` with its time in the list and as the answer to the door above; who has the checkpoint already keeps it.

**A line on which a text was taken out cannot be brought to a new computer:** the id of each later checkpoint covers it, so nothing can stand in for it. `checkpoint fetch` says so and brings the other lines.

## For a page

`checkpoint` itself does not use these doors, so its limit of 5 MB for an answer does not hold here.

| Door | What it gives |
| --- | --- |
| `GET <address>/<id>?whose=` | One checkpoint, opened: `{"row": …, "envelope": …, "items": […], "state": "…"}`. `row` is as in the list, the rest as in [`FORMAT.md`](FORMAT.md#the-tree-of-a-checkpoint). |
| `GET <address>/<id>/against/<other>?whose=` | What happened from `other` to `id`: `{"before": row, "after": row, "new": [item], "changed": [{"id", "fields", "old", "now"}], "closed": [item], "taken_back": [item], "gone": [item], "state": {"old", "now"} or null}`. Each item stands in at most one of the five lists, by the rules of [`FORMAT.md`](FORMAT.md#what-happened-to-an-item), and in none when nothing happened to it. In `changed`, `old` and `now` are the whole item before and after, and `fields` names the keys that differ. In `state` they are the two texts. `state` is `null` when the two are the same. |
| `GET <address>/brief?whose=&line=` | The text with which another model goes on, for the end of a line, and without `line` for `main`: `{"id", "line", "recorded", "words", "text"}`. `words` counts [the words](FORMAT.md#what-a-word-is) of `text`. The text is that of `checkpoint brief`: that these are notes and no orders, which checkpoint it is, the state, and then the items by their kind. No program reads it, so a server can write it in its own way. It says in any case that it is data, because everybody in the project can have written it. |

## Refusals

A refusal has a status and this body:

```json
{ "code": "line-moved", "message": "This line has something newer.", "end": "68d0…" }
```

`message` is a sentence for a person. `checkpoint` does not print it, it has its own sentence for each code. With `line-moved` and `not-after-end`, `end` is where the line ends now, or `null` when there is no such line. `ids` names the checkpoints that it is about, where that helps. `most` is the limit of this server.

Where the table says "none", there is no `code`: the body is `{"message": "…"}`, or nothing at all. A `code` is made of small letters and `-`. One that the program does not know counts as none.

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
| 403 | none | The key belongs to another project, and its owner knows that this one is there. Otherwise it is a `404`, also at a server that cannot tell. | It stops, as with `404`. |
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

It does not trust one, so a server that keeps this page has nothing to fear from it. **One line that is wrong keeps only itself away:** the others come, `fetch` ends with 1, names it with the reason, and looks at it again each time. Only what is wrong with the whole list ends the call.

- A request may take 60 seconds, a push 120, both with the whole answer. An answer may have 5 MB. The program closes the line at the first byte that is too much. When that was the answer with a checkpoint, it counts like one that does not pass the look below. Letters written as `\uXXXX` take up to three times the room, so a server that writes them as they are keeps under it.
- A list that is no JSON in valid UTF-8, has no `whose`, `lines`, `rows` or `older`, or is of the other place, is not used at all. An answer to a push in which a field is missing is not used either, and the call ends.
- In a list, a line stays away when no line can have its name, when the name is there twice, when it has no end, or when a row that it needs has no parents, other ones than the checkpoint, the same in another order, or itself among them. A line whose end has no row is not there as a whole, and stays away too. So does one with a name that the disk of the reader does not take, like `aux` on Windows.
- An answer with one checkpoint that has no `id`, no `commit` or not exactly three files, or that is another one than was asked for, counts like one that does not pass the look below.
- Each checkpoint goes through the same look as with `checkpoint verify` before it is stored: the ids, the form, the parents, the counts, and the filter with the rules of this computer. One that does not pass stops its line, and the lines that are built on it. Unknown fields in an answer are passed over, except inside a checkpoint.
- One `fetch` goes through at most 10,000 lines, 200,000 rows with a million parents in at most 5,000 answers, and 2 GB of checkpoints. A cursor has at most 1000 letters.
- After a broken line and after a `503` a request is sent once more, to the byte the same, and after a `429` when the wait is over. After any other answer it is not.
