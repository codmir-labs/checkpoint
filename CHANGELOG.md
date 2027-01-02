# Changelog

## 0.1.17 (not on npm yet)

**A state with a very long word, such as a picture of 9 MB as base64, can be saved.** Until now `save` ended with "Maximum call stack size exceeded". The form of the checkpoints and the files of a store stay as they are.

- The look for passwords and keys takes less time with very long words: for one word of 63 MB about 5 seconds and no longer 21. It finds the same as before.
- A pattern of your own in `rules.json` can still end `save` at such a word when it holds something like `\S{20,}`. Write `\S{20}\S*`: it finds the same.
- When a checkpoint is saved and its record could not be kept, its event is written all the same. What is lacking is named, also when it is both.
- When git could not write a commit or move a branch because of a fault, the sentence now ends in "Nothing was saved."
- `init` has a sentence for a disk with a fault.
- The patterns in `schema/keys-0.1.json` are written in another way and find the same. A server that copied them needs to do nothing.

## 0.1.16 (not on npm yet)

**`pull` brings your own line first, and nothing that others put into a shared place can keep it away any more, as far as we know.** The form of the checkpoints and the files of a store stay as they are.

- `pull` moves your branch as soon as its own line is here, and only then asks for the lines of others. When a stop or a fault ends it behind that, the last sentence says what came and what did not. For programs: `pull` then throws `PulledInPart`, which has what came as `pulled`.
- With a slow connection your line comes too when somebody else's long texts stand beside it. A text that is not here whole after a minute is asked for once more alone, and after that one comes after the other. Until now it ended the call before a line had moved, each time.
- The lines of others fill at most 64 MB of `events.jsonl`, and the line that `pull` is called for has room until 320 MB. Until now others could use up all 256 MB, and then no shared line came any more.
- When the list of a server is too long for one call, `pull` looks for its own line first below the part that was read. Among the lines that the store knows, those with the name of a branch here come first.
- `fetch` with 1,000 lines that each go on by one takes 4 seconds and no longer 20.
- The patterns in `rules.json` now share one clock, so `verify` with rules of your own is fast again. 0.1.15 said that it could take up to three times as long. With very many different texts it was 18 times.
- All texts of a command together get a minute for these patterns, and more the longer the texts are. Then the command ends and names the rule that took the most. `CHECKPOINT_RULES_MINUTES` gives them more.
- `verify` says how many rules `rules.json` has, because a store from somebody else brings theirs. `save` says when the rules took out more than is left. With `--json` that is `rules_file` and `rules`, and `mostly_left_out` at `save`.
- When the disk is full or a file cannot be written, each command says what is saved and what is not. What git had begun to write goes away, so the next call has room.
- The event `memory.taken_back` no longer has a `title`. The event of its checkpoint stands before it and has it. Does a program of yours read `title` there? Take it from that event.
- The small server in `examples/server` counts the shares in bytes and no longer in letters. One person can push 100,000 times into each place, and the next push is refused with `too-many-pushes`. A server of your own needs no such limit, and `push` has a sentence for it.

## 0.1.15 (not on npm yet)

**A store that somebody else made can no longer start a program of its own, and no rule in it runs without an end.** If you open stores from other people, take this version. The form of the checkpoints and the files of a store stay as they are.

- git is started by its full name, and only from folders of your `PATH` that have a full name. Until now an empty place or a `.` in `PATH` was enough, and a program named `git` in the store ran instead of yours. On Windows that could happen with any `PATH`, as far as we know; we have not tried it there.
- A pattern in `rules.json` can try so many ways that it never ends. It now gets 3 seconds for a text, and a second more for each 200,000 letters. Then the command ends and names the rule. `verify` names it once and looks at the rest without the rules. A pattern that repeats something, like `project-\d+`, costs a little time for each text: with such rules `verify` can take up to three times as long. `project-\d{4}` costs nothing more.
- Small files no longer end Node or fill the memory. `events.jsonl` may have 2 million lines and a record 10 million. JSON in a store may be 64 million letters long and 100 steps deep, and what is more counts as no JSON. A commit of more than 600 MB is not read, and `verify` names it.
- A store is refused when a folder in `worktrees/` leads git to another repository.
- The signs from U+007F to U+009F, which some terminals obey, no longer reach the screen from the name of a branch or from an event. With `--json` they are written as `\u009b`.
- The setting `i18n.logOutputEncoding` of a store no longer changes what is read. With it `verify` found faults in a store in good order.
- When git keeps a list of all commits, as after `git gc`, `log` and `seen` no longer pass over a commit that is gone: they stop and name it. `log --limit` can stop too when the gap lies just behind what it shows. `verify` knew of it before.
- `events --rebuild` goes by the branches and by the lines of the servers. A tag on something else no longer stops it.
- An item that is no item, or JSON that is far too deep, is called that, and no longer "Something went wrong inside checkpoint".
- A store can have 60,000 branches, and `verify` is more than twice as fast with very many different items.

