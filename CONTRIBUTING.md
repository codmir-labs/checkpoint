# Contributing

Thank you for looking at this. A report of what went wrong is as welcome as a change.

Before you write something bigger, open an issue and say what you need it for. This library stays small: one form for a handover, in plain git.

To work on it you need Node 22 or newer and git 2.45 or newer:

```
npm ci
npm run check        # types
npm test             # everything, in some seconds
npm run test:rules   # takes one rule after another out of the source and looks whether a test notices
npm run test:orders  # every order in which two `init` can meet, from every start, in some minutes
npm run pictures     # draws the pictures of the README anew, with docs/images/draw.mjs
```

What we look for in a change:

- **A rule that can be broken has a test**, and an entry in `test/rules-matter.mjs` when it is an important one.
- **No dependency at run time.** git is called as a program with a list of arguments, never through a shell.
- **The form is a promise.** When it changes, `docs/FORMAT.md`, the schema and the example day change with it.
- Small files with one job each, plain names, and a comment only where the reason cannot be seen.
- A choice that could have gone the other way gets one line in `docs/DECISIONS.md`.
- **A record never leaves the computer.** Nothing may put its rows into a commit, an event or a message.
- Everything in tests and examples is made up: no real names, chats, addresses or keys. A test that needs something like a key puts it together at run time.

What you give is under the licence of this repository, Apache-2.0.
