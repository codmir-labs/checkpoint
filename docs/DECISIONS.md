# Decisions

What could have gone another way, and why it went this way, one line each.

## The form

- The commit message repeats title, branch, both times and the counts, so that `graph` and `log` need not open a tree; the tree is the truth and `verify` compares the two.
- An `id` begins with its `kind`, so the sorted file is grouped by kind and the id says what it is.
- What is true `holds` and what is to be done is `open`: with one word for both, readers took a decision for something still to be made.
- `open` and `done` for a decision, fact, rule or lesson are saved as `holds`, because models write them and can mean nothing else; `holds` for a task is refused, because it could mean two things.
- `superseded` in a draft is refused unless the parent has it already, so that a list copied from the parent can be saved again.
- `changed_by` follows from the names alone: the form does not know who is a person and who an agent, so it also names an agent that changed the words of another agent.
- The reason `By <id>.` comes from `save`, so it does not count as other words of somebody.
- `changed_by` in a draft is allowed and does not count: refusing it would break copied lists, and believing it would let an agent wipe off its name.
- `verify` refuses a `changed_by` that is the same as `who`, so that there is one way to say "nobody else".
- `contradicts` is a field of every item, because `merge --both` needs it.
- All keys of the envelope and of an item are always there, but for [`record` and `due`](FORMAT.md#the-two-versions). The parts of `time` and `use` may be missing too, because zero is not the same as unknown.
- Times are stored in UTC, a draft may use any offset; a time without an offset is refused, because nobody knows what it means.
- The offset of the writer's clock stands in the dates of the commit and in no field: git has the place for it, the form stays as it is, and version 0.1.1 can read it.
- One checkpoint has one offset, that of the end of the work, also when a clock changed during the work or `recorded` has another one: two clocks in one line are easily mixed up.
- An offset of more than 14 hours counts as UTC, because no clock has it.
- All JSON uses `snake_case`, also what the functions give back, because it is the same data; only the options of functions are `camelCase`.
- `lines` are for people and stay out of the brief, which has the same in more detail.
- `text` has at most 500 letters, `quote` 1000, `reason` 500, a list 50 entries: without a limit an item becomes a page.
- Of a script without spaces two letters count as one word. The letters are fixed ranges and not the names of scripts in Unicode, so that a store that is valid here is valid with every version of Node.
- Control characters and characters that turn the direction of writing are refused, because the texts are printed on terminals. The marks U+200E, U+200F and U+061C, and other letters that nobody sees, are not: some languages need them, and stores have them. They are written out where a text is read, and never in the store. Which ones that are is said by Unicode (`Default_Ignorable_Code_Point`) and not by a list of ours, which would always miss one. It may differ from one version of Node to the next, because nothing that is stored depends on it. U+FFF9 to U+FFFB are added: Unicode wants them drawn, and many programs do not. What people write with stays, only where it does its work: the fillers of an old Korean syllable, U+180E before two Mongolian vowels, one U+200B between Khmer letters, which Khmer keyboards write between words, and the beams and slurs at a note. The Hangul filler U+3164 is written out, because no syllable needs it and it is a blank that hides, and so are the Khmer U+17B4 and U+17B5, whose use Unicode itself advises against, and the signs of shorthand. After a black flag only the name of a place counts as a flag, because otherwise a whole sentence could stand there unseen.
- The commit author is the agent with the time of the work, the committer is `checkpoint` with the time of the writing, so git's own two dates say the same as ours.
- `verify` looks at the head of a commit as `push` does. Until 0.1.9 it did not, and called a checkpoint whole that no server would get.
- A file of a checkpoint may have 64 MB. The form counts words, and a word can be as long as it wants, so that alone stops nobody: 560 MB took 2.6 MB in a store, and `verify`, `show`, `brief`, `unread`, `due` and `bitrate` ended with an error. Objects are read in portions of at most 64 MB, because a hundred texts just below the limit take about 1 MB in a store and took 13 GB of memory. No honest checkpoint comes near it, and a server takes 4 MB. `save` refuses more too, because nothing may be written that cannot be read. `push` reads what it looks at in the same portions and keeps one checkpoint at a time, because it has to look at all of them before the first one goes.
- `verify` lists the history by itself when `git log` stops at a commit that it cannot read. It names that one, and looks at the others. What came before it is not known, so the checkpoint behind it is not compared with it, and no record is called left over. It asks for that `log` without git's own list of commits, the commit graph: with it a commit that is gone is left out without a word, and all before it. Only for that one call, because `git fsck` finds fault with a damaged graph only when it may use it.
- A folder in the store that `verify` may not look into is a fault that it names, and then it goes on: an old lock can lie in it, and nobody can tell. A folder that git reads keeps the store from being opened at all, as before, because without it nobody knows what the history is.
- `blame` gives the name of the agent out of the envelope and not that of the author, because git takes signs out of a name.

- **What is new gets a new number, and only where it is.** A checkpoint with a `due` or a `record` is `checkpoint/0.2`, every other one stays `checkpoint/0.1` to the byte. We tried what the unchanged version 0.1.6 does with one. With the new fields under the old number it says `items[0] has an unknown field "due"`, which reads like a broken store. With the new number it says that a newer Checkpoint is needed, as the form had promised.
- **The commit message keeps `Format: checkpoint/0.1`.** With 0.2 there, `log` and `graph` of 0.1.6 refused the whole history for one new checkpoint. The message itself has not changed, so its line is right, and an older program lists everything and opens all that is old. The price is that the two numbers can differ, which the paper has to say.
- An older program cannot save beside an item with a date that it does not touch: it refuses, and says that it does not know `due`. One case is left, and nobody can mend it from here: when 0.1.6 changes every item that has a date in the same draft, it writes them all without, and says "no change". The dates are in the history. But the message of that checkpoint counts no change where 0.1.7 sees one, so `verify` names it as a fault and `push` refuses the line from there on. What helps is a new line from the last good checkpoint, and what came after it saved there again: `checkpoint branch mended <id>`, `checkpoint save --changes --branch mended`, `checkpoint push --branch mended`. Who wants to keep the name `main` can move it there, when no agent is at work: `git -C .checkpoint branch -f main mended`. We tried both.
- A number that is too high for what is in the checkpoint is refused like one that is too low, so that one content has one form and one id.
- The new keys are missing when there is nothing to say, and not `null` like the others: a key with `null` would change the bytes and the id of every old checkpoint.
- The schema of 0.1 stays a file of its own and never changes. That of 0.2 describes both, so a server needs only one.

## Dates

- Only a task and a question have a `due`. A goal is reached through its tasks, and what is true is not due.
- **A day names the clock by which it ends**, `2026-12-31-08:00`, as a date with a time zone in XML Schema does. Without it a reader would need the clock of the checkpoint that gave the date, and every program and server would have to look for that one in the history. With the clock of the newest checkpoint the end would jump by hours when somebody far away only changed a word.
- A draft may leave the clock out, because people and models say "Friday". Then it is that of the draft. When the item has that day already it stays as it is: a list that is copied far away is no new promise. With its clock it is said on purpose.
- The clock of UTC is `Z` and nothing else, and an item never holds a day alone. Two spellings of one date would be two dates, two events and two ids.
- `due` shows a day with its clock when that is another one than that of the computer, because it counts from now for whoever sits there. `brief`, `show` and the others compare with the clock of the checkpoint, by which they show every time: their text is the same on every computer.
- Two people with other clocks who give an item the same day on two branches have a conflict in the merge. They do mean two moments.
- The offset is a fixed one, as everywhere here. Across a clock change a day ends an hour early or late. A name like `Europe/Berlin` would do better, and would say where somebody lives.
- `due` stores a minute and no seconds: nobody promises a second, and one moment written in two ways would be two dates.
- What is late always stands in `checkpoint due`, also with `--within`: whoever asks what comes in the next hour should not overlook what should have been there yesterday.
- `brief` does not say "late". Its text is the same whenever it is made, and it shows the date itself. What has a date stands behind the goals and before the rest, by its date, so what is late comes first. The price: a date far away also stands before a person's own words.
- **`due.passed` follows from the history** and not from what somebody saw at the moment. So a computer that was off, a file that is built anew and two programs at once come to the same events. The other way was to look only at what is open now: then a promise that was kept two days late would never have been late.
- Its id has the item and the date and no commit, because two branches can carry the same promise, and because a date that is moved back is no new one.
- The event of a day names the clock of that day, in `data.due`, its id and its `time`. Events do not have an offset otherwise. Without it the event would be of no use.
- **It follows what was saved, not what was done.** Whoever saves at the end of the work at ten past five has an event for what was done at a quarter to five and due at five. `valid_to` would tell, but with it an event could be right today and wrong after the next save, and somebody has acted on it by then.
- An item that is late already when it is saved brings its event at once. The other way was to say nothing, and then `due` would call something late that no event ever told.
- **A branch that a merge took in says nothing more.** Without that, each finished branch would tell of its old promises for ever. A branch that goes on alone counts, also when main has done the work since: nobody can tell from outside that it was forgotten. The other way round nothing is over: a side that takes in main to be up to date does not speak for main, or main would be late and no event would say so.
- A checkpoint whose branch is not in the store, or not that far, is over with whatever is built on it. Whoever pulls only a side has a checkpoint of main in its history that no main here goes on from, and it would be late there for ever.
- When the clock goes back, nothing is told twice, because the event is in the file. One that a clock told too early stays there, also when the file is built anew: a message that went out cannot be called back.
- After a rebuild an event of a date that was told late keeps its place behind the younger ones, and `time` says when it was. Sorted by time, it would stand before the event at which somebody reads on, and they would miss it.
- When a passed date cannot be written, `events` says so beside the events and gives all others: an agent may have no right to write in the store. It does not print the date either, because without the file nobody knows whether it was told before.
- `--follow` looks every 15 seconds and does not sleep until the next date, because clocks are set and computers sleep. It reads the history once and then only what is new.
- `checkpoint events` writes before it reads. It is the only place where a date is told, so `due`, `brief` and all others leave no trace. In a program `readEvents` only reads, and `readEventsNow` looks at the dates first.
- Of 10,000 checkpoints without a date the look takes about half a second, and longer the more dates they hold. A file that remembers how far somebody looked would save that, and would be one more thing that can be wrong.

## Saving

- A draft is `{envelope, state, items}`, the same three parts as in the store.
- An item that a whole list forgot is kept and counted, not removed: models forget, and the form says that such items stay.
- A part that a draft leaves out of a known item comes from the parent, so `{"id": "task:x", "status": "done"}` is enough.
- When two writers change the same item at the same time, the later one stands and the history has both.
- A new quote, or a new text of an item without a quote, gets the date of the new checkpoint. A new text beside the old quote keeps the date, because the brief prints the two side by side, and nobody said the old words again.
- A `valid_from` in a draft always counts, also when a whole list copied it. An item that a draft lets end before the new checkpoint keeps its beginning, because nothing begins after its own end.
- `recorded` can be given in a draft, so that old work can be brought in with its real time.
- There is no current branch in the store: each command takes a branch, default `main`, because several agents share one store.
- An item whose new form the filter drops stays as it was in the parent, because that form was clean.
- A quote stays with the one who said it, also when a draft names somebody else beside it: models mix up who said what. Somebody else needs a quote of their own.
- An item that was taken back does not come back with the same text and the same quote, because a list can be older than the taking back. `save` looks for it in the last 50 checkpoints.
- The same holds for an item that was replaced, when a whole list brings it again. With `--changes` a `status` is said on purpose and brings it back, and without one it stays replaced; for what was taken back that is not enough, because it was wrong from the beginning.
- What is done or dropped is not held back in this way: work is often opened again in the same words.

## Writing

- The schema of a draft is a file of its own that needs no other, because tools for structured output cannot follow a link into a second file; a test looks that the shared parts are the same.
- That file holds two things: the draft as `save` takes it, and `written`, the answer to our prompt. The answer has `rows`, which the form does not know, and no envelope, which code knows better than a model.
- `written` uses only plain keywords and names every field as a must, because structured output often allows no more. The limits stand in the descriptions. They are narrower than those of the form, and `save` checks only those of the form.
- The checks before saving are described and not built in: what counts as a name or a forgotten word is a guess that each program should make for itself. The example has them.

- `save --written` reads the answer strictly: it looks for the one JSON object in the text and mends nothing in it, because a mended answer could say something else. Only parts that say "nothing" may be missing, and `kind`, which stands at the front of the `id`.
- Two answers in one text are refused, because nobody can tell which one the model means. So is a row that the record does not have, because it proves nothing.
- `save --written` is always `--changes`: the prompt asks for no whole list.

## The record

- A record is a file beside the git data and not a commit: it is everything that was said, and what is in a commit travels with every push.
- `save` keeps all rows of the file and does not choose by time: a time that is a little off would lose rows without a word. Rows that were given with two checkpoints are found once.
- The rows are written before the commit and stand under its name before the branch moves, so a full disk or a bad row is noticed while nothing is saved yet, and a checkpoint that counts always has its record. A `save` that is ended in between leaves a record without a checkpoint: `verify` names it when it is older than a minute, and it can go.
- Rows that the filter left out are told by `save` and are not counted in the envelope, because the envelope is about the checkpoint and travels.
- Two rows that give a hit only together are both left out: one can say "here is the token" and the next one be the token.
- Each run of white space in a row becomes one space, as in a draft; other control characters are refused and not taken out, because a record with them was made wrongly.
- `verify` checks the form of the records and does not run the filter over them, because `find` does that with each row that it prints.
- A half-written `.part` of a `save` that was broken off is named by `verify` after an hour; before that the `save` may still be running.

- **The seal of a record has a salt.** Without one, somebody who has only the checkpoint could guess: a record of one row is often "yes", with a time that the envelope names. They would try what is likely and compare. With 32 random bytes that stay on the computer there is nothing to compare with. It costs three things: the seal can be checked only where the salt is, whoever loses the salt has lost the check, and the same draft with the same record has another id each time.
- The rows are counted in the envelope, because otherwise nobody could tell a row that was added later from one that was slipped in. So the checkpoint says how long the record was. Who does not want that takes `--no-seal`.
- `--no-seal` is also for the example day, whose ids are the same on every computer, and for whoever sends to a server that does not know `checkpoint/0.2` yet. There it has to be there from the beginning. **A line with one sealed or dated checkpoint needs a server and readers that know 0.2**, and a later `--no-seal` does not free it, because that checkpoint stays in the history.
- The seal is on by default all the same. A record that nobody can check later is a loss that nobody notices, and a server that refuses says so at once: `push` names the checkpoint and the way around it.
- Each record has a salt of its own, so two seals never say that two records are the same, and with a record its salt can go too.
- The salts lie in `salts/` and not in `records/`, where `verify` of an older version would call each of them a file that belongs to no checkpoint.
- The seal is made from the bytes as they are stored, behind the filter, and not from what the rows mean: another program can work it out without knowing our JSON.
- A record without its salt is a fault. If it were none, whoever changes a row would only have to delete the salt too.
- `verify` gives a line only to a record that was changed or cannot be told. Those that are whole, those that are not on this computer and the checkpoints without a seal are counted: a long store would otherwise print pages to say that nothing is wrong. `--json` has each one.
- A salt whose record is gone does no harm, and nobody names it.
- Record and salt are forced to the disk before the branch moves, as git does it with the commit, or a cut of the power could leave a checkpoint whose record cannot be told. It costs a `save` about 5 milliseconds.
- What stands in the place of a record or a salt and is no ordinary file is a fault. A pipe would otherwise hold up `verify` for ever.

## Finding

- Question and text are compared in the form NFKC, like in the filter, so an accent that is stored as a sign of its own does not hide a word.
- `find` goes by words (BM25) and calls no model: it works everywhere, and the same question gives the same answer.
- There is no index on the disk: 180,000 rows are searched in under a second, and an index would be a second copy of everything that was said.
- The endings are cut by the rules of Porter's paper of 1980, for English. Words of other languages are compared as they stand.
- A word with a digit stays whole, so `B-12` does not find `B-127` and `3.90` does not find `3`.
- Chinese, Japanese, Thai, Lao, Khmer and Burmese have no spaces, so each letter and each pair of neighbours is a word, in the question and in the text. `Intl.Segmenter` finds real words, but its answer differs from one version of Node to the next.
- A text that has only single letters of a longer word stands below all that have more of it, however short it is. Otherwise a short text with one letter would win against a long one with the whole word.
- A place is five rows, and the next one begins three rows later: a short answer like "yes" is only understood by the question before it.
- The limit counts places before they are laid together. Two that overlap show fewer rows than two that do not.
- Items and rows are ranked by themselves, because an item is written to say much in few words and would always win.
- An item stands with the checkpoint that gave it its last words, and not with the last one that has it. After a merge these are the words of the side that was taken.
- A question that finds nothing gives the code 0. A question without a useful word gives 1, because nothing was searched.
- A record that cannot be read does not stop the search. It is said that one is missing.

## The example with a model on your own computer

- It takes only an address on the same computer. Who wants another one has to change the code, and then knows it.
- It uses the HTTP of Node and not `fetch`: that follows no redirect, uses no proxy when it gets an agent of its own, and does not stop after five minutes.
- The state has at most 250 words there and not 450: some servers refuse a limit of several thousand letters, and a small model gains from a shorter text.
- A full list of notes counts as a fault, because nobody can tell what did not fit.
- After the second answer an item with a fault is left out, a sentence of the state with an unknown name or number too; both are better missing than wrong, and the record has the rest.
- Words of a person that no item names are accepted the second time and told, because the prompt keeps private matters out.

## Measuring

- Each question is a call of its own, so that one question does not help with the next.
- The grader gets the question, the right answer and the given one, and is not told that there were two sides.
- When one call fails or a grade cannot be read twice, nothing is printed: half a measurement looks like a whole one.
- The program that asks the model stands behind `--` with its arguments and is started without a shell, like git.
- The twelve questions about the made-up day try out the program and prove nothing, and the page says so.

## The filter

- In doubt a text counts as a key: a few harmless sentences get lost, for example a long id right beside the word "token".
- After "is" a plain word, a date or a number like B-12 is no password. After a colon less is believed.
- The id behind the word commit or request and a fingerprint like `SHA256:…` are not taken for a key, because they say what they are and open nothing. The same string beside "token" is.
- The texts of an event go through the filter again when the event is written, because a rule can be younger than the item.
- A title, the name of an agent or the reason of a `take-back` with a hit is replaced by a neutral word, and a session, a model or a source by `null`. An item with a hit in any of its texts goes as a whole. A branch name with a hit is refused, because there is no neutral name for it.
- Of the `lines` only the one with a hit goes; when they give a hit only together, all go.
- The filter runs before the form is checked, and no message repeats a value from a draft; also the messages of `JSON.parse` are not shown, because they quote.
- When `rules.json` cannot be read, nothing is saved. When it is not there, there are no rules. `verify` says so, because `init` always makes the file and the rules of the owner may be gone with it. It is no fault: a store without that file is whole.
- `rules.json` and the events are files beside the git data, not commits: the rules name what shall stand nowhere.
- Nobody is told that a store or its rules came from another computer, only that there are rules and when they take out more than they leave. A mark in the store, like the number of the file of a server, would call each copy of one's own store foreign, and a store that lacks the mark could be an older one. `save` names the file and never says "your own rules", because it cannot know.
- One clock goes round all texts of a checkpoint, of a draft or of a record, because to start one takes longer than most texts do. Only when it runs out each text gets its own, so the sentence names one rule.
- The time for all texts together grows with their length, so an honest pattern gets to the end of any history. More minutes come from `CHECKPOINT_RULES_MINUTES` and not from a file in the store: its author could write that too.

## Clocks

- Everything that a person or a model reads shows its times by the clock of the writer and names the offset, because notes often hold local times, and UTC beside them can be another day. `graph` and `events` are data and stay in UTC.
- A merge and a `take-back` keep the clock of the checkpoint they build on and do not take that of the computer: the notes were written by the first one, and a laptop then gives nothing away.
- The days beside a quote, a decision and "unchanged since" go by the same clock, because an evening in the west is the next day in UTC.
- `brief` and `show` write the day with its name, lists write `2026-03-02 09:10 UTC-8`. The seconds are only in `--json`, and in `diff`, where two times of one minute would otherwise look the same. Milliseconds are only in `--json`.
- `brief` says that a clock time in the notes is of the named clock if this checkpoint wrote the note, and that older and merged notes can have another: a memory holds notes of several writers, and from before and after a clock change, and no item keeps an offset of its own.
- With UTC it does not say so. Versions before 0.1.2 wrote UTC whatever the draft said, so there the sentence could be wrong.
- `find` shows the rows of a record by the clock of their checkpoint, because a row keeps no offset of its own.
- `diff` shows both sides by the clock of the newer checkpoint, so that two times can be compared.
- `save --written` takes the offset of the last row of the record, because the model wrote its notes from these rows. In a program `readRecord` gives the rows in UTC, and a model that gets those writes in UTC.
- `--json` has `offset` beside the times in UTC, and events do not, but for the day of a [`due.passed`](#dates): an event is made to be passed on, and an offset says roughly where somebody lives.
- `verify` does not compare the dates of a commit with the envelope: the offset is a hint, and a store with old and new checkpoints is whole. It refuses only a date that no checkpoint can have, as `push` and `fetch` do.
- The times of the example day end in `Z`, and its merges keep that, so its ids are the same on every computer.

## Merging

- A merge always makes a checkpoint, also when git could just move the branch, so that the graph shows it.
- An item that one side closed some checkpoints ago stands closed once more in the merge, so it never vanishes without a word.
- When both sides brought an item and one closed it since, that is a conflict, because only a person or a resolver can say which holds.
- When both sides gave an item the same new words, it does not matter that two names stand in `changed_by` and two times in `valid_from`: ours is taken. When neither gave new words, another `valid_from` is a statement and counts.
- What a resolver writes anew carries the name of the one who merges.
- When both sides closed the same item, or both brought it with the same words, only the moment differs: that is no conflict, ours is taken.
- Two common ancestors are merged with each other first; an item on which they disagree counts as changed on both sides.
- Without `--state` the picture is that of the side that changed; when both did, ours comes first and theirs follows.
- When the pictures of a merge do not all fit into 600 words, each branch gets the same part, also one that an earlier merge brought in, and what one does not need goes to the others. "Next", "Waits for" and "Watch out" are kept before the rest, and a text is cut behind a whole sentence. The last line names the branches that were cut, each with the checkpoint that has it whole.
- A newer picture of a branch takes the place of the one that an earlier merge brought from it.
- `--take ours:<id>` goes before `--take` for the rest. An id that is in no conflict stops the merge, because it is a slip of the pen or the conflict is another one than somebody thought.
- One matter under two ids is no conflict: to see that two texts mean the same needs a reader or a model, and a merge has neither.
- With `--both` the second copy gets the id `<id>~<branch>`, cut to 110 letters, and with `~2` behind it when that id is there already.

## Reading out

- `log` shows when the work was, because that is what a reader looks for; when it was written down stands behind it only if that was more than an hour apart. The order stays that of the parents, so the times need not fall from line to line.
- `brief` also shows facts, because the next model needs them.
- A brief has 8,000 words when nobody says otherwise: in a small trial on our own work, which we cannot show, more words gave more right answers.
- In a brief the picture is whole, and each group has a share of the words behind it: open work 28 of a hundred, decisions 24, rules 14, questions 10, facts 10, lessons 10, what ended 4. What a group does not need goes to the others in the order rules, open work, questions, decisions, facts, lessons, ended. Version 0.1.0 cut whole groups, and the trial had found that as good. That trial had a small memory only. This is what stands in the brief of a made-up memory that grows by about 30 items a day (`test/weeks.ts`), out of how many there are:

  | Day | Version | Open work | Decisions | Rules | Questions | Facts | Lessons | Ended | With a person's own words |
  | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
  | 1 | 0.1.0 | 9 of 9 | 10 of 10 | 2 of 2 | 3 of 3 | 10 of 10 | 5 of 5 | 3 of 3 | 3 of 3 |
  | | 0.1.1 | 9 | 10 | 2 | 3 | 10 | 5 | 3 | 3 |
  | 4 | 0.1.0 | 16 of 16 | 40 of 40 | 5 of 5 | 8 of 8 | 38 of 38 | 20 of 20 | 28 of 33 | 8 of 8 |
  | | 0.1.1 | 16 | 40 | 5 | 8 | 38 | 20 | 27 | 8 |
  | 7 | 0.1.0 | 21 of 21 | 70 of 70 | 9 of 9 | 12 of 12 | 37 of 67 | 0 of 35 | 0 of 66 | 13 of 13 |
  | | 0.1.1 | 21 | 70 | 9 | 12 | 15 | 14 | 6 | 13 |
  | 14 | 0.1.0 | 34 of 34 | 76 of 140 | 18 of 18 | 20 of 20 | 0 of 133 | 0 of 70 | 0 of 111 | 18 of 25 |
  | | 0.1.1 | 34 | 36 | 18 | 20 | 15 | 14 | 6 | 25 |
  | 21 | 0.1.0 | 46 of 46 | 47 of 210 | 27 of 27 | 29 of 29 | 0 of 200 | 0 of 105 | 0 of 112 | 21 of 38 |
  | | 0.1.1 | 40 | 30 | 21 | 15 | 14 | 14 | 6 | 38 |

  A decision that Osman changed on day 20 stands in the brief of day 21 now, and did not before. In a small trial on our own work, which we cannot show, a model answered as many questions right with it as with the old one, and no more of them wrong. Nobody has measured yet what it brings after some weeks.
- Within a group the goals come first, then what has a date, the soonest first, then the items with a quote, then what changed last. What ended goes by its end. When the quotes alone fill the share of a group, a fresh item without one is only named at the end.
- A group stops at its first item that does not fit, and does not look for a shorter one behind it: otherwise it would prefer what is short. Only the first item of a group may be a shorter one, so that no group is left without any.
- What fell away is named at the end by its id, with at most 4 words of a hundred. The groups take turns, because otherwise the first long one would use up all the room. `checkpoint blame <id>` is named beside it, because it is the command that shows a single item, with its words and its reason.
- For the choice in the brief it counts when the line of an item changed last along the first parents, and not its date: a decision with a new reason is fresh, whenever it was made. What came in through a merge counts from the merge on.
- The brief looks for that in the last 50 checkpoints, like for what ended. Older changes count as equally old, and then the date of the item decides. When 50 checkpoints are less than eight days, nothing is marked as unchanged.
- An open task, a fact or a lesson that nobody touched for more than seven days is marked with the day of the checkpoint since which its line is the same. Nobody looks further back than 50 checkpoints; for a line that is as old as that the mark says "since at least". The days are counted up to the end of the work and not up to today, so the same checkpoint gives the same marks; how old the checkpoint itself is stands at the top.
- Every reason stands in the brief, because a decision without its reason cannot be weighed anew.
- What ended is looked for in the last 50 checkpoints, the last one first, and is the first to go when the space runs out.
- What was superseded is named among what ended, with the id of the item that took its place: the next model should know that it was once otherwise.
- Only `brief --for <name>` writes the event `handover.made`: reading should leave no trace unless somebody asks for it.
- `memory.taken_back` comes in addition to the event of its checkpoint, and does not repeat its title: one checkpoint can take back 13,000 items, and then a long title would be most of what somebody else's line makes of `events.jsonl`.
- Events of commits have ids made from the commit, so building the file anew gives the same ids; the times and ids of branches and handovers exist only in the file.
- `diff` gives an item that is gone in its closed form, looked up between the two checkpoints. When the other checkpoint is an older one or on another branch, the item may not have ended at all: then it is only gone.
- `diff` pairs by id first. What only one side has is paired by `source`, within one kind: two branches often write down one matter from one turn under two ids. It stays a hint beside the two texts. The counts of a checkpoint do not know it, because the form says what "new" and "gone" mean there.
- `brief` on a store without a checkpoint is no fault for the command. In the library it stays an error, because there is no checkpoint that it could give.
- `take-back` works on what stands in the newest checkpoint of a branch, and adds one sentence to the state when there is room, because the state may still speak of the matter.

## How far an agent may be ahead

- The limit is in minutes of reading and not in tokens or hours, because the reader is what is scarce: a token says nothing about how long somebody needs, and an hour of work can be one line or a hundred.
- The store keeps the limit and not the call, so that every program that asks gets the same answer, and the agent that asks does not name its own number.
- Without a limit nothing waits. Whoever only wants to keep a memory should not be stopped by something they never set.
- The library only answers. It does not run the agent and could not hold it, and a stop that can be walked around would promise too much.
- The first limit takes everything that is there as read, also when somebody used `seen` before, because a limit on an old store would otherwise stop the agent at once. The command says how many checkpoints that were, and `seen <checkpoint> --back` makes what comes after one unread again, on one branch.
- `reader.json` holds one list for all branches, because a person who read something on one branch has read it, wherever it goes.
- Whoever changes `reader.json` holds a lock file for that moment, as git does it with a branch: of two changes at the same time one would otherwise be lost without a word, and a lost limit lets the agent go on.
- A pipe that is closed too early changes no answer: `checkpoint bitrate | true` still ends with 3.
- `seen` with `--back` makes unread all that the branch has beyond that checkpoint, also what came in through a merge: in doubt something is shown twice rather than never.
- A merge tells an item only when no checkpoint of its sides has the same line. That goes further than `blame`, which looks at the parents only: what a side closed some checkpoints earlier would otherwise be told twice.
- `unread` leaves out a merge without items, lines and a title of its own, and says how many there were. `bitrate` counts them as checkpoints, like `seen`, but they cost no words.
- The words are those that `unread` prints, with ids and times, because that is what the person has in front of them.
- A broken `reader.json` is an error with the code 1, and the code 3 only ever means "wait", so that a program can tell the two apart. Neither is a yes.
- When a contradiction is settled by taking one side, the merge names the items in its `lines`: such an item stands in a parent word for word, so `unread` would otherwise not say that there was a contradiction.
- An agent that saves nothing is never too far ahead: only checkpoints are counted, because nothing else is known.
- The example loop remembers what it tried as lessons and not as tasks: a task that is done is gone from the next checkpoint, and a lesson stays. A no is a decision with an id of its own, because a loop that only looks whether there is a decision would take it for a yes.
- `thought` is a kind of row and not an event. An event is made to be passed on, and no row of a record leaves the computer.

## Talking to a server

- A server is kept in `servers/<name>.json` beside the git data, and not in git's config: `openStore` trusts that config as little as possible, and git itself never talks to this server.
- The key stays in a file of the person, and the store has its path. The key is read anew for each command, so a new key needs no command. Whoever writes the key where the path or the name belongs does not see it again in a message.
- A key file that others can read is refused, and the message has the `chmod` that repairs it. On Windows Node cannot see who can read a file. There nothing is refused, and `remote add` says so with the `icacls` that closes it. This was not tried on Windows.
- `servers/<name>.json` holds the number that the file system gave to it. A store can come from another computer, and its author could name their own server and the path of your key. They cannot know that number, and a copy gets another one. The price: after a store was copied or came back from a backup, the server has to be added again.
- **Addresses of one's own network:** `https` to them is allowed, like to any other. A server in one's own house is a normal case, the person wrote the address, and no answer of a server can lead there, because no redirect is followed. `http` to them is refused: everybody in that network could read the key. A certificate of one's own is made known with `NODE_EXTRA_CA_CERTS`.
- `http` is for `localhost`, `127.0.0.1` and `[::1]` by these names only, and not for what a name server or `/etc/hosts` says about another name.
- Two switches of Node are refused where they would give the key away: `NODE_TLS_REJECT_UNAUTHORIZED=0`, and a proxy for `http` that does not leave out this computer. Through a proxy `https` stays closed, so it is allowed.
- `push` asks for the list first, each time. So it can say how many go before the first one goes, and after a cut it needs nothing but the server's own word on where it stands.
- What the store remembers of a server is only for people and for `merge`. It can be old, and nothing is decided by it. `verify` does not look at it: `fetch` did before it was stored, and a shared place can be many times as long as one's own work. `events --rebuild` names a line there that leads to no checkpoint.
- It stands in `refs/remotes/<server>/<own or shared>/<line>`, so git counts what came as used. It is written without git's lock: a git that was killed would leave the lock behind and stop every later `fetch`.
- **Events and ends are written in one turn.** Two fetches in one store would otherwise both look which events are there, and both add the rest. Only one program can make the file `events.writing`, as with the lock of `reader.json`. It is different in one thing: a `fetch` that is killed is a normal case, so a file that nobody has touched for five seconds is taken over. Whoever has the turn touches it each second, and looks before each write whether it is still their turn. The five seconds are counted by the one who waits, because the clocks of two computers can differ. The name does not end in `.lock`, because `verify` calls an old lock a fault that a person has to repair. `save` takes no turn: it adds one line, and nobody else has the event of its checkpoint.
- `events --rebuild` and `remote remove` have a turn too. So a file that is built anew never leaves out what is just coming in, and a `fetch` that is still running brings nothing back of a server that was taken away. It ends with an error then: the checkpoints it brought are in the store, but no name leads to them.
- **A remembered end does not go back by a late answer.** An end that is not built on the remembered one counts only when the server, asked once more, still names it. The other way was to keep the time at which the server moved the line beside each end. That would be a second file for each line, and a server that came out of a backup has old times too.
- Its name is `home:main`, and `home:shared:main` for the shared place. No branch can have a `:`. In the name of the file a `+` stands for the `/` of a line, because a server can have the lines `a` and `a/b` from two computers.
- **`Main` and `main`** are two lines at a server, and on many disks one file. So in the name of the file a capital is a `=` and the small letter: `=main` and `main`. It is so on every disk, because a store can be carried from one to the other, and nobody has to find out what a disk does. The other way was to refuse the second line, and then a person could not get at what is theirs. Two branches of your own with such names are git's matter, and on such a disk they stay one.
- **A merge:** the other side goes in the request of the merge. When it does not fit, it goes first on a line of its own, `main.side-<id>`. The other way was to send it on the real line and leave the end where it is. Then the new end would not come after the old one, a server could take the push for one that it has already, and the checkpoints would be there without a line that leads to them. The price is a line that stays at the server.
- The side line has the id of its last checkpoint in its name, so a push that was cut off finds it again. It does not take the name of the person's own branch, because nobody asked to send that.
- `push` looks at each checkpoint like `verify` and stops before the first one goes when the filter of today finds something, also for the own place. A rule can be younger than the checkpoint, and it says that something may stand nowhere. The history cannot be changed, so such a branch does not go any more. A new store that begins with the last picture does.
- `fetch` looks at each one in the same way, so a rule of this computer also stops what another one let through.
- **One bad checkpoint stops its own line and no other.** In the shared place anybody can send one, and otherwise nobody could bring anything from there any more. What stands before it on its line is stored, and no name leads to it until the line comes whole. Nothing is kept about the bad one, so each `fetch` asks for it again and brings the line once the server is right.
- **A line whose events have no room stops only itself too.** What counts is the bytes of its events and not the number of its checkpoints, because one checkpoint can take back 13,000 items and then has 13,000 events. Those that need the least come first, and what two lines share is counted once. The checkpoints of a line that stays are in the store all the same, so each later `fetch` goes through them again, and nothing is asked for twice. Two fetches at once count before one of them has its turn to write, so the second one looks at the size again when it has the turn, and counts anew when its events have no room any more.
- **A limit of one `fetch` keeps only those lines away that need more.** Otherwise one person in a shared place could stop everybody, with a line of 200,000 rows, with 10,000 names, or with answers that nobody can use and that are asked for each time.
- **Below the part of the list that was read, the text of a checkpoint leads on.** It names its parents, and each server has to give it. The other way was a list for one line, and each server would have to learn that. The price is that each text is asked for twice: the way goes from the end back, and to look at a checkpoint and store it, its parents have to be there. Lines take their turns, so a short one comes beside many long ones. Nobody goes after a line that fills a tenth of what one call reads, and the lines that this store does not know get only a part of the requests, or each later call would ask for thousands of texts of the same flood in vain.
- **The line that somebody waits for comes first**, and then those that this store knows. A line that never came whole is not known, so nobody gets to the front with one that is wrong. It can become so later, and then it stays known: 400 such lines with texts that nobody can use would take all of each call. So those that have a branch here come before those. Among the others the shortest comes first, counted as the longest way back to what is here. To count each checkpoint of each line once would take minutes where many lines have a history of many merges.
- **`pull` moves the branch before it asks for the lines of others.** Before, a stop or a fault in their texts left the branch where it was, although all of it was here. Events and ends are then written in two turns, each of them whole.
- **No git for each line that goes on.** To ask for each one whether it is built on its old end, and for the items before it, took 20 seconds for 1,000 lines. Now git writes down the history once, the answers are worked out here for 32 lines at a time, and the items are read once for each six requests. That takes 4 seconds.
- **Whatever ends a `fetch`, what came whole is stored first**, also below the 50 of one step. A server can let a key ask only 40 times an hour, and then a call that threw away what it had would ask for the same ones each time and never come to an end. When one request fails, the others that are on their way have two seconds to come, and nothing waits or is tried again. Ctrl-C at a terminal also stops the git that is just storing, so what it had in hand is stored once more. The second Ctrl-C ends the program at once.
- `fetch` moves no branch, and `pull` moves it only forward. It does not merge by itself: a merge can need a decision, and it makes a checkpoint in somebody's name.
- `fetch` stores up to 50 checkpoints in one pack that this program writes itself, and git checks. With `hash-object` it would be five processes for each checkpoint, and a call that was cut off could leave a half one.
- **A remembered end that is gone is forgiven, and nothing else.** Only a server that is gone or a damaged disk leaves one, and it would stop every later `fetch`. git has one switch for both, and with it git also passes over an own branch whose end is lost. So `fetch` first goes through all own branches down to their files, and says so when something is missing. An end that the server still has comes back before that look. What is missing behind an end does not: a new store and a `fetch` there bring all that the server has.
- What `fetch` brings has its events here too, with the same ids as elsewhere and this store as `source`. Otherwise whoever reads the stream would not learn what came in, and `verify` would name checkpoints without an event. One case is left: whoever starts a branch by hand at a checkpoint of a line that has not come whole yet has no event for it. `verify` says so, and `events --rebuild` adds it. `fetch` does not add events for own branches, because a `save` that is just running would then write the same one again.
- A second try comes only after a 503 and a broken line, and only once. A push is safe there, because the server promises to store the same one once. Every other answer would be the same the second time.
- A computer without a network, a name server that fails and a server with one address that no way leads to give the same codes. So "This computer has no network" is said only when it has no address except that for itself. Otherwise the sentence says that the server was not reached, and what that may be.
- A 429 is no fault: the key may go on in the next minute, so the call waits. Otherwise a new computer could not bring a long line in one call. All requests of a call wait at one gate, because the server counts them together. It ends when the server wants more than three minutes, or when nothing at all gets through after three waits: whoever sits there should then decide.
- A wait is told at a terminal, on the way for errors, one line each time, and how far a long call is every three seconds. A program that reads our output, a file and `--json` get nothing of it: such a line is no result and no fault.
- The limits of what a server may send are arguments of `push`, `fetchFrom` and `pull`, so that a test can reach them. No command and no variable changes them.
- **A checkpoint that is too large for one request** stops only what comes after it. Everything before it goes, and then the message names it with a way around: a branch before it, on which the items that nobody needs are ended. The history cannot be made smaller, because each id covers what comes before. `save`, `merge` and `take-back` say it already when they write one and the store has a server. For that they look into the store and ask nobody.
- The sentences of a server are not printed: they could hold letters that a terminal obeys, or tell somebody to do something.
- `line-moved` is told as what it is, something newer, with the next command. It ends with 1, because nothing was sent.
- Without a name the only server is meant. With several of them one has to be named, because a guess could send something to the wrong place.
- **The server in `examples/server/` is the one of the tests.** A second one that only the tests knew had let things in that the paper forbids, and nobody saw it. What a server can do wrong on purpose is a line in front of it, in `test/small-server.ts`. It uses the program's own look at a checkpoint, so it says nothing about whether the paper is enough to write one: for that stand the sentences in `test/paper.test.ts`.
- **It lets one person make 1,000 lines in the shared place.** That is a new line on each working day for four years, and ten people who do it fill the place. The list has all lines in each answer, so more would make each one long. A line stays with the person who made it, whoever moves it. The own place has no such limit: nobody else is there. Lines from before the small server wrote down who made them count for nobody.
- **It gives each person a share of the shared place**, and there too the own place has none. What counts is who brought a checkpoint first, and not whose line it is on.
  - 20,000 checkpoints are twenty on each working day for four years, and 100,000 parents are five for each of them. Ten such people fill the place.
  - 50 MB of text are a fourth of it. Each checkpoint holds the whole memory, so the bytes come to their end first: with 20 KB each, which are about 40 items that stand and a long state, it is 2,500 checkpoints, five on each working day for two years. A tenth would be less than one year. More for each one needs a server that does not hold all texts in its memory.
  - The refusal is `place-full` with `yours`, and no new code, so an older `checkpoint` says at least that there is no room.
- **A limit refuses only what makes more of it.** So a line moves to what is there also in a full place, and in one that is over a limit because the number was made smaller.
- **The list of all lines may have 2.5 MB.** 10,000 lines with the longest names take 2 MB, so the number of the lines is reached first, and this one is for whoever makes that number larger. Beside it there is room for the longest row that one push can make, which has about 42,000 parents and 1.7 MB.
- It lies outside of the package, and `makeLook` is in it, for whoever writes a server in JavaScript.
- **The cases in `examples/cases/` are files** and not only a test of ours, so that a server in any language can have them among its own tests. A key in them is cut in two, because the ids are those of the whole text and a public folder should set off nobody's alarm. What `fetch` does with each one stands in the file, and a test holds it against the real `fetch`.
- **Half of a surrogate pair is a `bad-push`.** A server finds it while it reads, before it can work out an id. The small server works out the ids first and says `not-whole` when one does not fit either. That is right too, as with every push that has two faults.
- **`try-server.mjs --own`** sends the same cases to the own place, and no others. Cases of their own for it would be a second list that nobody holds against the first.

## Reading a chat

- A turn is what a person wrote, a note is what came in by itself: a schedule, a background job, another agent. Results of tools, lines that the program marks as its own and the prompts of helpers are neither. The tokens of all of them count.
- When the signs of a line contradict each other, it is a note: too many turns of a person are the worse fault.
- A line that says where it comes from is believed. Only for older lines the beginning of the text decides, and a slash command counts as a note there.
- `notes` stands beside `use` and not in it, because the envelope of a checkpoint has no such field.
- `report_count` is always there, and `reports` is `null` with `--no-reports`: an empty list would say that there were none.
- `input_tokens` holds new input together with what was written to the cache, `cached_tokens` what was read from it.
- The bookmark also holds the time of the last line and the last message, so that a pause or a message across the bookmark is counted once.
- Reports are given as they are, without the filter, because nothing is written; `save` filters them.
- The shape of the chat lines is not documented and can change. The tests use made-up lines.

## Hooks for agents

- The stop script is an example to copy and not a command, because what the programs of the agents give to a hook can change without us. It is written for Node and not for a shell with `jq`: who has Checkpoint has Node.
- The start hooks end with 0 whatever `brief` says, because the settings of a project go to people who have no store or no Checkpoint. So a broken store is not named there. The lines send the agent to `brief`, and that names it.
- It tells when it asked last by the time of an empty file in the folder for temporary files, and does not look when the last save was. So it can ask although the agent has just saved. Then the agent has nothing new and ends.
- For Claude Code the start hook brings the lines for the agent, and not `CLAUDE.md`: that file is read only in a folder that somebody has accepted, and nothing says when it was not.
- The draft goes through a file in `.checkpoint/`, with a name of its own for each session, because `claude -p` refused a `<<'END'` with JSON in it, and because git ignores that folder.
- `save --delete-draft` is there so that nobody has to allow an agent `rm`: a rule like `Bash(rm .checkpoint/draft-*.json)` also allows other files in the same call. It deletes only a file that was a draft and is saved.

## Building

- The library checks against the published schema file itself with a small reader of its own, so code and schema cannot differ.
- The tests are compiled first, because the Node 22 of some systems cannot run TypeScript by itself.
- `init` has no lock. Everything in a new store but `store.json` is the same for everybody, so each one makes the whole store in a folder of its own inside the target (`init.new.<id>`) and puts one piece after the other into its place, where a piece that is there already stays. `store.json` comes last, and whoever puts it there has made the store. What a killed one left is found in its place, so nobody has to know whether somebody else is dead.
- Before `store.json`, each `init` moves the own folders of all others into its own, until a look finds none. A slow one then has nothing left that it could put into a made store, and begins again with a look. That also makes the thing safe where the file system has no hard links, and it replaces the pieces that an older version left half written.
- The other way was to make the store in a folder beside the target and rename it. Against it: the target can be a folder that is there already and in which somebody stands (`checkpoint init .`), it can be a mount or a link, the folder above it can be closed to us, and Windows renames no folder over another one.
- git makes its part in that own folder too, and not in the folder for temporary files: it looks at the file system before it writes `filemode`, `ignorecase` or `symlinks`, so it has to be the one on which the store will lie. We do not write that file ourselves, because we would have to follow what git does on every system.
- What git makes looks the same in an empty repository of somebody else. `init` goes on there only when our `rules.json` or an old lock of ours lies beside it, so the rules are the first piece that it puts into place.
- The locks of versions up to 0.1.3 are taken away without a look at whether their maker lives. When an `init` of an older version is at work in the same folder at the same moment, neither is protected from the other: both can say that they made the store, and an old one that was stopped and goes on later can empty the rules and the events of a store that is made by then, and change its id. That needs two versions side by side in the same milliseconds, and the old way of telling the living from the dead had been wrong four times.
- An own folder is taken away in turns for up to two seconds, each with a new look. A git whose folder was moved into it can be about to make a file there, and it comes behind the look. Node 22 by itself then only tries again to take away the folder, which is not empty, and the folder stayed in a store that nobody had killed anything in.
- An `init` that is killed when the store is just made, by itself or by another one, can leave its own folder in it. It does no harm, no command looks into it, and `init` does not touch a store that is there, so it stays until somebody deletes it.
- git never packs by itself (`gc.auto=0`), because `gc` also deletes what no branch reaches, and many writers at once are the normal case: a `save` has such objects for a moment. `save` packs with `git repack --geometric=2 -d` instead, which takes in every object and deletes only what the new pack has.
- `save` waits for the packing: a program that goes on in the background after the command has ended would surprise whoever copies or deletes the store. When it fails, nothing is said, because the checkpoint is saved and the next `save` tries again. A merge and `take-back` pack too.
- Old packs are joined only when they are about as large as what comes in. So the store never has many packs, and a large one is seldom written anew.
- git writes each checkpoint and its branch through to the disk (`core.fsync`), because git by itself does not do that for loose files, and a checkpoint that was reported as saved could be gone after the computer went down.
- git starts no other program and gets nothing from another repository when we call it: a store can come from another computer, with settings of its own. A store with a link in place of a file or a folder of its own, with hooks or an include in its config, or with a file that sends git to another folder (`commondir`, `objects/info/alternates`) is refused. [`SECURITY.md`](../SECURITY.md#a-store-from-another-computer) says where links are looked for.
- A link to the whole store is allowed, also for `init`: whoever calls the command names that way, and may keep the store on another disk. The rights that count are those of the folder behind it.
- `init` looks twice into a folder that is open: once so that a refusal leaves its rights alone, and once when it is closed, because until then others can put something in. It does not open the folder again when only the second look refuses: another `init` may have made its store there by then.
- What belongs neither to us nor to the owner of the folder is of another account. We do not compare with ourselves alone, because on a disk without rights everything has one owner, also what we make.
- That a store is open is no fault for `verify`, because the store is whole and programs go by its exit code. `save` says it on the channel for errors, once for each store and day, and with `--json` only in the answer: an agent may read both channels as one and has to get JSON. `brief` and the others stay quiet, because what they print goes to a model.
- An empty file in the store keeps `save` quiet about that, and not a flag or a variable: it is about this one store, and holds for each program that saves in it. `verify` still says in one line that the file is there, because somebody else can have made it.
- A lock file that a killed git left behind is named by `save` and `verify` and never deleted by us: git writes no name into it, so nobody can tell from outside whether its program is dead or only paused, and a paused one that goes on would write over somebody else.
- The store holds a `.gitignore` with `*`, so it does not show up in the code repository around it.
