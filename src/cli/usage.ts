export const USAGE = `checkpoint saves what an AI agent did, decided and learned.

  checkpoint init [folder]                make a store (default: .checkpoint)
  checkpoint save [draft.json]            save a draft from a file or stdin
      --changes                           the items are only what is new and changed
      --delete-draft                      with --changes: delete the file of the draft once it is saved
      --branch <name>                     default: the branch in the draft, or main
      --written <file>|-                  the answer of a model to the prompt of docs/WRITING.md, as it came
      --record <file>                     keep the record of the work too, only on this computer
      --no-seal                           without the seal by which verify notices a changed row
  checkpoint log [ref]                    the history of a branch
      --graph  --limit <n>                with lines, over all branches
  checkpoint show [ref]                   one checkpoint
  checkpoint find <question>              search the items and the records by their words
      --limit <n>  --branch <name>        default: 6 places, all branches
      --items | --rows                    only one of the two
  checkpoint diff <a> [b]                 item by item; with one name, against its parent
  checkpoint brief [ref]                  the text for another model
      --words <n>  --for <name>           default 8000; --for notes the handover as an event
  checkpoint due [ref]                    what has a date and is still open: what is late, then what comes
      --within <time>                     only what is late or comes within 30m, 1h, 2d or 1w
  checkpoint branch [name] [from]         start a branch, or list them
  checkpoint merge <other>                take a branch into another one
      --into <branch>                     default: main
      --take ours|theirs  --both          settle all conflicts
      --take ours:<id>|theirs:<id>        settle one, as often as needed, before the rest
      --title <text>  --state <file>      your own title and state
  checkpoint blame <item> [ref]           who brought it and who changed it
  checkpoint unread                       what you have not read yet
      --branch <name>                     default: main, also for the next two
  checkpoint seen [ref]                   say that you have read everything up to here
      --back                              also when you have read further already
  checkpoint bitrate                      how far the agent is ahead of you; code 3: it has to wait
      --ahead <minutes>|none              how far it may be; the first time, all that is there counts as read
      --speed <words>                     how many you read in a minute, default 238
  checkpoint take-back <item>             say that an item was wrong
      --reason <text>  --branch <name>    the reason is a must
  checkpoint events                       what happened, one JSON line each
      --since <id>  --follow  --rebuild
  checkpoint graph                        all checkpoints as JSON, for drawing
      --limit <n>                         only the newest ones
  checkpoint verify                       look whether the store and its records are whole
  checkpoint remote add <name> <address>  say where a server is; also: remote list, remote remove <name>
      --key-file <file>                   the file of yours that holds the key; the store keeps only its path
  checkpoint push [server]                send what the server lacks of one branch
      --branch <name>                     default: main
      --shared                            everybody in the project can read it; otherwise only you
      --dry-run                           only say how much would go where
  checkpoint fetch [server]               bring what is new there, and move no branch
      --shared                            what everybody in the project can read, also for pull
  checkpoint pull [server]                fetch, and move your branch when nothing is lost by it
      --branch <name>                     default: main
  checkpoint read claude-code <file>      read a chat file; stores nothing
      --from <bookmark>                   JSON, or a file with it
      --no-reports                        only how many reports there are, not their texts

  --store <folder>   the store; otherwise CHECKPOINT_STORE, or .checkpoint here or above
  --agent <name>     who merges or takes back, and who wrote what --written reads
  --json             data instead of text
  --version          the version of this program

A ref is a branch, an id, the beginning of an id, or one of these with ~1 behind it.
home:main is the line main as the server home had it at the last fetch; home:shared:main the shared one.
A time stands by the clock of its checkpoint, with the offset from UTC.
In --json, graph and events all times are UTC.
`;
