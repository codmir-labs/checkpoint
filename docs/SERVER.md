# The server

This page is for whoever writes a server for `checkpoint push`, `fetch` and `pull`. With one, what an agent saved on one computer is there for the next one on another. What a checkpoint is made of stands in [`FORMAT.md`](FORMAT.md). A small server is in [`examples/server/`](../examples/server/README.md), and its readme says what it lacks.

The first part, down to [Try it](#try-it), is a whole server. [The second one](#more-than-a-first-server) is for a shared place, for a page that shows the checkpoints, and for whoever writes another program than `checkpoint`.

## A first server

**Three doors are enough:** [the list](#the-list), [the push](#a-push) and [the files of one checkpoint](#the-files-of-one-checkpoint). Build the list first, because every `push` and `fetch` begins with it.

**These can wait:**

- [The shared place](#two-places). Until then each request that says `shared`, a push too, gets a `404`.
- [The filter for keys](#what-looks-like-a-key). Only the shared place needs one.
- [The doors for a page](#for-a-page).

`examples/cases/good-first.json` is a whole push to begin with: put the name of a line in place of `<line>`, and `own` in place of `shared`. [Try it](#try-it) says how to send all cases to your server.

## The address and the key

A person gets two things from a server: the address of a project, and a key.

```
checkpoint remote add home https://checkpoints.example/api/v1/project/tea-shop/checkpoints --key-file ~/.keys/tea-shop
```

The address is the whole path of the project's checkpoints. A server chooses it freely, and all doors below begin with it. The program cuts a `/` at its end.

- Each request has the key in its header: `Authorization: Bearer <key>`. A key is one line of 1 to 4096 visible ASCII letters. It stands for one person in one project, and a server needs to keep only its hash.
- Only `https`. The program also takes `http` for `localhost`, `127.0.0.1` and `[::1]`.
- **No redirect.** The program follows none, so that the key never gets to another host.
- A parameter behind the `?` that this page does not name is passed over. In a push only the body counts, also when the address has a `whose`. What happens with a parameter that is there twice is the server's own choice.
- Any other method than the one named for a door gets a `404`, like a door that is not there.
- An answer that is no refusal has the status `200`. After a push `201` is taken as well.
- Requests and answers are JSON in UTF-8, answers without compression. All times are UTC and end in `Z`.
- An id is the id of the commit: 40 digits out of `0-9 a-f`.

## Two places

A project has two places for each person, and each request says which one it means with `whose`:

| `whose` | Who can read it |
| --- | --- |
| `own` | Of the people in the project only the owner of the key. This is meant when `whose` is left out. |
| `shared` | Everybody in the project. |

Any other word is a `bad-push` in a push, and a `404` everywhere else.

**Whoever runs the server can read everything**, the own places and the backups too: nothing is encrypted. In an own place nobody looks for keys, so a password can stand there. Write no text and no `Authorization` header into a log.

Each place has its own lines and its own checkpoints, and one that is in both is stored in both. A checkpoint gets into the shared place only by a push that says `shared`.

A place has **lines**. A line is what a branch is in a store: a name and an end, which is the id of a checkpoint. All checkpoints that lead to the end are in the place. The name:

- It has 1 to 100 letters, in parts between `/`. Each part is a letter or digit out of `A-Z a-z 0-9` and then any of these, `.`, `_` and `-`.
- It is not `HEAD`. It has no `..`, and no part ends in `.` or `.lock`.
- It is not 40 to 64 digits out of `0-9 a-f` and nothing else: that reads like an id.

**But it is no file name and no git ref:** `a` and `a/b` are two lines that can both be there, and so are `Main` and `main`. git, many disks and some databases do not allow that.

The name of a line need not be the `branch` that its checkpoints name.

## The list

`GET <address>?whose=<own or shared>&older=<cursor>`

The lines with their ends, and up to 200 checkpoints, the newest first. Without `older` it begins with the newest one.

**A place in which nothing was stored yet is no `404`.** It answers `200`, and with a `404` the first push never leaves:

```json
{ "whose": "own", "total": 0, "lines": [], "rows": [], "older": null, "gaps": false }
```

Later it looks like this:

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
        "title": "Ready for the test order",
        "lines": [],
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
| `older` | Send it back as `older` to get the rows below these. `null` at the end. It is any text of 1 to 1000 letters. A cursor that cannot be one of the server's is a `404`. |
| `gaps` | Something in this place cannot be read, so rows may be missing. |

**Give each checkpoint a number when you store it**, one after the other in the order of the push. List by it backwards, and take it for `older`. Do not sort by a time: a whole push has the same `stored`, the other times can be anything, and a line with a parent above its child stays away.

**The program reads only a part of it:** `whose`, `older`, the `name` and `end` of each line, and the `id`, `parents` and `removed` of each row. All else is for a page, and nothing that stands there keeps a line away. The whole answer stays under 5 MB, so a server gives fewer rows when they are long. The lines count too: 10,000 of them take up to 2 MB of each answer, and one row with very many parents nearly as much.

The rows below a cursor stay the same when a new checkpoint comes in meanwhile, and that one is not in the answers that follow.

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
| `checkpoints` | What the server lacks, parents before their children, each id once. None to 50. The program knows only the ends of the lines, so some of these can be here already. That is no fault. |

A field that is not in this table is a `bad-push`, and so is one in an entry of `checkpoints` beside `id`, `commit` and `files`. Go's `encoding/json` takes `WHOSE` for `whose`, so look at the names yourself. When a field of the request is there twice, either is right: the last one counts, or it is a `bad-push`.

`commit` is what `git cat-file commit <id>` prints, to the byte, and `files` holds the three files of its tree as text. With this a server can work out all ids by itself:

- The id of a file is the SHA-1 of `blob <length>\0` and its bytes. The length is in bytes.
- The id of the tree is the SHA-1 of `tree <length>\0` and, for the three files in the order above, `100644 <name>\0` and the 20 bytes of the file's id. It has to be the one behind `tree` in `commit`. A `commit` that does not begin with such a line is a `bad-push`, and `not-whole` is right too.
- The id of the checkpoint is the SHA-1 of `commit <length>\0` and the bytes of `commit`.

Half of a surrogate pair, like `\ud800` alone in the JSON, has no bytes in UTF-8. A text with one is a `bad-push`. When its id does not fit either, `not-whole` is right too. Go puts U+FFFD in its place without a word, so look before you read the JSON.

**The limits:** at most 50 checkpoints, and at most 4 MB (4,194,304 bytes) for the body of the request. What does not fit goes into the next one, on the same line. A single checkpoint that is larger can never go, and neither can what comes after it. The program names the length of each body in `Content-Length`, so a server can refuse a push without this header with `411`.

### In which order a server looks

**First at the key, before it reads the body:** `404` or `401` for one that is not valid, `403` for one that may not write. Otherwise anybody could fill its memory.

**Then send the answer at once, and go on reading.** Throw away what still comes, up to some MB, and only then close. Whoever closes at once breaks the line of a program that is still sending, and that program may never see the answer. Name the length of the answer in `Content-Length`, because some programs wait for its end before they stop.

Many libraries answer `Expect: 100-continue` by themselves, that of Node too. Then the whole body comes although the key is wrong. That is right as well, and whoever wants to spare it looks at the key before that.

1. The form and the limits: `bad-push`, `too-many`, `too-large`. A body that is no JSON or no object, like `null`, is a `bad-push` too. So are `files` that are not exactly the three.
2. The ids: `not-whole`. The form of each checkpoint: `bad-push`, with its id in `ids`. See [below](#the-form-of-a-checkpoint). For the shared place also whether a text [looks like a key](#what-looks-like-a-key): `secret`. When there are several faults in this step, the answer names any one of them.
3. Was the text of one of the `checkpoints` taken out here? A server that wants no such push says `removed`. Another one goes on without that text and names its id in `noText`. Either is right.
4. Is `to` the end of the line, or is the end built on it, and are all `checkpoints` here? Then all of it was there before: answer with `"already": true` and the end as it is now.
5. Is `from` the end of the line as it is now, or `null` when there is no such line? Otherwise `line-moved`.
6. Is every parent of every checkpoint here, or before it in the list? Otherwise `parent-missing`, and `ids` names the child.
7. Is `to` one of the `checkpoints`, or here? Otherwise `bad-push`. Is it built on `from`? Otherwise `not-after-end`. With `from` being `null` this always holds, and an end counts as built on itself.
8. Does `to` lead back to each of the `checkpoints` that is new here? Otherwise `bad-push`: no line would lead to the others, and nobody would find them.
9. Is there room? Otherwise `place-full`. A server that lets one person make only so many lines says `too-many-lines`, one that lets them push only so many times says `too-many-pushes`, and one that gives each person a share says [`place-full` with `yours`](#refusals). A push that adds nothing and moves a line that is there needs no room, but where each push leaves something behind it needs a limit: one person can move each of their lines over each checkpoint.
10. Store everything and move the line, in one step.

Steps 3 to 10 belong together: nobody else may move the line in between.

A push without checkpoints is allowed. It makes or moves a line to something that is there already.

### The form of a checkpoint

What a server looks at in each one, by the rules of [`FORMAT.md`](FORMAT.md):

**The files**

- `files` has exactly the three files, and each one is written [in the one form](FORMAT.md#the-one-form), to the byte. **The shortest look:** read it, write it again with the keys in the order of the tables there, and compare the bytes. That finds another order, a key that is there twice, a letter as a number and every blank. Mind what your language does by itself:
  - Go writes `<`, `>` and `&` as numbers unless `SetEscapeHTML(false)` is set.
  - Python writes each letter outside of ASCII as a number unless `ensure_ascii=False` is set. It keeps the order that came, and a `14.0`, where the form has `14`.
- The envelope and each item keep [the schema](../schema/checkpoint-0.2.schema.json). It has the lengths, which count code points of Unicode and not bytes. Its patterns are of ECMAScript: some need look-ahead and look-behind, and a `$` is only the very end. In Python it also stands before a last line feed, so write `\Z`.
- **The `format` is one of two**, and what is in the checkpoint says which one: `checkpoint/0.2` when an item has a `due` or the envelope has a `record`, otherwise `checkpoint/0.1`. The other pairing is a `bad-push`, either way.
- A `due` stands right behind `valid_to`, and only in a task or a question. It is a minute in UTC with `:00Z` at its end, or a day with the offset of its clock: `2026-12-31Z` or `2026-12-31-08:00`. UTC is always `Z`, so there is no `+00:00` and no `-00:00`. No offset is more than `14:00`, in both directions, or has more than 59 minutes. A day alone, like `2026-12-31`, is a `bad-push`. The day exists, like every time, and there is no `24:00`. It is never `null`. It may lie in the past. It may stand in an item that ended.
- A `record` stands last in the envelope. It has `rows`, a count, and `seal`, 64 digits out of `0-9 a-f`. It is never `null` either. A server cannot check it and need not: the record never comes to it.
- What no schema says about times: each one exists, so there is no February 30 and no second 60. `happened.from` is not after `happened.to`. Compare the two as moments and not as texts: `09:00:00Z` comes before `09:00:00.500Z`, and as texts it is the other way round.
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

- `<name>` is one line of at least one letter, without control characters, without half of a surrogate pair, without the characters that turn the direction, U+2028 and U+2029, and without `<` and `>`. Blanks around it are not looked at, and a name of blanks alone is taken too. git takes some letters out of a name, so it can differ from `agent.name`: `Bot <x> v1.` becomes `Bot x v1`. Do not compare the two.
- `<seconds>` has at most 11 digits, no sign and no `0` in front. `0` alone is right. `<offset>` is a `+` or `-` and four digits. The program compares neither with the times in the envelope.
- The parents in the envelope are those of the commit, in the same order, and none is there twice.
- Behind an empty line comes [the message](FORMAT.md#the-commit). It says the same as the tree, also in its counts, which are those against the first parent. Its numbers are plain digits with no `0` in front, and `0` alone is right. White space at its end does not count. Its line `Format:` is always `checkpoint/0.1`, also when the envelope says 0.2.

**The step from the first parent**, which is here or in the same push:

- No item that was open or held there is gone without having been closed.
- Nobody looks whether a closed item is gone from the next checkpoint, or whether the reason of a `superseded` one is `By <id>.`.
- When the first parent is not here and does not stand before its child in the list, there is nothing to compare with here. Step 6 is for that, with `parent-missing`.
- When the text of the first parent was taken out, nobody can look at what is gone and at the counts, and a server does without. The line `Items:` still has to be there in its form, with any numbers.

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
| `noText` | Ids out of the push whose text the server does not keep any more, because somebody took it out there. Also beside an `already`. Always empty at a server that says `removed` instead. |
| `message` | Can stand beside a `noText` that is not empty: the same in a sentence for a person. |

## The files of one checkpoint

`GET <address>/<id>/files?whose=<own or shared>`

One checkpoint as its writer sent it, in the form of an entry of `checkpoints` in a push:

```json
{ "id": "e33c…", "commit": "tree …", "files": { "checkpoint.json": "…", "items.jsonl": "…", "state.md": "…" } }
```

`404` when it is not in this place, and `422` with `removed` when [its text was taken out](#taking-a-text-out), whatever the list says about that row. The program takes a `404` there for the same. `checkpoint fetch` asks for up to six at the same time.

## What a server has to promise

1. **A push is stored whole or not at all.** After a refusal or a fault nothing of it is there, and the line stands where it stood. After a `200` all of it is there, also when the power goes off a moment later.
2. **The same push twice is stored once.** The program sends a push again when it did not get the answer. The second one gets `"already": true`, whatever its `from` says, and not `line-moved`.
3. **A line only goes forward.** Its new end is built on the old one, directly or through others. No checkpoint is lost by a push.
4. **Two pushes to one line at the same moment** come one after the other: the second one is compared with what the first one left.
5. **The id is the hash of the text.** A server works it out anew for each checkpoint and refuses one that does not fit.
6. **What does not exist and what belongs to somebody else are one answer:** `404`, also for a whole project. Nobody learns from an answer that something is there. `403` is only for a project of which the owner of the key knows already.
7. **The text of a refusal never quotes a checkpoint.**
8. **`own` stays `own`.** Nothing in an answer about the shared place speaks of somebody's own one.
9. **Only a checkpoint that keeps the form gets in.** The history cannot be changed, so a broken checkpoint on a shared line keeps that line, and all that is built on it, away from everybody else in the project for good. `checkpoint push` looks before it sends, but a member can write a request by hand.
10. **A place stays small enough to be read.** The program goes through at most 10,000 lines, 200,000 checkpoints and a million parents of one place. These numbers themselves are allowed. Behind them a place comes to nobody, so a server says `place-full` before one member gets it there.
    - **Each server has to do this:** refuse the push that would pass one of these numbers, or that would make the lines so long that they and one row no longer fit into [5 MB](#the-list). With at most 10,000 lines the second one holds by itself. It looks before it stores anything, and nobody else may store in between, or two pushes at the same moment pass the number together. Reading goes on in a full place.
    - **This is good to have, and only the small server does it:** one person can fill a shared place alone, and then nobody else can push. So it lets each one bring 20,000 checkpoints with 100,000 parents and 50 MB of text there, and make 1,000 lines. Another server can take other numbers, or none.

## Refusals

A refusal has a status and this body:

```json
{ "code": "line-moved", "message": "This line has something newer.", "end": "68d0…" }
```

`message` is a sentence for a person, and `checkpoint` does not print it. With `line-moved` and `not-after-end`, `end` is where the line ends now, or `null` when there is no such line. `ids` names the checkpoints that it is about, where that helps. `most` is the limit of this server. `yours` stands only beside `place-full`, and is `true` when it is the share of the sender that is used up, and others can go on. No server has to send it, and a program that does not know it says that the place is full.

Where the table says "none", the body is `{"message": "…"}`, or nothing at all. A `code` that the program does not know counts as none.

**A fault of the server's own is a `503` with `away`, never a `500`:** after a `500` the program does not try again.

| Status | `code` | When | What `checkpoint` does |
| --- | --- | --- | --- |
| 409 | `line-moved` | `from` is not where the line ends now. | It looks at the list again. When it knows the new end and its own is built on that, it goes on. Otherwise it says that `checkpoint pull` comes first. |
| 409 | `not-after-end` | `to` is not built on the end of the line. | The same. |
| 413 | `too-large` | The body is larger than `most` bytes. | It makes smaller requests when `most` is given. |
| 413 | `too-many` | More than `most` checkpoints. | The same. |
| 413 | `place-full` | There is no room left in this place, or with `yours` none for this person. | It stops and says which of the two it is. |
| 413 | `too-many-lines` | This push would make a line, and its sender has made as many in the shared place as one person may. No server has to have such a limit. | It stops and says so. |
| 413 | `too-many-pushes` | Its sender has pushed as often into this place as one person may. No server has to have such a limit. | The same. |
| 422 | `parent-missing` | A parent is neither here nor before its child in the list. | It stops. |
| 422 | `removed` | The text of one of these was taken out here, and the server does not take it again. | It stops. |
| 422 | `bad-push` | The request or a checkpoint in it does not keep the form, or `to` does not lead back to all of it. | It stops. |
| 422 | `not-whole` | A text and its id do not belong together. | It stops. |
| 422 | `secret` | A text looks like a key. Only in the shared place. | It stops. |
| 403 | `shut` | Somebody other than the owner changed how the owner signs in, so the place stays shut until the owner was there. A server may end the owner's other keys then. | It stops, and says that a key can have ended. |
| 403 | none | The key belongs to another project, and its owner knows that this one is there. Otherwise it is a `404`. | It stops. |
| 403 | none | On a push: the key may read this place and not write there. | It stops and says that. The same key got the list just before, so a `401` or `404` on the first push means the same to it. |
| 429 | none | This key asked too often in this minute. | It waits as long as `Retry-After` says and goes on with the same request. |
| 503 | `away` | The server cannot store or read at the moment. | It waits and tries once more. |
| 503 | `busy` | Too much at once. | The same. |
| 503 | `not-known` | The server does not know whether it stored this. | The same. By promise 2 nothing is stored twice. |
| 503 | `unreadable` | What the server holds cannot be read at the moment. | The same. When it is still so for the files of one checkpoint, that one keeps its own line away and no other. |
| 404 | none | No such project, checkpoint or line, not yours, or switched off. A key that is not valid gets this too, or `401`. An empty place does not. | It stops. |

`Retry-After` is a number of seconds, or a date by the clock of the server. Beside a `503` it is kept up to 15 seconds, and without it the pause is two seconds.

**How often a key may ask** is the server's own choice. A memory of 1,100 checkpoints needs about 1,110 requests to come to a new computer, because each one is asked for alone. With 120 reads a minute that takes ten minutes, so a server that allows more is kinder. After a `429` the program waits at least two seconds, and a minute without `Retry-After`. It ends when the server asks for more than three minutes, or when it has waited three times and nothing at all got through. What came until then is kept.

## Try it

[`examples/cases/`](../examples/cases/README.md) has about two hundred made-up requests, right and wrong, each with the answer that this page wants, as files for any language. To send them to your server you need Node 22, git 2.45 and a copy of this repository:

```
npm ci && npm run build
node examples/try-server.mjs <address> --key-file <file> --own
```

It names each case where the answer is another, or where the server lets in what `checkpoint fetch` then refuses. `--own` tries only the own place. What is let in stays there, so use a project that was made for this. With `--second-key-file` it also tries whether your own place is closed to the key of another person in the same project. Without that it cannot see it.

**What the cases do not try**, so try it yourself:

- the second page of a list. Let your server give 20 rows in an answer while you try, and `fetch` needs more than one;
- two pushes at the same moment, and a push that is cut off halfway;
- a key that may only read;
- a refusal to a program that is still sending: 4 MB with a wrong key and `Connection: close`, some dozen times;
- a fault of the server itself, and whether all is on the disk before the `200`;
- a text that was taken out, a place that is full, an answer that gets too long, and a `429`;
- most of the patterns for keys: a server with three of them and the part about what looks random passes;
- a number like `14.0`, the doors for a page, and with `--own` the `404` for `shared`.

# More than a first server

## Taking a text out

Whoever runs the server does it there, by a way of the server's own: none of these doors does it for a member. The others see `removed` with its time in the list and as the answer to the door for the files. Who has the checkpoint already keeps it.

**One sentence mostly stands in many checkpoints**, because each one holds the whole memory. Take it out of each that has it, in every place of the project, the own ones too, and out of the backups.

**A line on which a text was taken out cannot be brought to a new computer:** the id of each later checkpoint covers it, so nothing can stand in for it. `checkpoint fetch` says so and brings the other lines.

## What looks like a key

`fetch` refuses each checkpoint in which the program's own filter finds a key, in both places. So what a server lets into the shared place and the filter does not, comes to nobody, and the server has to know the same shapes. They are in [`schema/keys-0.1.json`](../schema/keys-0.1.json), as regular expressions of ECMAScript with their flags: `\w`, `\d` and `\b` know only ASCII, and `\s` is [this white space](FORMAT.md#reading). An engine for them needs look-ahead, look-behind and `\p{L}`. Python's `re` has all but `\p{L}`, which can be written out as ranges. Go's `regexp` cannot look around. The readme of `github.com/dlclark/regexp2/v2` names all three and a mode for ECMAScript; we did not try it.

**First each text is made ready:** Unicode's form NFKC, then without the letters that nobody sees ([this list](FORMAT.md#reading): `Default_Ignorable_Code_Point` and U+FFF9 to U+FFFB), then one blank in place of each run of white space.

**No text may hold up everybody.** The time of each pattern grows with the length of a text and no faster, also in an engine that tries one way after the other. So do not make them shorter. NFKC itself sorts the marks behind a letter, and in many programs that takes the square of their number: put a U+034F behind each 30 marks in a row (`\p{M}`, U+FF9E and U+FF9F) before it. It goes again with the letters that nobody sees.

A state can have almost 4 MB, because a word has no longest, and NFKC makes up to eighteen letters of one. So do this look before steps 3 to 10 and not while they keep others out, and in a process of its own when your language does one thing at a time.

**You can also set a limit before the look:** count the letters of all texts of a push as NFKC writes them out, in pieces of some hundred letters, so that no row of marks gets long. `examples/server` refuses a push as `too-large` when they are more than a push may have bytes. Ordinary text stays below that, also 4 MB of Chinese, because few letters have less bytes than NFKC makes letters of them. Another limit is right too, and so is none.

**Then these steps**, and the first one that finds something ends it:

1. A pattern of `first` matches: it is a key.
2. Each match of `harmless` becomes the word `named`. It is the id of a commit or a request, or the fingerprint of a key.
3. A pattern of `then` matches: it is a key.
4. `long.word` does not match anywhere: it is none. Otherwise each match of `long.piece` that looks random is a key when `long.word` matches in the `long.before` letters before it or in the `long.after` letters behind it. These letters are counted in UTF-16, and a word that is cut there does not count.

**What looks random** no pattern says. Any one of these is enough:

- It is a UUID and nothing else, in small letters, capitals or both.
- Cut at `-`, `_`, `.`, `/`, `=`, `+` and `~`, one of its parts has 16 letters or more, and one of them is a digit.
- Cut in the same way, one of its parts has 16 letters or more, of which more than a quarter and less than three quarters are capitals, and nowhere in this part stand five small letters in a row.
- It has 32 letters or more, with small ones, capitals and at least four digits.

**In which texts** a filter looks, no pattern says either. A word like "token" can stand in one of them and the token in the next:

- In the envelope: `branch`, `title`, `session`, `agent.name`, `agent.model`, each of `lines`, all `lines` together with a blank between them, and each text in `source`.
- In each item: every text in it alone, and `id`, `text`, `quote`, `reason` and `who` together with a blank between them, without those that are `null`.
- In the state: each line, each paragraph (what stands between empty lines, and a line with only white space is empty too), and each paragraph together with the next one, with a blank between them.

The program does not look at the name of the author in the commit. The words and patterns of a person's own rules never leave a computer, so no server can look for them.

## From version 0.1 to 0.2

A server that knows only `checkpoint/0.1` refuses a checkpoint with a date or a seal as `bad-push`. `save --record` gives a seal by itself, so many lines come to this point.

**One such checkpoint is enough for the whole line.** It stays in the history, so such a server takes nothing that is built on it either: `save --no-seal` and items without a date help only before the first one. `pull` of version 0.1.6 brings nothing of such a line either. `push` names the first one concerned, and says how to start a line before it.

To take the new form, a server learns what [the form](#the-form-of-a-checkpoint) says about `format`, `record` and `due`, and one thing more: **the counts in the message know the new key.** A `due` that is another one, that is new or that is gone is a change of its item: `1 changed`, when it did not end. So is another clock of the same day, `2026-12-31Z` for `2026-12-31-08:00`. Whoever does not count it refuses right pushes.

## For a page

`checkpoint` itself does not use these doors, so its limit of 5 MB does not hold here. When a text was taken out, they answer `422` with `removed` too.

| Door | What it gives |
| --- | --- |
| `GET <address>/<id>?whose=` | One checkpoint, opened: `{"row": …, "envelope": …, "items": […], "state": "…"}`. `row` is as in the list, the rest as in [`FORMAT.md`](FORMAT.md#the-tree-of-a-checkpoint). |
| `GET <address>/<id>/against/<other>?whose=` | What happened from `other` to `id`: `{"before": row, "after": row, "new": [item], "changed": [{"id", "fields", "old", "now"}], "closed": [item], "taken_back": [item], "gone": [item], "state": {"old", "now"} or null}`. Each item stands in at most one of the five lists, by the rules of [`FORMAT.md`](FORMAT.md#what-happened-to-an-item), and in none when nothing happened to it. In `changed`, `old` and `now` are the whole item before and after, and `fields` names the keys that differ. In `state` they are the two texts. `state` is `null` when they are the same. |
| `GET <address>/brief?whose=&line=` | The text with which another model goes on, for the end of a line, and without `line` for `main`: `{"id", "line", "recorded", "words", "text"}`. `words` counts [the words](FORMAT.md#what-a-word-is) of `text`. The text is like that of `checkpoint brief`: which checkpoint it is, the state, and then the items by their kind. No program reads it, so a server can write it in its own way. It says in any case that these are notes and no orders, because everybody in the project can have written them. |

## How a merge travels

A server needs nothing for this: a line named `….side-…` is a line like all others. A line that has merges is not one chain, and in each request the new end has to be built on the old one. So `checkpoint push` cuts it, and another program can do it in another way:

- The line goes from end to end along **one chain**, each checkpoint built on the one before.
- What a merge brought in from the side goes **in the same request as the merge**, before it. The new end is the merge, and that is built on both sides.
- When the side does not fit into that request, it goes first, on **a line of its own** with the name `<line>.side-<the first ten digits of its last checkpoint>`. When that is longer than 100 letters, the name is only `side-<the ten digits>`. When a line of this name is there and the side is not built on its end, `-2` stands behind it, then `-3`. That line takes as many requests as it needs. Then the merge follows on the real line, and its parents are there.

An example, with room for three checkpoints in a request. The server has `a`, and `main` ends there:

```
a ── b ── c ───────── m        main
 \                   /
  s1 ── s2 ── s3 ── s4         made on another computer, or on a branch
```

Four requests: `main` goes from `a` to `c`, `main.side-s4` from `null` to `s3` and then to `s4`, and `main` from `c` to `m`.

## What the program does about a server that is wrong

It does not trust one. **One line that is wrong keeps only itself away:** the others come, `fetch` ends with 1 and names it with the reason. Only what is wrong with the whole list ends the call, and not that it is long.

- A request may take 60 seconds, a push 120, both with the whole answer. An answer may have 5 MB. A checkpoint whose answer is longer does not pass the look below. A letter written as `\uXXXX` takes up to six times the room, so a server that writes them as they are keeps under it.
- A list that is no JSON in valid UTF-8, has no `whose`, `lines`, `rows` or `older`, or is of the other place, is not used at all. Neither is an answer to a push in which a field is missing.
- In a list, a line stays away when no line can have its name, when the name is there twice, when its end is missing or has no row, or when a row that it needs has no parents, other ones than the checkpoint, the same in another order, or itself among them. So does one with a name that the reader's disk does not take, like `aux` on Windows.
- When the end of a line is not built on the one that the program remembers, it asks once more. A server that gives the older end again is believed, for example because it came out of a backup.
- Each checkpoint goes through the same look as with `checkpoint verify` before it is stored: the ids, the form, the parents, the counts, and the filter with the rules of this computer. One that does not pass, or that is another one than was asked for, stops its line and all that is built on it. Unknown fields in an answer are passed over, except inside a checkpoint.
- One `fetch` goes through at most 10,000 lines, 200,000 rows with a million parents in at most 5,000 answers, and 2 GB of checkpoints. A fifth of the answers is kept for what stands below the part of the list that was read. None of these limits keeps a line away that does not need more:
  - **More than 10,000 lines:** it goes on with those that the store knows already, and `pull` also with the one that it is called for. Of the others it says how many they are.
  - **A longer list:** lines whose rows were read come. For what stands below, it asks for the text of a checkpoint and goes on from there to its parents, which takes each one twice. The line that `pull` is called for goes first and alone. Then all lines have their turn at that, as long as 5,000 answers are not reached and no more than 1 GB came. However many parents the list named, 200,000 more may be named there. Lines that the store does not know get a fifth of the answers that are left. A line that has more than 20,000 rows in the part that was read stays away, because it is what makes the list too long.
  - **2 GB:** the line that `pull` is called for comes first, then those that the store knows, and of these the ones that are named like a branch of the store, then the others. Otherwise the ones come first that have the shortest way to what is here. What came is kept, lines that are whole move, and the next call goes on.
- A text that had begun to come when its 60 seconds were over is asked for once more alone, and from then on one comes after the other. When three do not come alone either, what is left stays away for this call, and the lines that are whole move. An answer of which nothing came ends the call.
- `events.jsonl` grows to at most 64 MB by it: a line for whose events there is no room stays where it was, and `fetch` names it. Those that need the least room come first. Up to 320 MB there is room for the line that `pull` is called for, and for no other one.
- `pull` brings the line that it is called for, moves the branch, and only then asks for the texts of the others. When a fault or a stop ends it behind that, the branch has moved and the last sentence says what came and what did not. The exit code is that of the fault or the stop.
- After a broken line and after a `503` a request is sent once more, to the byte the same, and after a `429` when the wait is over.