## 0.1.14 (not on npm yet)

**A folder that nobody may look into no longer ends `verify`, and `push` no longer needs more memory the longer the history is.** The form of the checkpoints and the files of a store stay as they are.

- `verify` names a folder in the store that it may not look into, because an old lock file can lie in it, goes on with the rest and ends with 1. A folder that git reads keeps the store from being opened at all, as before. One that goes away while `verify` looks is no fault.
- When `records` or a record in it may not be read, `show` and `verify` say so and name it. Until now `show` said "Something went wrong inside checkpoint".
- Before it sends, `push` looks at each checkpoint, and it now has one of them in memory at a time. Until now it had 50, and with 50 very long ones Node ran out of memory. 100 checkpoints of nearly 64 MB each now take about 1 GB.

## 0.1.13 (not on npm yet)

**Too much from one person in a shared place no longer ends `fetch` for everybody.** Until now it ended without moving one line, at each later call too, when a place had more than 10,000 lines or 200,000 rows, or when 2 GB of answers came that nobody can use. The form of the checkpoints and the files of a store stay as they are.

- With more than 10,000 lines `fetch` goes on with those that the store knows, says how many others there are, and ends with 1. `pull --branch <line>` brings one of them. `fetch --json` has their number as `not_looked_at`, which is mostly 0.
- When the list is longer than one call reads, the lines in the part that was read come. For what stands below, `fetch` goes from a checkpoint to its parents without the list. A line that needs thousands of checkpoints from there stays away, and is named with the reason.
- After 2 GB the lines that are whole by then move, and the others are named. The line that `pull` is called for comes first, then those that the store knows, then the ones that need the least.
- For programs: in these three cases `fetchFrom` and `pull` no longer throw. The lines that stayed away are `refused` with a `problem`.
- Two `fetch` at once in one store no longer make `events.jsonl` longer than 256 MB together.
- The small server in `examples/server` lets one person make 1,000 lines in the shared place and refuses the next one with `too-many-lines`. A server of your own needs no such limit, and `push` has a sentence for it.
- It also gives each person a share of the shared place, 20,000 checkpoints and 50 MB, so that nobody fills it alone. Whoever has used theirs up reads on and moves lines, and `push` says what to do. The answer is `place-full` with a new field `yours`, which no server has to send. A new line is refused before the list of all lines gets too long to be read.
- When a limit of one call kept a line away, `fetch` says at its end that `checkpoint pull <server> --branch <line>` lets that line go first. `fetch --json` has `late` beside such a line.

## 0.1.12 (not on npm yet)

**A store that somebody else made no longer holds up a command in any way that we know, and `verify` goes on behind what is broken.** The form of the checkpoints and the files of a store stay as they are.

