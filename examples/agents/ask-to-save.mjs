// A stop hook for Claude Code, and by their docs for Codex CLI and GitHub Copilot CLI: docs/AGENTS.md says how to use it.
// An agent stops after each answer. When 30 minutes have gone by since its first stop, or since the last time it was
// asked, this asks it to save and lets it go on once. It reads what the agent's program says on stdin, and answers with JSON.
// Where there is no store it asks nothing.
import { closeSync, existsSync, lstatSync, lutimesSync, openSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

const MINUTES = 30;
const input = JSON.parse(readFileSync(0, 'utf8'));
const session = String(input.session_id ?? input.sessionId ?? 'none').replace(/[^\w-]/g, '');
// The folder in which the agent is at work, and not the one in which this hook happens to run.
const here = resolve(input.cwd ?? '.');

/** The store that `checkpoint` finds from there: in this folder or in one above it. */
function findStore() {
  if (process.env.CHECKPOINT_STORE) return resolve(here, process.env.CHECKPOINT_STORE);
  for (let dir = here; ; dir = dirname(dir)) {
    const store = join(dir, '.checkpoint');
    if (existsSync(join(store, 'store.json')) || dirname(dir) === dir) return store;
  }
}
const store = findStore();

function isTime() {
  // It goes on because it was asked just now. To ask again would never end.
  if (input.stop_hook_active || !existsSync(join(store, 'store.json'))) return false;
  // An empty file for each session. Its time says when the agent was asked last.
  const mark = join(tmpdir(), `checkpoint-asked-${session}`);
  const about = lstatSync(mark, { throwIfNoEntry: false });
  if (!about) {
    try {
      closeSync(openSync(mark, 'wx', 0o600));
    } catch (error) {
      // Another hook was faster.
      if (error.code !== 'EEXIST') throw error;
    }
    return false;
  }
  // Others can write in this folder too. What is not an empty file of ours is not touched.
  if (!about.isFile() || about.size > 0 || (process.getuid && about.uid !== process.getuid())) return false;
  if (Date.now() - about.mtimeMs < MINUTES * 60_000) return false;
  lutimesSync(mark, new Date(), new Date());
  return true;
}

/** Names the draft after the session, because two of them can be at work in one project. */
function question() {
  const name = `draft-${session.slice(0, 60)}.json`;
  const draft = store === join(here, '.checkpoint') ? `.checkpoint/${name}` : `'${join(store, name).replaceAll("'", "'\\''")}'`;
  // The form stands here too: an agent that has not read its instructions, or lost them when its chat was shortened, guesses it one field after the other.
  const form = '{"envelope": {"title": "...", "agent": {"name": "..."}}, "state": "the whole picture now", "items": [{"id": "task:some-name", "text": "...", "who": "..."}]}';
  return (
    'Before you stop: save what was decided, done, learned or left open since the last checkpoint. ' +
    `Write a draft like ${form} into the file ${draft}, with only new or changed items. ` +
    'A new item needs id, text and who, a decision also a reason. ' +
    // Without these two fields the brief says that the agent concluded it.
    'A decision of a person has their name as who, their exact words as "quote", and "sure": "said". ' +
    'An ended task needs only id and "status": "done". ' +
    `Then run \`checkpoint save --changes --delete-draft ${draft}\`, which deletes the file. ` +
    'If nothing is new, save nothing. Then end.'
  );
}

console.log(JSON.stringify(isTime() ? { decision: 'block', reason: question() } : {}));
