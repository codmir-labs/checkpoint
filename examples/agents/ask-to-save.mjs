// A stop hook for Claude Code, and by their documents for the other agents that docs/AGENTS.md names. That page says how to use it.
// An agent stops after each answer. When 30 minutes have gone by since its first stop, or since the last time it was
// asked, this asks it to save and lets it go on once. It reads what the agent's program says on stdin, and answers with JSON.
// Where there is no store it asks nothing.
import { createHash } from 'node:crypto';
import { closeSync, existsSync, lstatSync, lutimesSync, openSync, readFileSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

const MINUTES = 30;
const input = read();
// Grok Build says conversation_id, and Antigravity conversationId.
const session = nameOf(String(input.session_id ?? input.sessionId ?? input.conversation_id ?? input.conversationId ?? 'none'));
// The folder in which the agent is at work, and not the one in which this hook happens to run.
const named = input.cwd ?? input.workspace_roots?.[0];
const here = real(resolve(named ?? '.'));

/** What the agent's program says about the stop. */
function read() {
  try {
    const said = JSON.parse(readFileSync(0, 'utf8'));
    if (said && typeof said === 'object') return said;
  } catch {
    // It is no JSON, which is as good as nothing.
  }
  return fail('got no JSON about the stop');
}

/** One line, because an agent shows the first line of what a hook says when it fails. */
function fail(why) {
  console.error(`The stop hook of Checkpoint ${why}, so it does not ask to save.`);
  process.exit(1);
}

/** The name of the session as part of a file's name. One that is long, or has other letters, gets a number of its own, so that no two are the same. */
function nameOf(text) {
  if (/^[\w-]{1,60}$/.test(text)) return text;
  return `${text.replace(/[^\w-]/g, '').slice(0, 40)}-${createHash('sha256').update(text).digest('hex').slice(0, 16)}`;
}

/** Where a link leads, because `checkpoint` looks above that folder too. */
function real(dir) {
  try {
    return realpathSync(dir);
  } catch {
    return dir;
  }
}

/** The store that `checkpoint` finds from there: in this folder or in one above it. */
function findStore() {
  if (process.env.CHECKPOINT_STORE) return resolve(here, process.env.CHECKPOINT_STORE);
  for (let dir = here; ; dir = dirname(dir)) {
    const store = join(dir, '.checkpoint');
    if (existsSync(join(store, 'store.json')) || dirname(dir) === dir) return store;
  }
}
const store = findStore();

/** Somebody broke the answer off, it ended with a fault, or only a helper of the agent stops. */
function isNoEnd() {
  if (input.conversation_id) return input.status !== 'completed';
  if (input.conversationId) return input.terminationReason !== 'NO_TOOL_CALL';
  return input.client_type === 'kimi_code_cli' && input.agent_id !== 'main';
}

/** Makes an empty file, and says whether it was this hook that made it. */
function make(file) {
  try {
    closeSync(openSync(file, 'wx', 0o600));
    return true;
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
    return false;
  }
}

function isTime() {
  // It goes on because it was asked just now. To ask again would never end.
  if (input.stop_hook_active || input.continuationActive || isNoEnd() || !existsSync(join(store, 'store.json'))) return false;
  // An empty file for each session, and one more for each question. The time of the first says when the agent was asked last.
  const mark = join(tmpdir(), `checkpoint-asked-${session}`);
  const about = lstatSync(mark, { throwIfNoEntry: false });
  if (!about) {
    make(mark);
    return false;
  }
  // Others can write in this folder too. What is not an empty file of ours is not touched, and neither is one that has a second name elsewhere.
  if (!about.isFile() || about.size > 0 || about.nlink > 1 || (process.getuid && about.uid !== process.getuid())) return false;
  const age = Date.now() - about.mtimeMs;
  // The computer's clock was set back. Without a new start it would ask nothing until it is that late again.
  if (age < -60_000) lutimesSync(mark, new Date(), new Date());
  if (age < MINUTES * 60_000) return false;
  // Two hooks can read the same time at the same moment. Only the one that makes the file for this time asks.
  const isFirst = make(`${mark}.${about.mtimeMs}`);
  lutimesSync(mark, new Date(), new Date());
  return isFirst;
}

/**
 * Names the draft after the session, because two of them can be at work in one project. The short path only where the
 * agent's program named the folder: otherwise nobody knows where its shell stands.
 */
function question() {
  const name = `draft-${session}.json`;
  const draft = named && store === join(here, '.checkpoint') ? `.checkpoint/${name}` : `'${join(store, name).replaceAll("'", "'\\''")}'`;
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

/** Each program has its own words for "go on once". */
function answer() {
  if (!isTime()) return {};
  if (input.conversation_id) return { followup_message: question() };
  if (input.client_type === 'kimi_code_cli') return { hookSpecificOutput: { permissionDecision: 'deny', permissionDecisionReason: question() } };
  return { decision: input.conversationId ? 'continue' : 'block', reason: question() };
}
try {
  console.log(JSON.stringify(answer()));
} catch (error) {
  if (!error.code) throw error;
  // The folder is full, closed or gone.
  fail(`cannot keep its clock in ${tmpdir()} (${error.code})`);
}
