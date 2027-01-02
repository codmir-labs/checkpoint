# The form, versions 0.1 and 0.2

This page says what a checkpoint is made of, so that another program can read and write one without our code. The machine-readable half is [`schema/checkpoint-0.2.schema.json`](../schema/checkpoint-0.2.schema.json) for [both versions](#the-two-versions), [`schema/checkpoint-0.1.schema.json`](../schema/checkpoint-0.1.schema.json) for the first one alone, and [`schema/draft-0.1.schema.json`](../schema/draft-0.1.schema.json) for a draft. Where a rule cannot be said in a schema, it stands here.

## The two versions

A checkpoint has the form `checkpoint/0.2` when one of its items has a [`due`](#a-date) or its envelope has a [`record`](#the-seal), and `checkpoint/0.1` when nothing in it has either. Any other pairing is an error in both directions, because one content has one form. All else is the same in both. So a checkpoint without a date and without a seal is, to the byte, what version 0.1.0 of the program writes, with the same id.

The number is chosen anew for each checkpoint. After the last date is gone, the next one is `checkpoint/0.1` again.

A program that knows only 0.1 says of a newer one that a newer Checkpoint is needed. It still lists it with `log` and `graph`, and it opens every checkpoint of the form 0.1 beside it.

## The store

A store is a bare git repository of its own. A branch of memory is a git branch (`refs/heads/<name>`), the first one is `main`. A checkpoint is a commit. A merge is a commit with two parents.

Five files and three folders lie beside the git data. They are not part of any commit and do not travel with a `git push` or a clone:

| File | What it is |
| --- | --- |
| `store.json` | `{"format": "checkpoint-store/0.1", "id": "<uuid>"}`. The id names the store in events. |
| `rules.json` | The owner's rules for what may stand nowhere. Private, therefore never in a commit. |
| `events.jsonl` | The events, one per line. |
| `reader.json` | How far a person has read, and how far an agent may be ahead: see [The reader](#the-reader). Not there until somebody says so. |
| `.gitignore` | `*`, so that a code repository around the store does not see it. |
| `records/` | What happened in full, one file for a checkpoint: see [The record](#the-record). |
| `salts/` | What the seals of the records were made with, one file for each: see [The seal](#the-seal). Not there until a record is sealed. |
| `servers/` | The servers that the store talks to, one file for each: see [The servers](#the-servers). Not there until one is added. |

An empty file `open-on-purpose` is made by the owner and says that the store may be open to other accounts, so nobody has to be told. `open.said.<day>` is there when `save` has said on that day that it is open. Every program can pass over both.

For a moment there can be `events.writing`: whoever adds the events of what came from a server, builds them anew or takes a server away holds this file and gives it a new time each second. One that nobody has touched for five seconds was left by a program that was killed, and the next one takes it over. `packing`, `servers.new.<id>`, `init.new.<id>` and `events.jsonl.<id>` are there for a moment too.

## The tree of a checkpoint

Exactly three files, all UTF-8, all ending in a line feed (an empty file stays empty). They hold the **whole** memory at that moment, not only what changed.

#### The one form

One content has exactly one form, to the byte, so that `git diff` shows only real changes. `verify`, `push`, `fetch` and a server refuse every other one. The commands that only read, like `show` and `brief`, check the fields and not the bytes.

- The envelope is JSON with two spaces of indent, each entry on a line of its own, `": "` behind a key, and one line feed at the end. An empty list is `[]` and an empty object `{}`.
- An item is JSON on one line, without white space between the parts.
- The keys stand in the order of the tables below, those inside `time`, `use` and `source` too. No key is there twice.
- A letter is written as it is and never as `\uXXXX`. Only `"` and `\` have a `\` before them, and a `/` has none.
- A number is a whole one from 0 to 9007199254740991, in plain digits.
- The state has no white space around it, one line feed at its end, and no `\r`.

### `checkpoint.json`, the envelope

JSON with two spaces of indent and the keys in this order. Every key is there, but `record` only when it has something to say.

| Key | Value |
| --- | --- |
| `format` | `"checkpoint/0.1"` or `"checkpoint/0.2"`: see [the two versions](#the-two-versions). |
| `title` | One line, 1 to 100 letters. A letter is a code point of Unicode, here and in all lengths. |
| `lines` | None to five sentences of at most 150 letters each. They are for people who read about the checkpoint, for example in a chat, and never open it. A merge names here what was settled by taking one side. |
| `branch` | The branch it was made on. Its name has 1 to 100 letters, in parts between `/`, each one a letter or digit and then letters, digits, `.`, `_` and `-`. It is not `HEAD`, has no `..` and no part that ends in `.` or `.lock`, and is not 40 to 64 digits out of `0-9 a-f`. |
| `parents` | Commit ids of 40 digits, the same and in the same order as in the commit. None, one or several, none of them twice. The schema also takes ids of 64 digits, which neither `init` nor a server knows. |
| `agent` | `{name, model}`, each at most 100 letters. `model` may be `null`. |
| `session` | An id of at most 200 letters, or `null`. |
| `happened` | `{from, to}`: when the work was. `from` is not after `to`. |
| `recorded` | When it was written down. |
| `time` | `{worked_ms, waited_ms}`. What is not known is left out. |
| `use` | `{turns, input_tokens, output_tokens, cached_tokens}`. What is not known is left out. |
| `source` | `{kind, session, from, to}`: where in which chat. `kind` has at most 100 letters, the others 200. The last three may be `null`, and so may the whole. |
| `left_out` | `{keys, rules}`: how many pieces the filter took out. Counts only. |
| `record` | `{rows, seal}`, or the key is missing: see [The seal](#the-seal). |

Times are UTC and end in `Z`: `2026-01-31T09:30:00Z`, with or without three digits of milliseconds, from 1970 to 2999. The day and the time have to exist. `24:00:00` is the end of a day. It can be `24:00:00.000` too, and is the same moment as `00:00:00` of the next one.

### `state.md`, the picture now

Prose, at most 600 words (see [What a word is](#what-a-word-is)): what it is about, where it stands, what comes next, what it waits for. It is written anew each time. It is empty only when the filter took everything out. It may have line feeds and tabs, and no other control characters. Neither it nor one of the two other files is read when it has more than 64 MB.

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

One JSON object per line, sorted by the bytes of `id`, each `id` once, all keys there and in this order. Only `due` is missing when there is no date:

| Key | Value |
| --- | --- |
| `id` | `<kind>:<name>`, for example `task:invite-mail`. At most 120 letters out of `A-Z a-z 0-9 . _ : ~ + / -`, and the first one behind the colon is a letter or digit. The same matter keeps its id from checkpoint to checkpoint. |
| `kind` | `goal`, `task`, `decision`, `question`, `fact`, `rule` or `lesson`. The same word as at the front of `id`. |
| `text` | One or two sentences on one line, at most 500 letters. |
| `status` | See below. |
| `who` | Who said or did it, at most 100 letters. |
| `changed_by` | The name, at most 100 letters, of the agent or person who last gave the item other words (`text`, `reason`, `quote`), when that is somebody else than `who`. Otherwise `null`: the same name in both is refused. |
| `quote` | Their own words, at most 1000 letters, or `null`. |
| `valid_from` | Since when it holds, and beside a quote when that was said. A time, or only a day (`2026-01-31`). |
| `valid_to` | Until when it held, or `null`. |
| `due` | Until when it is promised: a day with its clock (`2026-01-31Z`, `2026-01-31-08:00`) or a minute in UTC (`2026-01-31T16:00:00Z`). Only a task or a question can have it, and it is never `null`: see [A date](#a-date). |
| `supersedes` | Ids of items that this one takes the place of, never its own. At most 50, none twice, as in the next two lists. |
| `contradicts` | Ids of items that say something else about the same matter. A merge writes it. |
| `source` | Places where it can be looked up: a turn, an address. At most 300 letters each. |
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

1. A closed item stands in the checkpoint that closes it and is gone from the next one. It stands there once more when a draft changes something in it, or when a merge takes in a side that closed it some checkpoints ago.
2. An item that is not closed never just disappears: what stands in the first parent and is not closed there stands in the child too.
3. An item that is not closed and names another one in `supersedes` for the first time closes it: that one becomes `superseded`, with the reason `By <id>.` and, when it had no `valid_to`, with the `valid_from` of the item that took its place.

`verify`, `push` and a server refuse only what breaks rule 2. `save` takes care of the other two, and another program has to do so by itself. Nobody looks whether `valid_to` comes after `valid_from`, or whether an id in `supersedes` or `contradicts` exists.

History keeps everything.

## A date

A task and a question can have a date, `due`, until which somebody promised it.

- **A minute** is over when it comes: from `16:00:00` on, what was due at `16:00` is late. It has no seconds other than `00`, and no `24:00`.
- **A day** is over at its end, at midnight by the clock that it names: `2026-01-31Z` by that of UTC, `2026-01-31-08:00` eight hours later. That is a date with a time zone as XML Schema writes it. So the item alone says when it is late, and nobody needs the history or the clock of a checkpoint for it.
- **The clock of a day has one spelling.** UTC is `Z` and never `+00:00` or `-00:00`. Every other one is a sign, two digits for the hours, a colon and two for the minutes, from `-14:00` to `+14:00`. A day without a clock is an error. The offset is a fixed one, so a clock that changes between the writing and the day moves the end by that hour.
- The same day by two clocks is two dates.
- **Late** is an item that is `open` and whose date is over. What is done, dropped, superseded or taken back is not late, and keeps its `due` as a part of what it was.
- An item keeps its `id` from checkpoint to checkpoint, so it is one item with one date, and the newest checkpoint of a line says which.
- A date can lie in the past when it is saved. Then the item is late from the beginning.

## What happened to an item

Between a checkpoint and its first parent each item in which something changed gets exactly one word, the first that fits. One that is the same gets none.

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

`Format` is the form of this message, which is the same in both versions. It is always `checkpoint/0.1`, also beside a tree of the form 0.2, so that an older program can go on listing a history in which there is one.

The words behind `Items` are those of [the section above](#what-happened-to-an-item), against the first parent. The message ends in one line feed. More white space at the end does not count, for a reader and for `verify`, because git and people leave some there.

The author is the agent, with the date `happened.to`. The committer is `checkpoint`, with the date `recorded`. The mail addresses end in `.invalid`, they belong to nobody. git takes `<` and `>` out of the name of the author, and some signs at its ends, so it can differ from `agent.name`. When nothing is left of it, the author is `agent`. The envelope counts.

`verify`, `push` and `fetch` refuse other mail addresses, another committer, an `encoding`, a signature and a date that no checkpoint can have. They do not compare the name and the dates with the envelope. [`SERVER.md`](SERVER.md#the-form-of-a-checkpoint) has the exact lines.

### The offset

A date of git is a moment and an offset from UTC (`1769852400 -0800` is 01:40 on January 31, 2026, eight hours behind UTC). Both dates of a checkpoint carry the same offset. A merge and a `take-back` have no draft, and keep the offset of the checkpoint they build on: that is the first parent, for a merge the branch that receives. A checkpoint from a draft takes the first of these that is there:

1. the one that `happened.to` has in the draft, where `Z` means UTC,
2. the one of `recorded` in the draft,
3. that of the computer at the moment `recorded`.

The offset is a hint for readers, never the time itself: it says by which clock to show the times. A clock time in a text is most likely of the same one if this checkpoint wrote the text. Older and merged texts can have another. All times in the three files and in the message are UTC, but for the days that a [`due`](#a-date) can name. Nothing is sorted or compared by the offset. Only `save` writes it to a [day](#a-date) of a draft that names no clock, and from then on the day has its own. A checkpoint is valid with any. A reader takes it from the date of the author. One that is missing or more than 14 hours away from UTC counts as UTC. Versions 0.1.0 and 0.1.1 wrote `+0000` always, also when the draft had another offset.

With `--json`, `log`, `graph`, `show`, `diff`, `brief`, `blame`, `unread` and `find` give it as `offset`, like `"-08:00"` or `"+00:00"`, beside the times in UTC. Of the events only `due.passed` has one, in the day of its `data.due`.

## Reading

- An unknown field is an error, it is never silently dropped.
- A `format` with a higher number is refused with one sentence that says so, before anything else is looked at.
- Text without control characters (U+0000 to U+001F and U+007F to U+009F; only the state has line feeds and tabs), without white space around it, without halves of a surrogate pair, and without the characters that turn the direction of the text around them: U+202A to U+202E and U+2066 to U+2069. In a text of one line U+2028 and U+2029 are refused too, and the state may have them.
- White space is, here and where words are counted, U+0009 to U+000D, U+0020, U+00A0, U+1680, U+2000 to U+200A, U+2028, U+2029, U+202F, U+205F, U+3000 and U+FEFF. Some languages have another list for it.
- Other letters that nobody sees are taken, because some languages need them. A model reads them and a person does not, so whatever is made to be read (what the commands print, the text of `brief` and of `unread`) has them written out, like `<U+200F>`. `--json`, `graph` and `events` give the text as it is stored.
  - Written out is each letter that has the property `Default_Ignorable_Code_Point` in Unicode, and U+FFF9 to U+FFFB. For a language without this property, all of them together: U+00AD, U+034F, U+061C, U+115F to U+1160, U+17B4 to U+17B5, U+180B to U+180F, U+200B to U+200F, U+202A to U+202E, U+2060 to U+206F, U+3164, U+FE00 to U+FE0F, U+FEFF, U+FFA0, U+FFF0 to U+FFFB, U+1BCA0 to U+1BCA3, U+1D173 to U+1D17A and U+E0000 to U+E0FFF.
  - Never written out are U+200C, U+200D and the variation signs: U+180B to U+180D, U+180F, U+FE00 to U+FE0F and U+E0100 to U+E01EF.
  - Some stay only where they do their work: behind the black flag U+1F3F4 the three to seven tag letters and digits of a place with U+E007F at their end; U+115F and U+1160 in an old Korean syllable, for the part that it lacks; U+180E between a Mongolian letter and a U+1820 or U+1821; one U+200B between two Khmer letters; and up to four of U+1D173 to U+1D17A at a note, those that begin something before it and those that end something behind it.

## The draft

`checkpoint save` takes one JSON object: `{"envelope": {...}, "state": "...", "items": [...]}`. [`WRITING.md`](WRITING.md) says how a model writes one.

All three are a must, and `state` is not blank. In the envelope only `title` and `agent.name` are a must, and `lines` are wanted. `happened` needs both its parts, and `source` all four. `parents`, `left_out` and `record` cannot be given, `save` sets them. `format` may stand there and does not count. Times may carry any offset (`+02:00`), they are stored in UTC (`24:00` as `00:00` of the next day), and the commit keeps [one offset](#the-offset) for its readers. Default for `recorded` is now, for `happened` it is `recorded`, for `branch` it is `main`.

An item must have an `id`. A part that is left out comes from the parent's item with the same id. For a new item `text` and `who` are a must, and `due` is a minute with any offset, which is stored in UTC, or a day. A day can name its clock, in the form in which it is stored. One that names none gets the clock of the draft, which is [the offset](#the-offset) of its commit. Only when the item has that same day already, it keeps it with its clock, so somebody far away who carries it on changes nothing. `due` is not there when the draft does not name it, and `null` takes away the one that a known item has. The other defaults are: `kind` from the id, `status` `open` or `holds`, whichever fits the kind, `sure` `inferred`, `valid_from` the end of `happened`, lists empty, the rest `null`. An item that is closed without a `valid_to` gets the end of `happened`. One that is opened again loses its `valid_to` and its `reason`, unless the draft gives them. In `title`, `lines`, `text`, `quote` and `reason` each run of white space, line breaks too, becomes one space, and what stands at the ends goes.

When a draft gives a known item another `quote`, or an item without a quote another `text`, and no `valid_from`, the item holds from the end of `happened` on. Another `text` beside the same quote keeps the date, because that is the date of the quote. An item that ends before this checkpoint keeps its beginning.

The status in a draft:

- `open` or `done` for a decision, fact, rule or lesson is saved as `holds`.
- `holds` for a goal, task or question is refused.
- `superseded` is refused: `save` sets it, when a new item names the old one in `supersedes`. Only a list that was copied from the parent may repeat it.

`changed_by` is worked out by `save` from `agent.name`: it changes when a draft gives a known item another `text`, `reason` or `quote`. A new item has `null`. What a draft says in this field does not count; it is allowed there so that a list can be copied.

A draft that repeats the `quote` of a known item does not change its `who`. An item that was `taken_back` in one of the last 50 checkpoints, also on a branch that was merged, stays so when a draft gives it with the same `text` and `quote`. `save` names such items. With other words it comes back; while it still stands in the parent, the draft has to give a new `status` too.

An item that was `superseded` in one of the last 50 checkpoints stays so as well, when a whole list gives it with the same `text` and `quote`, and `save` names it with the item in its place. With `--changes`, `"status": "holds"` (or `"open"`) brings it back, because that is said on purpose. Without a `status` it stays closed there too. Items that are `done` or `dropped` are not held back: a list that names a task as `open` opens it again.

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
| `memory.taken_back` | One for each item taken back, after the event of its commit. `data.item` names it. It has no `title`: the event of its commit has it. Until version 0.1.15 it was here too. | `<commit>:taken_back:<item>` |
| `due.passed` | The date of an open item is over. `data.item` and `data.due` name them. | `due:<item>:<due>` |
| `branch.started` | A branch was made. `data.checkpoint` is where it starts. | a uuid |
| `handover.made` | A brief was made for somebody. `data.for` names them. | a uuid |

For `checkpoint.saved` and `checkpoint.merged`, `lines` are those of the envelope; the one above had this line. When it has none, they are worked out from what happened to the items: at most five, each at most 100 letters. The other types have one or two lines of their own. A line that the filter hits when the event is written is replaced by "A line was left out.", and such a title by "Untitled". The first four types can be built anew from the history, with the same ids. The other two exist only in the file.

### When a date passes

`due.passed` comes once for each item and date, whoever looks and how often. It follows from the history alone:

- A checkpoint **speaks for its branch** from its `recorded` on, until the `recorded` of the next one that is built on it on the same `branch`, or of a merge that took it in as another parent than the first. When nothing of that is there, it still does. Only branches of the store itself count, and not the lines of a server.
- A merge into a branch does not end the one that this branch started from: whoever brings a side up to date says nothing for main. The branches that it started from are those whose names come before its own on the way over the first parents.
- A checkpoint can lie in the history without its branch being here, or being that far, for example when only a side was pulled. So one that no next one of its branch follows and that is not the end of that branch here is ended by the first checkpoint that is built on it.
- A date has passed when it is over and an open item had it in a checkpoint that spoke for its branch at that moment. So what was saved in time as done or moved brings no event, and what was done too late does, also when nobody looked until then.
- When the date was over already as the checkpoint was saved, it passes with that checkpoint.
- `time` is the moment at which the date was over, or `recorded` when that is later. A `recorded` that lies in the future, because a clock was wrong, stands there as it is, and such an event is told early. `data` is about the checkpoint that spoke then, with all counts 0. When there are several, the first moment counts.
- A date that is moved is another date, with an event of its own. One that is moved back to a date that has passed already brings none.

**Whoever acts on the event looks at the item first**, at its `status`, its `due` and its `valid_to`. The event tells what was saved at that moment, and not what was done. Work that ended in time and was saved after the date still brings one, and `valid_to` then says when it ended. So does work that somebody finished on another computer, whose checkpoint was taken in only after the date.

The event is written when somebody looks: `checkpoint events` does it before it prints, and with `--follow` every 15 seconds. Who may not write in the store gets the other events, and a sentence on the way for errors. So in the file it can stand behind younger ones, and `time` says when it was. When the file is built anew it keeps its place, and one that is in the old file and not in the history, for example because a clock was wrong, stays.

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
| `kind` | A short word: at most 30 letters out of `a-z 0-9 _ -`, a small letter first. Ours are `asked` (words of a person), `said` (words of the agent), `did` (what one command was for), `told` (a message from another agent or a job) and `thought` (what the model gave out of its own thinking). Others are allowed. |
| `text` | One line without control characters, as long as it needs to be. |
| `source` | Where the row came from, at most 300 letters. May be missing. |

`checkpoint save --record <file>` takes all rows of the file and keeps them in the store as `records/<commit id>.jsonl`, readable for the owner only (the file 0600, the folder 0700). Each run of white space in a text becomes one space, and times become UTC, as in a draft; other control characters are refused. A row that the filter hits is left out and counted, and so are two that give a hit only together. `left_out` in the envelope does not count these rows, because they are not in the checkpoint. When a row does not keep the form, nothing is saved.

A `thought` holds only what the model gave out. Many models give out no thinking, or only a summary of it, and nobody can write down what a model does not give out. A record without such rows does not say that nothing was thought, and one with them does not say that this was all.

A checkpoint without a record is no fault. A file in `records/` that belongs to no checkpoint is one: a `save` that was ended before its branch moved leaves one behind, and it can be deleted. `verify` names it when it is older than a minute, and a half-written `.part` after an hour.

### The seal

A record can be changed later, and the checkpoint would still name its rows as the place where everything comes from. So `save --record` puts a seal into the envelope:

```json
"record": {
  "rows": 14,
  "seal": "48168fa99cb7e014e77dbf4af79fc5b2a50caac8e820883ea7326f88bc713ac9"
}
```

- `rows` is how many rows `records/<commit id>.jsonl` had when it was saved, without those that the filter left out.
- `seal` is the HMAC-SHA256 of the bytes of these rows, each with its line feed, in small hexadecimal digits. The key is the **salt**: 32 random bytes, new for each record.
- The salt lies in `salts/<commit id>`, as 64 hexadecimal digits and a line feed, for the owner only (the file 0600, the folder 0700). It is in no commit, no event and no message, like the record itself.

Whoever has only the checkpoint learns that there was a record and how many rows it had. Without the salt nobody can try out what stood in it.

Only the first `rows` lines count. More lines behind them are no change, so a record can be continued. `verify` says for each checkpoint one of these:

| Word | When | A fault |
| --- | --- | --- |
| whole | The rows are those that were sealed. | no |
| changed | They are not: a letter, a row or their order is another one, or there are fewer. | yes |
| not on this computer | There is no record here, as on every other computer than the one that saved it. | no |
| cannot be told | The record is here, and its salt is not or cannot be read. | yes |
| without a seal | The checkpoint has no `record`: it was saved without one, with `--no-seal`, or by a version that knew none. | no |

A seal says that the rows are still the same. It does not say that they were right. And it is about the copy in the store: the file that was given to `save` can change without a word.

## The reader

`reader.json` says what a person has read, and how far an agent may be ahead of them. `checkpoint seen` and `checkpoint bitrate` write it, readable for the owner only (0600): first into `reader.json.lock`, which only one program can make, and then it is renamed. A program that was killed can leave the lock behind, and `verify` names it after a minute.

```json
{"format": "checkpoint-reader/0.1", "ahead": 15, "speed": 200, "seen": ["e33c00e5a2bbfc99ae21ceaf16eaba33146cba5d"]}
```

| Key | Value |
| --- | --- |
| `format` | `"checkpoint-reader/0.1"` |
| `ahead` | How many minutes of reading may be unread, a whole number from 0 on. `null` when a limit was taken out, missing when there never was one. |
| `speed` | How many words the person reads in a minute, from 1 on. Missing means 238. |
| `seen` | Commit ids, and a must. Read are these checkpoints and everything before them, on whichever branch. Everything else is unread. |

There is one reader for a store and one list for all branches: what was read on one branch is read on the other after a merge, and what was not is unread there. Without the file nothing was read and there is no limit. The first limit puts the newest checkpoint of every branch into `seen`, so that it counts from then on.

The minutes are the words that `checkpoint unread` prints, counted as [above](#what-a-word-is), divided by `speed` and rounded up. For a record the words of each `text` count. An agent has to wait when the minutes are more than `ahead`.

A file that cannot be read, has an unknown field, or names a commit that the store does not have is an error. It never means that nothing is unread.

## The servers

`checkpoint remote add` writes `servers/<name>.json`, readable for the owner only (0600). A name has 1 to 40 small letters, digits and `-`, and begins and ends with a letter or digit.

```json
{"format": "checkpoint-remote/0.1", "address": "https://checkpoints.example/api/v1/project/tea-shop/checkpoints", "key_file": "/home/ingrid/.keys/tea-shop", "file": "1311041"}
```

`key_file` is the path of the key and never the key. `file` is the number (inode) that the file system gave to this file. When it is another one, the store is a copy, and the server is not used until it is added again.

Where a line of a server ended at the last look stands in `refs/remotes/<name>/own/<line>` or `refs/remotes/<name>/shared/<line>`, with a `+` for each `/` of the line and a `=` and the small letter for each capital: `Mail/main` is `=mail+main`. So two lines never have one file, also where the disk does not tell capitals apart. These refs lead to whole checkpoints, and they are no branches: `log`, `graph` and `verify` go by the branches. How a store and a server talk stands in [`SERVER.md`](SERVER.md).

## The owner's rules

```json
{"rules": [{"name": "client", "words": ["Blue Heron"], "patterns": ["project-\\d{4}"]}]}
```

Each rule has a `name` and at least one entry in `words` or `patterns`, and nothing else. No file means no rules, and `verify` says that it is not there. With one that cannot be read, nothing is saved.

`words` match whole words without regard to case, and a space in them also matches `-`, `_` or a line break. Chinese, Japanese, Thai, Lao, Khmer, Burmese and Korean letters match wherever they stand, with or without a space, so a short word of them also matches inside a longer one. Other endings need a word or a pattern of their own: `Heron` does not match `Herons`. `patterns` are JavaScript regular expressions, also without regard to case.
