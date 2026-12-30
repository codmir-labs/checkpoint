# The form, version 0.1

This page says what a checkpoint is made of, so that another program can read and write one without our code. The machine-readable half is [`schema/checkpoint-0.1.schema.json`](../schema/checkpoint-0.1.schema.json), and [`schema/draft-0.1.schema.json`](../schema/draft-0.1.schema.json) for a draft. Where a rule cannot be said in a schema, it stands here.

## The store

A store is a bare git repository of its own. A branch of memory is a git branch (`refs/heads/<name>`), the first one is `main`. A checkpoint is a commit. A merge is a commit with two parents.

Four files and two folders lie beside the git data. They are not part of any commit and do not travel with a `git push` or a clone:

| File | What it is |
| --- | --- |
| `store.json` | `{"format": "checkpoint-store/0.1", "id": "<uuid>"}`. The id names the store in events. |
| `rules.json` | The owner's rules for what may stand nowhere. Private, therefore never in a commit. |
| `events.jsonl` | The events, one per line. |
| `reader.json` | How far a person has read, and how far an agent may be ahead: see [The reader](#the-reader). Not there until somebody says so. |
| `records/` | What happened in full, one file for a checkpoint: see [The record](#the-record). |
| `servers/` | The servers that the store talks to, one file for each: see [The servers](#the-servers). Not there until one is added. |

For a moment there can be `events.writing`: whoever adds the events of what came from a server, builds them anew or takes a server away holds this file and gives it a new time each second. One that nobody has touched for five seconds was left by a program that was killed, and the next one takes it over.

## The tree of a checkpoint

Exactly three files, all UTF-8, all ending in a line feed (an empty file stays empty). They hold the **whole** memory at that moment, not only what changed.

#### The one form

One content has exactly one form, to the byte, so that `git diff` shows only real changes. A reader refuses every other one.

- The envelope is JSON with two spaces of indent, each entry on a line of its own, `": "` behind a key, and one line feed at the end. An empty list is `[]` and an empty object `{}`.
- An item is JSON on one line, without white space between the parts.
- The keys stand in the order of the tables below, those inside `time`, `use` and `source` too. No key is there twice.
- A letter is written as it is and never as `\uXXXX`. Only `"` and `\` have a `\` before them, and a `/` has none.
- A number is a whole one from 0 to 9007199254740991, in plain digits.
- The state has no white space around it, one line feed at its end, and no `\r`.

### `checkpoint.json`, the envelope

JSON with two spaces of indent and the keys in this order. Every key is there.

| Key | Value |
| --- | --- |
| `format` | `"checkpoint/0.1"` |
| `title` | One line, 1 to 100 letters. A letter is a code point of Unicode, here and in all lengths. |
| `lines` | None to five sentences of at most 150 letters each. They are for people who read about the checkpoint, for example in a chat, and never open it. A merge names here what was settled by taking one side. |
| `branch` | The branch it was made on. Its name has 1 to 100 letters, in parts between `/`, each one a letter or digit and then letters, digits, `.`, `_` and `-`. It is not `HEAD`, has no `..` and no part that ends in `.` or `.lock`, and is not 40 to 64 digits out of `0-9 a-f`. |
| `parents` | Commit ids, the same and in the same order as in the commit. None, one or several, none of them twice. |
| `agent` | `{name, model}`. `model` may be `null`. |
| `session` | An id, or `null`. |
| `happened` | `{from, to}`: when the work was. `from` is not after `to`. |
| `recorded` | When it was written down. |
| `time` | `{worked_ms, waited_ms}`. What is not known is left out. |
| `use` | `{turns, input_tokens, output_tokens, cached_tokens}`. What is not known is left out. |
| `source` | `{kind, session, from, to}`: where in which chat. The last three may be `null`, and so may the whole. |
| `left_out` | `{keys, rules}`: how many pieces the filter took out. Counts only. |

Times are UTC and end in `Z`: `2026-01-31T09:30:00Z`, with or without three digits of milliseconds, from 1970 to 2999. The day and the time have to exist. `24:00:00` is the end of a day. It can be `24:00:00.000` too, and is the same moment as `00:00:00` of the next one.

### `state.md`, the picture now

Prose, at most 600 words (see [What a word is](#what-a-word-is)): what it is about, where it stands, what comes next, what it waits for. It is written anew each time. It is empty only when the filter took everything out. It may have line feeds and tabs, and no other control characters.

#### What a word is

A word is what stands between white space. Chinese, Japanese, Thai, Lao, Khmer and Burmese are written without spaces, so there two letters count as one word: the letters of the whole text are counted together, and the half of them is rounded up. Such letters end what stands beside them: `Tシャツを3枚` has five of them, which count as three, and the words `T` and `3`: five words. What is left of a piece between them counts when it has a digit or a letter, and not when it is only a sign like `。`.

A mark right behind one of these letters, or behind another mark of it, belongs to it, whatever the script. Anywhere else it is a letter or a sign like all others.

The letters are these, as fixed ranges, because the names of scripts in Unicode grow from year to year:

| Script | Letters | Marks, which belong to the letter before them and do not count |
| --- | --- | --- |
| Chinese | 3005–3007, 3400–4DBF, 4E00–9FFF, F900–FAFF, 20000–3FFFF | |
| Japanese | 3041–3096, 309D–309F, 30A1–30FA, 30FC–30FF, 31F0–31FF, FF66–FF9D | 3099, 309A, FF9E, FF9F |
| Thai | 0E01–0E30, 0E32, 0E33, 0E40–0E46 | 0E31, 0E34–0E3A, 0E47–0E4E |
| Lao | 0E81–0EB0, 0EB2, 0EB3, 0EBD–0EC6, 0EDC–0EDF | 0EB1, 0EB4–0EBC, 0EC8–0ECE |
| Khmer | 1780–17B3, 17D7, 17DC | 17B4–17D3, 17DD |
| Burmese | 1000–102A, 103F, 1050–1055, 105A–105D, 1061, 1065, 1066, 106E–1070, 1075–1081, 108E | 102B–103E, 1056–1059, 105E–1060, 1062–1064, 1067–106D, 1071–1074, 1082–108D, 108F, 109A–109D |

In a piece with such letters, a digit or a letter is `0-9 A-Z a-z`, 00C0–1FFF, AC00–D7A3, or one of FF10–FF19, FF21–FF3A and FF41–FF5A.

### `items.jsonl`, the items

One JSON object per line, sorted by the bytes of `id`, each `id` once, all keys there and in this order:

| Key | Value |
| --- | --- |
| `id` | `<kind>:<name>`, for example `task:invite-mail`. At most 120 letters out of `A-Z a-z 0-9 . _ : ~ + / -`, and the first one behind the colon is a letter or digit. The same matter keeps its id from checkpoint to checkpoint. |
| `kind` | `goal`, `task`, `decision`, `question`, `fact`, `rule` or `lesson`. The same word as at the front of `id`. |
| `text` | One or two sentences on one line, at most 500 letters. |
| `status` | See below. |
| `who` | Who said or did it. |
| `changed_by` | The name of the agent or person who last gave the item other words (`text`, `reason`, `quote`), when that is somebody else than `who`. Otherwise `null`: the same name in both is refused. |
| `quote` | Their own words, at most 1000 letters, or `null`. |
| `valid_from` | Since when it holds, and beside a quote when that was said. A time, or only a day (`2026-01-31`). |
| `valid_to` | Until when it held, or `null`. |
| `supersedes` | Ids of items that this one takes the place of, never its own. At most 50, none twice, as in the next two lists. |
| `contradicts` | Ids of items that say something else about the same matter. A merge writes it. |
| `source` | Places where it can be looked up: a turn, an address. |
| `sure` | `said` (somebody said it), `done` (it was done and seen), `inferred` (the agent concluded it). |
| `reason` | Why, at most 500 letters. A must for `dropped`, `superseded` and `taken_back`, otherwise it may be `null`. |

**Give a reason for every decision, rule, fact and lesson, and for every task that waits.** The form lets it be `null`, because sometimes nobody said why, but a reason is wanted each time. Without it the next model can say what was decided and not why, and then it cannot tell when a decision no longer fits.

### The status

| Status | For | Meaning |
| --- | --- | --- |
| `open` | goal, task, question | It goes on. |
| `done` | goal, task, question | It is reached, finished or answered. |
| `holds` | decision, fact, rule, lesson | It is true. |
| `dropped` | all | It ended without being done, or it no longer applies. |
| `superseded` | all | Another item took its place. The reason is `By <id>.` |
| `taken_back` | all | It was wrong from the beginning. |

## How long an item stays

An item is **closed** when it is neither `open` nor `holds`.

The rules:

1. A closed item stands in the checkpoint that closes it and is gone from the next one.
2. An item that is not closed never just disappears: what stands in the first parent and is not closed there stands in the child too.
3. A new item that names an old one in `supersedes` closes it: the old one becomes `superseded`, with the reason `By <id>.`

History keeps everything.

## What happened to an item

Between a checkpoint and its first parent each item gets exactly one word, the first that fits:

| Word | When |
| --- | --- |
| taken back | It is `taken_back` now and was not before. |
| closed | It is closed now and was not before. This includes an item that is there for the first time and already closed. |
| new | It was not there before. |
| changed | It was there and any part of it differs. |
| gone | It was there and is not any more. |

## The commit

The tree is the truth. The message repeats a little of it, so that `git log` says something by itself and a graph of thousands of checkpoints does not have to open every tree:

```
Invite mails are sent

Format: checkpoint/0.1
Branch: main
Happened: 2026-01-31T09:00:00Z/2026-01-31T09:40:00Z
Recorded: 2026-01-31T09:41:00Z
Items: 2 new, 1 changed, 1 closed, 0 taken back
```

The words behind `Items` are those of [the section above](#what-happened-to-an-item), against the first parent. The message ends in one line feed. More white space at the end does not count, for a reader and for `verify`, because git and people leave some there.

The author is the agent, with the date `happened.to`. The committer is `checkpoint`, with the date `recorded`. The mail addresses end in `.invalid`, they belong to nobody. git takes `<` and `>` out of the name of the author, and some signs at its ends, so it can differ from `agent.name`. The envelope counts.

### The offset

A date of git is a moment and an offset from UTC (`1769852400 -0800` is 01:40 on January 31, 2026, eight hours behind UTC). Both dates of a checkpoint carry the same offset. A merge and a `take-back` have no draft, and keep the offset of the checkpoint they build on: that is the first parent, for a merge the branch that receives. A checkpoint from a draft takes the first of these that is there:

1. the one that `happened.to` has in the draft, where `Z` means UTC,
2. the one of `recorded` in the draft,
3. that of the computer at the moment `recorded`.

The offset is a hint for readers, never the time itself: it says by which clock to show the times. A clock time in a text is most likely of the same one if this checkpoint wrote the text. Older and merged texts can have another. All times in the three files and in the message are UTC. Nothing is sorted or compared by the offset, and a checkpoint is valid with any. A reader takes it from the date of the author. One that is missing or more than 14 hours away from UTC counts as UTC. Versions 0.1.0 and 0.1.1 wrote `+0000` always, also when the draft had another offset.

With `--json`, `log`, `graph`, `show`, `diff`, `brief`, `blame`, `unread` and `find` give it as `offset`, like `"-08:00"` or `"+00:00"`, beside the times in UTC. Events do not have it.

## Reading

- An unknown field is an error, it is never silently dropped.
- A `format` with a higher number is refused with one sentence that says so, before anything else is looked at.
- Text without control characters (U+0000 to U+001F and U+007F to U+009F; only the state has line feeds and tabs), without white space around it, without halves of a surrogate pair, and without the characters that turn the direction of the text around them: U+202A to U+202E and U+2066 to U+2069. In a text of one line U+2028 and U+2029 are refused too, and the state may have them.
- White space is, here and where words are counted, U+0009 to U+000D, U+0020, U+00A0, U+1680, U+2000 to U+200A, U+2028, U+2029, U+202F, U+205F, U+3000 and U+FEFF. Some languages have another list for it.
- Other letters that nobody sees are taken, because some languages need them. A model reads them and a person does not, so whatever is made to be read (what the commands print, the text of `brief` and of `unread`) has them written out, like `<U+200F>`. `--json`, `graph` and `events` give the text as it is stored.
  - Written out is each letter that has the property `Default_Ignorable_Code_Point` in Unicode, and U+FFF9 to U+FFFB. For a language without this property, all of them together: U+00AD, U+034F, U+061C, U+115F to U+1160, U+17B4 to U+17B5, U+180B to U+180F, U+200B to U+200F, U+202A to U+202E, U+2060 to U+206F, U+3164, U+FE00 to U+FE0F, U+FEFF, U+FFA0, U+FFF0 to U+FFFB, U+1BCA0 to U+1BCA3, U+1D173 to U+1D17A and U+E0000 to U+E0FFF.
  - Never written out are U+200C, U+200D and the variation signs: U+180B to U+180D, U+180F, U+FE00 to U+FE0F and U+E0100 to U+E01EF.
  - Some stay only where they do their work: behind the black flag U+1F3F4 the three to seven tag letters and digits of a place with U+E007F at their end; U+115F and U+1160 in an old Korean syllable, for the part that it lacks; U+180E between a Mongolian letter and a last U+1820 or U+1821; one U+200B between two Khmer letters; and up to four of U+1D173 to U+1D17A at a note, those that begin something before it and those that end something behind it.

## The draft

`checkpoint save` takes one JSON object: `{"envelope": {...}, "state": "...", "items": [...]}`. [`WRITING.md`](WRITING.md) says how a model writes one.

In the envelope only `title` and `agent.name` are a must, and `lines` are wanted. `parents` and `left_out` cannot be given, `save` sets them. Times may carry any offset (`+02:00`), they are stored in UTC, and the commit keeps [one offset](#the-offset) for its readers. Default for `recorded` is now, for `happened` it is `recorded`, for `branch` it is `main`.

An item must have an `id`. A part that is left out comes from the parent's item with the same id. For a new item `text` and `who` are a must, and the defaults are: `kind` from the id, `status` `open` or `holds`, whichever fits the kind, `sure` `inferred`, `valid_from` the end of `happened`, lists empty, the rest `null`. An item that is closed without a `valid_to` gets the end of `happened`. Line breaks inside `lines`, `text`, `quote` and `reason` become spaces.

When a draft gives a known item another `quote`, or an item without a quote another `text`, and no `valid_from`, the item holds from the end of `happened` on. Another `text` beside the same quote keeps the date, because that is the date of the quote.

The status in a draft:

- `open` or `done` for a decision, fact, rule or lesson is saved as `holds`.
- `holds` for a goal, task or question is refused.
- `superseded` is refused: `save` sets it, when a new item names the old one in `supersedes`. Only a list that was copied from the parent may repeat it.

`changed_by` is worked out by `save` from `agent.name`: it changes when a draft gives a known item another `text`, `reason` or `quote`. A new item has `null`. What a draft says in this field does not count; it is allowed there so that a list can be copied.

A draft that repeats the `quote` of a known item does not change its `who`. An item that was `taken_back` in one of the last 50 checkpoints, also on a branch that was merged, stays so when a draft gives it with the same `text` and `quote`. `save` names such items. With other words it comes back; while it still stands in the parent, the draft has to give a new `status` too.

An item that was `superseded` in one of the last 50 checkpoints stays so as well, when a whole list gives it with the same `text` and `quote`, and `save` names it with the item in its place. With `--changes`, `"status": "holds"` (or `"open"`) brings it back, because that is said on purpose. Items that are `done` or `dropped` are not held back: a list that names a task as `open` opens it again.

`items` is the whole list, or with `--changes` only what is new and changed. Rule 2 holds for both: an item that a whole list forgot is kept, and `save` says how many it kept.

**Several agents on one branch save with `--changes`.** A whole list says how everything stands, also what others have changed since the list was read: their new words go back to the old ones, and what they finished is open again. The history keeps both.

## Events

One JSON object per line in the form of CloudEvents 1.0.

```json
{"specversion":"1.0","id":"<commit>:saved","source":"urn:uuid:<store id>","type":"checkpoint.saved","subject":"<commit>","time":"2026-01-31T09:41:00Z","datacontenttype":"application/json","data":{"checkpoint":"<commit>","branch":"main","title":"Invite mails are sent","happened":{"from":"2026-01-31T09:00:00Z","to":"2026-01-31T09:40:00Z"},"recorded":"2026-01-31T09:41:00Z","counts":{"new":2,"changed":1,"closed":1,"taken_back":0},"lines":["done: Send the invite mails."]}}
```

| Type | When | `id` |
| --- | --- | --- |
| `checkpoint.saved` | A commit that is not a merge. | `<commit>:saved` |
| `checkpoint.merged` | A commit with several parents. | `<commit>:merged` |
| `memory.taken_back` | One for each item taken back, after the event of its commit. `data.item` names it. | `<commit>:taken_back:<item>` |
| `branch.started` | A branch was made. `data.checkpoint` is where it starts. | a uuid |
| `handover.made` | A brief was made for somebody. `data.for` names them. | a uuid |

`lines` are those of the envelope. When it has none, they are worked out from what happened to the items: at most five, each at most 100 letters. A line that the filter hits when the event is written is replaced by "A line was left out.", and such a title by "Untitled". The first three types can be built anew from the history, with the same ids. The other two exist only in the file.

## The record

A record is everything that happened in a stretch of work, row by row. It lies **beside** a checkpoint and is no part of it: a checkpoint is whole without one, and one that came from another computer has none.

It is a UTF-8 file with one JSON object per line. [`schema/record-0.1.schema.json`](../schema/record-0.1.schema.json) describes a line:

```json
{"n": 14, "time": "2026-03-02T09:52:10Z", "kind": "asked", "text": "Take 3.90.", "source": "turn-14"}
```

| Key | Value |
| --- | --- |
| `n` | A whole number from 0 on that stands once in the file. |
| `time` | When it happened. |
| `kind` | A short word in small letters. Ours are `asked` (words of a person), `said` (words of the agent), `did` (what one command was for), `told` (a message from another agent or a job) and `thought` (what the model gave out of its own thinking). Others are allowed. |
| `text` | One line without control characters, as long as it needs to be. |
| `source` | Where the row came from. May be missing. |

`checkpoint save --record <file>` takes all rows of the file and keeps them in the store as `records/<commit id>.jsonl`, readable for the owner only (the file 0600, the folder 0700). Line breaks and tabs in a text become spaces and times become UTC, as in a draft; other control characters are refused. A row that the filter hits is left out and counted. `left_out` in the envelope does not count these rows, because they are not in the checkpoint. When a row does not keep the form, nothing is saved.

A `thought` holds only what the model gave out. Many models give out no thinking, or only a summary of it, and nobody can write down what a model does not give out. A record without such rows does not say that nothing was thought, and one with them does not say that this was all.

A checkpoint without a record is no fault. A file in `records/` that belongs to no checkpoint is one, and `verify` names it: a `save` that was ended before its branch moved leaves one behind, and it can be deleted.

## The reader

`reader.json` says what a person has read, and how far an agent may be ahead of them. `checkpoint seen` and `checkpoint bitrate` write it, readable for the owner only (0600): first into `reader.json.lock`, which only one program can make, and then it is renamed. A program that was killed can leave the lock behind, and `verify` names it.

```json
{"format": "checkpoint-reader/0.1", "ahead": 15, "speed": 200, "seen": ["e33c00e5a2bbfc99ae21ceaf16eaba33146cba5d"]}
```

| Key | Value |
| --- | --- |
| `format` | `"checkpoint-reader/0.1"` |
| `ahead` | How many minutes of reading may be unread, a whole number from 0 on. `null` when a limit was taken out, missing when there never was one. |
| `speed` | How many words the person reads in a minute, from 1 on. Missing means 238. |
| `seen` | Commit ids. Read are these checkpoints and everything before them, on whichever branch. Everything else is unread. |

There is one reader for a store and one list for all branches: what was read on one branch is read on the other after a merge, and what was not is unread there. Without the file nothing was read and there is no limit. The first limit puts the newest checkpoint of every branch into `seen`, so that it counts from then on.

The minutes are the words that `checkpoint unread` prints, counted as [above](#what-a-word-is), divided by `speed` and rounded up. For a record the words of each `text` count. An agent has to wait when the minutes are more than `ahead`.

A file that cannot be read, has an unknown field, or names a commit that the store does not have is an error. It never means that nothing is unread.

## The servers

`checkpoint remote add` writes `servers/<name>.json`, readable for the owner only (0600). A name has 1 to 40 small letters, digits and `-`.

```json
{"format": "checkpoint-remote/0.1", "address": "https://checkpoints.example/api/v1/project/tea-shop/checkpoints", "key_file": "/home/ingrid/.keys/tea-shop", "file": "1311041"}
```

`key_file` is the path of the key and never the key. `file` is the number (inode) that the file system gave to this file. When it is another one, the store is a copy, and the server is not used until it is added again.

Where a line of a server ended at the last look stands in `refs/remotes/<name>/own/<line>` or `refs/remotes/<name>/shared/<line>`, with a `+` for each `/` of the line and a `=` and the small letter for each capital: `Mail/main` is `=mail+main`. So two lines never have one file, also where the disk does not tell capitals apart. These refs lead to whole checkpoints, and they are no branches: `log`, `graph` and `verify` go by the branches. How a store and a server talk stands in [`SERVER.md`](SERVER.md).

## The owner's rules

```json
{"rules": [{"name": "client", "words": ["Blue Heron"], "patterns": ["project-\\d{4}"]}]}
```

`words` match whole words without regard to case, and a space in them also matches `-`, `_` or a line break. Chinese, Japanese, Thai, Lao, Khmer, Burmese and Korean letters match wherever they stand, with or without a space, so a short word of them also matches inside a longer one. Other endings need a word or a pattern of their own: `Heron` does not match `Herons`. `patterns` are JavaScript regular expressions, also without regard to case.