- A store with a section `fsck` or `mailmap` in its `config` is refused, like one with hooks or an include. With these git read a file that the store names, and `verify` could print words of it. So is one whose `config` names a `refStorage` other than `files`, with which newer versions of git look for the branches elsewhere, or a `worktree`, in which git then reads a file. A comment in the `config` counts for nothing. `init` writes none of this. Did you write such a section yourself? Take it out.
- A named pipe, a socket or a device is refused at the top of a store, whatever its name, and in the folders that git reads, and so is a link in the folders of `objects/`. git no longer opens a file that is named like a commit, and waits a second for a lock and not for ever. Until now some commands never ended.
- One commit that cannot be read no longer hides all others: `verify` names it and looks at the rest, also when git has a list of all commits, as after `git gc`. Until now it said "The history cannot be read", or blamed the next checkpoint. That one is no longer blamed for a file that its parent lacks either.
- No file of a checkpoint may have more than 64 MB. A larger one is named and not read, and `save` does not write one. Nor are more than 64 MB of them read at once, so many long ones take time and no longer all the memory. Where `brief`, `find` or `blame` would have to keep more than 256 MB, or `log` would read more than 512 MB of messages, a sentence says so.
- A folder as `events.jsonl`, a file as `records`, a lock file that is a link to itself, and a record of more than 512 MB are named in one sentence. Until now `verify` or `show` said "Something went wrong inside checkpoint". Rules that cannot be read no longer keep `verify` from looking at the rest.
- What is saved is in UTF-8, also when the `config` of the store asks git for other letters. Until now `verify` found fault with such a checkpoint.
- Of several `init` at the same moment one could leave a folder `init.new.…` in the store. It did no harm, and it no longer stays.

**For whoever writes a server.**

- The server of `examples/server` lets a refusal arrive. A program that closes the line after each request and was still sending a large push often saw a broken line in place of the `404` or `403`. `checkpoint` itself always got it. Whoever copied the server copies `server.mjs` anew.
- [`docs/SERVER.md`](docs/SERVER.md) decides what it left open, each time as `examples/server` and `checkpoint` did it already: among others a field or a parameter that is there twice, other methods, what looks random, and the line `Items:` when the text of the parent was taken out. It says how to refuse a program that is still sending, and how large a state can get.
- The same server refuses a push whose letters get more than 4 million when they are written out for the look for keys. Such a push held up everybody else several times as long as any other. Ordinary text stays below that.
- Two more made-up pushes in [`examples/cases/`](examples/cases/README.md) try how far before a key the word for it counts.

**Smaller things.**

- The README says first which git it needs, and its steps work from any folder. It has a part for an agent that sets Checkpoint up, and one for your own program.
- `init` says when a folder above has a store already, and makes the new one all the same. With `--json` it is `store_above`.
- An item with an unknown kind is refused with the seven kinds by name.
- [`docs/COMMANDS.md`](docs/COMMANDS.md#how-an-item-ends) says what each of the six words of `status` means.
- `save` says when an item has a quote and no `sure`, because it then stands as concluded by the agent. With `--json` it is `quoted_as_inferred`.
- "There is no file at this place" names the file.
- With Qwen Code and Gemini CLI the project need not be the root of a git repository any more. The stop hook in [`docs/AGENTS.md`](docs/AGENTS.md) goes by the folder that each of them names, and asks git only where none is named. Copy the command anew if your project lies below the root, or in no repository. It follows their documents and their source, and nobody has tried it in the agents yet.
- The page says that Gemini CLI does not run the start hook again when it shortens a chat, so the brief does not come back there.
- [`SECURITY.md`](SECURITY.md#other-accounts-of-your-computer) says that `verify` says nothing of a copy by `git clone --bare`, and how to close one.

**A server that means harm gets less far.**

- It cannot fill `events.jsonl` without an end. Behind 512 MB `events`, `events --rebuild`, `verify` and every later `fetch` failed, also after the server was taken away. Now a `fetch` makes the file no longer than 256 MB. A line with so many events that there is no room for them stays where it was and is named, and the others come, those that need the least room first. A file that is too long or nearly full is named with the way out.
- It cannot put a sentence on your screen, where an agent reads it too, as the name of a line. Such a name is cut after 20 letters with its blanks written out, and at most 20 lines are named, below a sentence that says whose names these are. `--json` has all.
- Thousands of lines on one long history no longer hold up a `fetch` for many minutes, in which Ctrl-C did nothing either. It is heard now between any two texts. One single text of nearly 5 MB can still take up to half a minute.
- `fetch` and `pull` say every 30 seconds how far they are and that Ctrl-C is safe, also without a terminal, and not with `--json`. A program that gives `during` to `fetchFrom` or `pull` hears one more kind of news, `list`, for each piece of the list.
- A `fetch` on a disk that just became read-only says so. Until now it could end with "Something went wrong".

## 0.1.11 (not on npm yet)

**The stop hook is no longer silent where it should ask.** Whoever uses it copies `ask-to-save.mjs` anew. The form of the checkpoints and the files of a store stay as they are.

- It asks again after the clock of the computer was set back. Until now it waited until it was that late again.
- It asks when the name of a session is very long. Two sessions whose names are in other letters than a to z no longer share one clock and one draft.
- It finds the store when the agent works in a folder that is a link to one below the project, as the commands did before.
- Where the folder for temporary files is full, closed or gone, or where it hears nothing from the agent, it says so in one line and not with a list of places in the code.
- [`docs/AGENTS.md`](docs/AGENTS.md) has a sample for Antigravity CLI. It follows the documents, and nobody has tried it yet. The page says where the command comes from, what is different below the root of a git repository, and that `droid exec` and `qwen -p` run hooks without asking. In `.claude/settings.json` the rule for the draft begins with a `/` now: by the documents of Claude Code it then holds also after Claude went into another folder. Change it in yours too.
- A file that has a second name in the folder for temporary files keeps its date.
- An empty `CHECKPOINT_STORE` counts as none for all commands. Until now `init` then made the store in the folder itself and not in `.checkpoint`, and the others did not find the one in `.checkpoint`.

**`verify` names three more things.**

- A store whose history git cuts off is no longer called whole. A copy by `git clone --depth` is one: `push` refused it, and `verify` did not see it.
- It goes on behind a checkpoint whose items somebody replaced by hand, and names both. Until now it ended there with an error.
- A named pipe in the place of a file of the store is refused. Until now every command waited for ever.

## 0.1.10 (not on npm yet)

**`verify` sees what `push` sees,** except for the size of a checkpoint: how much a server takes, only `push` asks. Until now it could call a checkpoint whole that `push` and `fetch` refuse. What `save`, `merge` and `take-back` write is not touched by this: only a commit that somebody made by hand or with another program can be named now and was not before. The form of the checkpoints and the files of a store stay as they are.

- `verify` names a commit with other mail addresses, another committer, an `encoding`, a signature, or a date that no checkpoint can have.
- `verify` names a text with bytes that are no UTF-8, and `push` gives that as the reason.
- `verify` says when `rules.json` is gone, because then nothing of your own rules is left out any more. That is no fault, so `ok` and the exit code do not change with it. `verify --json` has `rules_file`.
- A wrong name of a server is told that a name begins and ends with a letter or digit.
- `unread` leaves out a merge that only brought two computers together on one branch. Until now it was one more to read after each `pull` and `merge`, and `bitrate` counted its words.
- `blame` names the agent as the envelope does. git takes some signs out of a name, so `Bot <x> v1.` was `Bot x v1` there. When one of those envelopes does not keep the form, `blame` now names that checkpoint and gives nothing.
- [`docs/FORMAT.md`](docs/FORMAT.md) has the lengths and rules that stood only in the schema or in the code, and says which command refuses what. Where it and [`docs/DECISIONS.md`](docs/DECISIONS.md) did not agree with the code or with each other, they do now.
- [`docs/AGENTS.md`](docs/AGENTS.md) begins with one table of all agents, and has samples for Gemini CLI, Qwen Code, Droid and Devin CLI. They follow the documents of each agent, and nobody has tried them yet.
- The stop hook asks nobody whose answer was broken off in Grok Build or Antigravity. With GitHub Copilot CLI it works from a folder below the project. Claude Code gets the brief also when `memory.md` is missing. Of two stop hooks at the same moment only one asks. Whoever uses the hooks copies `ask-to-save.mjs` anew, and for Claude Code and GitHub Copilot CLI also the hooks from [`docs/AGENTS.md`](docs/AGENTS.md).

## 0.1.9 (not on npm yet)

The form of the checkpoints and the files of a store stay as they are.

- `init` refuses a folder in which a folder lies that no `init` makes, and closes the files that it takes over. In a folder that others may write in, somebody could move folders of yours to where later the checkpoints lie, and go on standing in them. Did you call `init` of an older version in such a folder? A copy is all yours: [`SECURITY.md`](SECURITY.md#other-accounts-of-your-computer) has the command.
- `verify` names what another account put into the store also when `open-on-purpose` is there, and when that piece keeps the store from being opened. Of `open-on-purpose` itself it says one line. `save` stays quiet as before.
- `examples/cases/` has 53 new cases. Each one finds a fault in a server that no case had found, or is the right neighbour of one.
- `node examples/try-server.mjs … --second-key-file <file>` tries whether your own place is closed to the key of another person.
- [`docs/COMMANDS.md`](docs/COMMANDS.md) has the exit codes, and says more exactly where the clock of a checkpoint comes from, which decides whether it tells your offset from UTC.

## 0.1.8 (not on npm yet)

**Who can open a store on your computer is looked at more closely.** The form of the checkpoints and the files of a store stay as they are. [`SECURITY.md`](SECURITY.md#other-accounts-of-your-computer) says what this does and what it does not. Call `checkpoint verify` once in each store that you have: it names one whose folder is open, and the first thing in it that another account put there. And where you closed a store with `chmod 700 .checkpoint`, as 0.1.7 said, run `chmod -R go= .checkpoint` too: somebody who was in a folder inside could go on reading there.

- `init` makes a new folder closed from its first moment on. One that was there before is closed, with the folders in it, and then looked into, and something of another account in it is refused.
- A store in the folder of another account counts as open, also when its rights are closed: `init` says so, `init --json` has it in `open_to_others`, and for a program `isOpenToOthers` does.
- `verify` says when a store is open, with the command that closes it, and when another account put something into it, at any depth. `verify --json` has `open_to_others`. `ok` and the exit code do not change with it. `save` says it at most once a day on the channel for errors, and with `--json` only in its answer. An empty file `open-on-purpose` in the store keeps both quiet.
- A link in place of one of the own files or folders of a store is refused, `objects` among them, and so are links in `refs`, `logs`, `salts`, `servers`, `objects/info` and `objects/pack`. So is a file `commondir` or `objects/info/alternates`, with which git takes texts from another folder. A link to the whole store works as before.
- `examples/server/` closes its folder, and does not work in one that others can write in or that holds something of another account. What was left half written when the computer went down is deleted by the next start, and when a text is taken out.
- The [first page](README.md) begins with the setup for Claude Code, and says what each hook does, when none asks, where a store is not found, and what we have not shown. [`docs/AGENTS.md`](docs/AGENTS.md#where-there-is-no-store) has a part on worktrees, clones and other computers.
- The start hooks of [`docs/AGENTS.md`](docs/AGENTS.md) are quiet where there is no store or no `checkpoint`. The question of the stop hook names `quote` and `sure`, so that what a person decided is saved as their words. The lines for the agent say where its draft goes when `CHECKPOINT_STORE` is set. Copy all of them anew if you use them.

**Somebody who writes a server finds the first one at the top of [`docs/SERVER.md`](docs/SERVER.md):** three doors and the own place are enough. What is for a shared place, for a page or for another program than `checkpoint` stands behind it.

- The page says what was missing: an empty place answers `200` and no `404`, whoever runs the server can read everything, `a` and `a/b` are two lines and so are `Main` and `main`, a fault of the server's own is a `503`, and how a list gets its order.
- It decides one thing that it had left open: half of a surrogate pair is a `bad-push`. `not-whole` is right only when the id does not fit either.
- `examples/cases/` has 14 new cases, for what Go, Python, a database or git refs do by themselves, and for a key that only the last step of the filter finds. A case can have a `fill`. The page names what no case tries.
- `node examples/try-server.mjs … --own` tries a server that has only the own place.
- `try-server.mjs` goes on when a server lets in a push with a `whose` that does not exist. Until now it ended there with an error of its own.
- The readme of `examples/server/` says what that server lacks.

## 0.1.7 (not on npm yet)

**A checkpoint can say until when something is promised, and hold a seal of its record.** One that does either has the form `checkpoint/0.2`. Every other one stays the same to the byte, and so does every store of 0.1.x.

**A line with one such checkpoint needs a server and readers that know 0.2.** An older server refuses the line from there on, and `pull` of 0.1.6 brings nothing of it. `save --record` seals by itself, so take `--no-seal` from the beginning as long as your server is an old one: a later one does not free the line. `push` names the checkpoint and the way around it. [`docs/SERVER.md`](docs/SERVER.md#from-version-01-to-02) says what a server has to change.

**Do not let 0.1.6 save in a store with dates.** Mostly it refuses. But when a draft names each item that has a date, and names it without, it drops the dates and says "no change". Then `verify` of 0.1.7 reports a fault, and `push` refuses the line. [`docs/DECISIONS.md`](docs/DECISIONS.md#the-form) has the way out.

- A task and a question can have a `due`: a minute, or a day that ends at midnight by its own clock, like `2026-12-31-08:00`. A day of a draft that names no clock gets that of the draft.
- `checkpoint due` lists what is late and what comes, `brief` puts it first, and `events` brings `due.passed` once for each item and date.
- `init` makes a store that only you can open on this computer. Until now others with an account on it could read the checkpoints, when the system lets them read new files. An older store: `chmod 700 .checkpoint`. When `init` cannot close the folder, it says so, and `init --json` has `open_to_others`.
- `verify` notices when a row of a sealed record was changed. The salt of the seal stays on this computer.
- `events --follow` gives no event twice after the file was built anew, and `diff` names a part of an item that is gone.
- [`docs/AGENTS.md`](docs/AGENTS.md) says how an agent saves and reads by itself, with the lines for its instructions, two hooks and a script for the stop. The hooks were tried with Claude Code only.
- The README is shorter. What it said about single commands is in [`docs/COMMANDS.md`](docs/COMMANDS.md). [`SECURITY.md`](SECURITY.md#take-a-private-text-out-again) says how to take a private text out.
- `save --changes --delete-draft draft.json` deletes the draft once it is saved, so an agent needs no right to delete files.
- For a program: `due`, `readEventsNow`, `NEWEST_FORMAT`, the option `seal` of `save`, `isOpenToOthers`, `records` in what `verify` gives, and `@codmir/checkpoint/schema-0.2`.

## 0.1.6 (not on npm yet)

The form `checkpoint/0.1`, the files of a store and the way to talk to a server stay as they are. 0.1.5 and 0.1.6 can use the same server.

**Somebody can write a server in any language from [`docs/SERVER.md`](docs/SERVER.md), and nothing that such a server lets in takes a whole place away from its readers.**

- One line that is wrong keeps only itself away. Until now one with a name like 40 digits, two of the same name, or a row without parents made `fetch` and `pull` throw the whole list away, so one push by one member could shut the shared place for everybody. Now `fetch` names the line with the reason, brings all others and ends with 1. Only a list that is wrong as a whole, or longer than a place may be, still ends the call.
- No text takes the filter longer than its length. Until now a very long word like `token:token:token:…` took time with the square of it, 180 KB some seconds, so one push could hold up a server and every `fetch`. 4 MB of such a word take less than a second now. The same keys are found as before, also in the middle of long words.
- `docs/SERVER.md` says that the lines count for the size of a list too, and `examples/server/` keeps to it. Until now one member could give the shared place so many lines that nobody could read its list any more.
- A line whose name the disk here does not take, like `aux` on Windows, stays away alone, and so does one where something else stands in the place of its file. `fetch` names it with the reason and ends with 1, and so does `pull` of this line. `pull` of another line says nothing about it. Until now the whole call ended there and did not say which name it was.
- `push` of such a line sends everything too. Then it says that this store cannot remember where the line ends there, and ends with 1. For a program that is the error `NotRemembered` with the code `STORE`, and its `pushed` says what went.
- `verify` finds each letter behind the end of a commit message that is no white space. Until now it passed over some that `push`, `log` and `graph` refuse with the words that `verify` names them.
- A number above 9007199254740991 is refused, by `save` and from a server, and `push` does not send it. So is half of a surrogate pair in the name of an author that comes from a server. Until now the program took both. A store that holds such a number already stays readable for every other command. `verify` names it, also when it is the number of a row in a record.
- When a server took a text out, only the lines that need it stay away, also when its list does not say so.
- More white space at the end of a commit message is passed over by every command. Until now `pull` and `verify` took such a checkpoint, and then `log` and `graph` refused to run. A store that has one is readable again, and you do not have to do anything.
- With a git that is too old, each command that needs git says at once which version it needs and which one is there. Until now `init` showed git's own `unknown option`.
- `docs/SERVER.md` and `docs/FORMAT.md` name every rule that the program keeps, and in which order a server looks. The list of the letters that nobody sees is there in numbers, for a language that does not know it.
- What looks like a key is a file that a program in any language can read, [`schema/keys-0.1.json`](schema/keys-0.1.json), or `@codmir/checkpoint/keys` in Node. The paper says what no pattern can.
- [`examples/server/`](examples/server/README.md) is a small server to try things with: one process, files on a disk.
- `node examples/try-server.mjs <address> --key-file <file>` sends a hundred made-up pushes, right and wrong, to your server and names each one where it answers something else than the paper wants, or lets in what `fetch` then refuses. Before that it says how much of it stays there, and it leaves a project alone that has other lines, as far as your key can see, unless you say `--also-here`. The own place of somebody else is closed to your key. Afterwards your own `fetch` from this project names one line that stays away and ends with 1 each time; `pull` works as before. The pushes are in [`examples/cases/`](examples/cases/README.md).
- For a program: in the answer of `fetchFrom`, `end` is `null` for a refused line whose end the list does not say, and `checkpoint` is not there when the line itself is wrong. `makeLook` and `branchFault` are what a server in JavaScript can look with.

## 0.1.5 (not on npm yet)

The form `checkpoint/0.1` stays as it is. A store gets a folder `servers/` when you add a server.

**What an agent saved on one computer can be there for the next one on another.** You need a server for it, and [`docs/SERVER.md`](docs/SERVER.md) says all that one has to do.

- `checkpoint remote add home <address> --key-file <file>` says where your server is. The key stays in your own file. `remote list` and `remote remove` go with it.
- `checkpoint push` sends what the server lacks of one branch. Before that it says how many checkpoints go where and who can read them there: only you, or with `--shared` everybody in the project. `--dry-run` only says it. When the line breaks, call it again, and it goes on where it was.
- `checkpoint fetch` brings what is new at the server and moves none of your branches. `home:main` is then the name of the line `main` there, for `log`, `diff`, `show`, `brief` and `merge`.
- `checkpoint pull` does the same and moves your branch when nothing is lost by it. When both sides went on, it names the command that brings them together: `checkpoint merge home:main`.
- Everything that comes in is checked like with `verify` before it is stored. A checkpoint that fails, whose answer is longer than 5 MB, or that the server cannot read itself, keeps its own line away and no other: `fetch` names it, ends with 1, and asks for it again the next time. A record never leaves your computer.
- All other commands never ask a server and never wait for one.
- When a `fetch` or a `pull` ends early, for whatever reason, what came until then is kept, from the first checkpoint on, and the next call goes on behind it. That holds for Ctrl-C too: the call says so and ends with 130. No name leads to a part of a line before the rest is there. In a program `signal` stops a call in the same way.
- When the server lets your key ask only so often, `push`, `fetch` and `pull` wait and go on by themselves. At a terminal they say for how long, and how far a long call is.
- A checkpoint of more than 4 MB does not fit into one request. Everything before it goes, and then `push` names it and a way around it. `save` says it already when it writes such a one.
- Two `fetch` at the same moment in one store write each event once. When one is killed, the next one waits for at most some seconds.
- What the store remembers of a server does not go back by a late answer, and `remote remove` leaves nothing of it behind.
- A merge of two lines with the same name has the title "Merge what others saved on main". Until now it was "Merge main into main".
- Your key does not go to a proxy when `no_proxy` is set and empty, whatever `NO_PROXY` says. The message names the one of the two that Node reads on your computer.
- A message about a server says what is the matter: a key that may only read, a computer that has no network for certain or perhaps, a server that speaks `http` where `https` was asked for, and how long a server wants to be left alone when that is longer than three minutes.
- [`docs/SERVER.md`](docs/SERVER.md) asks a server to look at the form of each checkpoint before it keeps it.
- A server whose list comes in more than 5,000 pieces is not read to its end.
- A `fetch` works also when the store remembers an end of the server that a damaged disk took away. When something of a branch of your own is missing, `fetch` and `pull` say so, name `checkpoint verify` and the way out, move no line and end with 1.
- A store with a link in place of `refs` is refused.

And beside it:

- A letter that a model reads and a person does not see is written out wherever a text is made to be read, like `<U+200F>`: at the terminal, and in the text of `brief` and `unread`. Which letters those are is taken from Unicode. The joiners and the variation signs stay, and the flags, Korean, Mongolian, Khmer and music keep what they need. [`docs/FORMAT.md`](docs/FORMAT.md) names all of them, and [`SECURITY.md`](SECURITY.md) says what still can hide something. The store and `--json` keep the text as it is, and nothing new is refused. A program that prints texts itself can do the same with `shown`.
- `blame` refused a checkpoint whose agent has a name with a mark of direction like U+200F in it, which `save` had taken.
- When several agents saved at once and one of them packed the store at that moment, another `save` could end with `git commit-tree failed: fatal: … is not a valid object`. It was rare, nothing was lost, and the same `save` again worked. Now it writes again by itself. (git's `mktree` ends well also when it could not write, so the fault showed only one step later.)
- On a Mac, when several `init` ran at the same moment, one could say that the folder is not empty where it should say that there is a store already. git puts a file with the name `ä` into its folder for a moment, and `init` took it for one of yours.
- `init` waited for ever when a named pipe lay in the folder under the name `rules.json` or `store.json`. Now it says that the folder is not empty, or that there is a store.

## 0.1.4 (not on npm yet)

The form `checkpoint/0.1` and the files of a store stay as they are.

- When `init` was killed, at whatever moment, the next `init` of the same user makes the store. You do not have to delete anything first, and it does not wait. Until now three rare cases were left in which somebody had to delete the folder by hand, and one of them said "There is a store already." when there was none.
- That also holds for what a killed `init` of the versions 0.1.1 to 0.1.3 left in the folder.
- The message that another `init` "began in this folder and did not finish" is gone, because nobody has to wait for another one any more.
- `init` says so when the disk is full. Until now it said that something went wrong inside checkpoint.
- A folder in which a file with a name like `init.lock.notes` lies is not empty any more, so `init` refuses it. A file of yours with the name `init.lock` stays too, unless it is empty or begins like the lock of an older version. `init` says at once that the folder is not empty, also when nothing else lies there. Until now it waited for five seconds.
- An `init` that is killed when the store is just made can leave a small folder `init.new.…` in it. It does no harm, and you can delete it.

## 0.1.3 (not on npm yet)

The form `checkpoint/0.1` stays as it is.

- `init` recognizes more often that an earlier `init` was killed, and goes on. It does so also when another program has the number of the killed one by now (on Linux and macOS), when the lock was only half written (then it waits up to three seconds), and when a second `init` was killed while it cleared up after the first. If it still refuses, the message names exactly the files that you can delete.
- Beside other files `init` leaves an `init.lock` that is not its own alone, and says at once that the folder is not empty. Until now it waited five seconds and spoke of an `init` that did not finish.
- One checkpoint with a title like "Format: json" stopped `log`, `graph`, `find` and `blame` for the whole store: they took the title for the version of the form. They read it now.

## 0.1.2 (not on npm yet)

The form `checkpoint/0.1` stays as it is. Version 0.1.1 reads what this one writes, and the other way round.

- The times that a person or a model reads stand by the clock of the writer, with its offset: `UTC-8`. Notes often hold local times, and UTC beside them can be another day. `brief` names the day too. When the clock is not UTC, it says that a clock time in the notes is of that clock if this checkpoint wrote the note, and that older and merged notes can have another.
- `save` keeps the offset of the times in a draft, or in the record with `--written`, in the dates of the commit. **A push gives it away**, and it says roughly where somebody lives. Times with a `Z` keep it out.
- **Also when you change nothing:** a draft without a time now writes the offset of your computer into the commit, where 0.1.1 wrote `+0000`. `TZ=UTC` keeps it out.
- A merge and a `take-back` keep the offset of the checkpoint they build on, and take nothing from the computer.
- For a program that reads the text and not `--json`: `log` and `find` show the writer's hour, with `UTC` or `UTC-8` behind it, so a script that counts words finds the next column one place further. `unread` and `blame` do the same. `show` has no seconds any more; `--json` has them, with all times in UTC and `offset` beside them.
- A brief needs more words for its first lines, so a very small `--words` can be refused now. The message names the number that is needed.
- `unread` has one word more for each checkpoint, so `bitrate` can say "wait" a little sooner.
- The README says how `diff` pairs the items of two memories.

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
