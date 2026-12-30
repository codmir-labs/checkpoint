// Takes one rule after another out of a copy of the source and looks whether a test turns red.
// A rule that can go without a red test is not tested. Run it with `npm run test:rules`.
// `orders` names the one start of `test/orders.test.ts` that shows the rule, when the first two do not.
// `node test/rules-matter.mjs 2/3` looks at the second of three parts, so that several can run side by side, and
// `node test/rules-matter.mjs 1/1 src/git/init.ts` only at the rules of one file.
import { spawn } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const rules = [
  { rule: '(nothing taken out)', tests: ['store', 'items', 'form', 'merge', 'filter', 'brief', 'read', 'writing', 'bench', 'record', 'find', 'foreign', 'events', 'own-computer', 'lock', 'init', 'orders', 'spaceless', 'reader', 'bitrate-page', 'clock'] },
  { rule: 'A title that begins like the message is a title.', file: 'src/form/message.ts', old: '/^[^\\n]*\\n\\nFormat: (\\S+)(?:\\n|$)/.exec', now: '/^Format: (\\S+)$/m.exec', tests: ['form'] },
  { rule: 'A merge tells nothing twice.', file: 'src/unread.ts', old: "new Set(before.flatMap((text) => text.split('\\n')));\n  let fresh = items.split('\\n').filter((line) => line !== '' && !known.has(line));", now: "new Set(before[0]?.split('\\n'));\n  let fresh = items.split('\\n').filter((line) => line !== '' && !known.has(line));\n  parents = parents.slice(0, 1);", tests: ['reader'] },
  { rule: 'Nor what a side closed some checkpoints ago.', file: 'src/unread.ts', old: 'if (parents.length > 1 && fresh', now: 'if (parents.length > 9 && fresh', tests: ['reader'] },
  { rule: 'The words are those that unread prints.', file: 'src/unread.ts', old: 'words: countWords(text)', now: 'words: countWords(state)', tests: ['reader'] },
  { rule: 'Over the limit the exit code is 3.', file: 'src/cli.ts', old: 'return found.wait ? WAIT : 0;', now: 'return found.wait ? 1 : 0;', tests: ['reader'] },
  { rule: 'A broken reader.json is no yes.', file: 'src/reader.ts', old: "return refuse('is not valid JSON');", now: 'return { seen: [] };', tests: ['reader'] },
  { rule: 'Nor is one with an unknown field.', file: 'src/reader.ts', old: 'if (Object.keys(value).some((key) => !Object.hasOwn(checks, key)))', now: "for (const key of Object.keys(value)) if (!Object.hasOwn(checks, key)) delete (value as Record<string, unknown>)[key];\n  if (value === null)", tests: ['reader'] },
  { rule: 'The first limit counts from now on.', file: 'src/bitrate.ts', old: "typeof ahead === 'number' && reader.ahead === undefined;", now: "typeof ahead === 'string' && reader.ahead === undefined;", tests: ['reader'] },
  { rule: 'And only the first one.', file: 'src/bitrate.ts', old: "typeof ahead === 'number' && reader.ahead === undefined;", now: "typeof ahead === 'number';", tests: ['reader'] },
  { rule: 'seen goes back only when it is told to.', file: 'src/seen.ts', old: '} else if (read.has(id) &&', now: '} else if (!read.has(id) &&', tests: ['reader'] },
  { rule: 'How far somebody has read is for them only.', file: 'src/reader.ts', old: 'mode: 0o600', now: 'mode: 0o644', tests: ['reader'] },
  { rule: 'Of two who say something at the same moment nobody is lost.', file: 'src/reader.ts', old: 'await take(lock);', now: 'await take(`${lock}.${process.hrtime.bigint()}`);', tests: ['reader'] },
  { rule: 'A pipe that is closed too early changes no answer.', file: 'src/cli.ts', old: '(process.exitCode ?? 0)', now: '0', tests: ['reader'] },
  { rule: 'And wrong use stays wrong use.', file: 'src/cli.ts', old: "process.stderr.on('error', () => process.exit(process.exitCode ?? 1));", now: '', tests: ['reader'] },
  { rule: 'A merge says which side was taken.', file: 'src/merge.ts', old: 'lines: tellSettled(settled,', now: 'lines: tellSettled(settled.slice(99),', tests: ['reader', 'merge'] },
  { rule: 'And that line goes through the filter.', file: 'src/merge.ts', old: '.map((line) => filter.line(line, NO_LINE)),', now: '.map((line) => (filter ? line : NO_LINE)),', tests: ['merge'] },
  { rule: 'In the example loop a no is no yes.', file: 'examples/loop.mjs', old: ' && !has(`decision:not-${id}`)', now: '', tests: ['bitrate-page'] },
  { rule: 'It closes no goal of other work.', file: 'examples/loop.mjs', old: 'if (!items.some(({ id }) => id === GOAL))', now: 'if (!items)', tests: ['bitrate-page'] },
  { rule: 'And after a stop its work goes back to the last checkpoint.', file: 'examples/loop.mjs', old: '  await bringBack(store);\n', now: '', tests: ['bitrate-page'] },
  { rule: 'git gets nothing from a place that a store names.', file: 'src/git/run.ts', old: "GIT_NO_LAZY_FETCH: '1',\n    GIT_ALLOW_PROTOCOL: '',", now: '', tests: ['foreign'] },
  { rule: 'A store cannot switch on the check of signatures.', file: 'src/git/run.ts', old: "'log.showSignature=false',", now: '', tests: ['foreign'] },
  { rule: 'What was saved is on the disk.', file: 'src/git/run.ts', old: "'core.fsync=committed,loose-object,reference',", now: '', tests: ['foreign'] },
  { rule: 'A link in a store is refused.', file: 'src/git/store.ts', old: 'if (about?.isSymbolicLink())', now: 'if (about?.isFIFO())', tests: ['foreign'] },
  { rule: 'The config of a store cannot name hooks.', file: 'src/git/store.ts', old: "if (about && name.startsWith('config')", now: "if (about && name.startsWith('other')", tests: ['foreign'] },
  { rule: 'A quote stays with the one who said it.', file: 'src/items/lay.ts', old: 'item.who = old.who;', now: 'item.who ||= old.who;', tests: ['items'] },
  { rule: 'An old list does not bring back what was taken back.', file: 'src/items/lay.ts', old: "if (last.status === 'taken_back') still", now: "if (last.status === 'dropped') still", tests: ['items'] },
  { rule: 'Nor does it some checkpoints later.', file: 'src/save.ts', old: '{ ended, whole:', now: '{ ended: ended.slice(99), whole:', tests: ['items'] },
  { rule: 'A merge finds what a side brought and closed.', file: 'src/merge.ts', old: '!present.has(id) && !base.has(id)', now: '!present.has(id) && !id', tests: ['merge'] },
  { rule: 'After a merge the words of the other side are not the last ones.', file: 'src/find/items.ts', old: 'if (parents.length > 1) settle', now: 'if (parents.length > 2) settle', tests: ['find'] },
  { rule: 'The lines of an event go through the filter.', file: 'src/events.ts', old: 'filter.line(line, NO_LINE)', now: '(filter ? line : NO_LINE)', tests: ['events'] },
  { rule: 'blame prints no item that does not keep the form.', file: 'src/blame.ts', old: 'const now = shownItem(line);', now: 'const now = JSON.parse(line) as Item;', tests: ['foreign'] },
  { rule: 'The brief prints no item that does not keep the form.', file: 'src/brief.ts', old: 'shownItem(item)', now: 'item', tests: ['foreign'] },
  { rule: 'A word in a script without spaces is found inside a text.', file: 'src/filter/rules.ts', old: "first ? ''", now: "!word ? ''", tests: ['filter'] },
  { rule: 'And also when it ends inside one.', file: 'src/filter/rules.ts', old: "last ? ''", now: "!word ? ''", tests: ['filter'] },
  { rule: 'A name is found right beside such letters.', file: 'src/filter/rules.ts', old: '(?!${CLOSE})[', now: '[', tests: ['filter'] },
  { rule: 'Such letters match with and without a space between them.', file: 'src/filter/rules.ts', old: ".replace(nextToClose, '[\\\\s_-]*')", now: ".replace(nextToClose, '')", tests: ['filter'] },
  { rule: 'A sentence ends at a full stop without a space, too.', file: 'src/filter/filter.ts', old: '|[。！？]', now: '', tests: ['filter'] },
  { rule: 'What was taken back on a merged branch stays so.', file: 'src/items/ended.ts', old: '...(await walk())', now: '', tests: ['items'] },
  { rule: 'What the own line says about it counts first.', file: 'src/items/ended.ts', old: "...(await walk('--first-parent')), ", now: '', tests: ['items'] },
  { rule: 'A record without spaces is cut by its letters.', file: 'examples/own-computer/write.mjs', old: 'const more = countWords(writeRow(row));', now: 'const more = writeRow(row).split(/\\s+/).length;', tests: ['own-computer'] },
  { rule: 'The writer does not read thoughts.', file: 'examples/own-computer/write.mjs', old: "kind !== 'thought'", now: "kind !== 'thinking'", tests: ['own-computer'] },
  { rule: 'A password in a sentence is found.', file: 'src/filter/shapes.ts', old: '${forWhat}?', now: '', tests: ['filter'] },
  { rule: 'A plain word after "is" is no password.', file: 'src/filter/shapes.ts', old: '(?!${plainWord})', now: '', tests: ['filter'] },
  { rule: 'A quote under the name of another is a fault.', file: 'examples/own-computer/check.mjs', old: 'if (speakers.length > 0 &&', now: 'if (speakers.length > 99 &&', tests: ['own-computer'] },
  { rule: 'Only an address on this computer is taken.', file: 'examples/own-computer/ask.mjs', old: 'if (!isHere) throw', now: 'if (!url) throw', tests: ['own-computer'] },
  { rule: 'A redirect is not followed and saves nothing.', file: 'examples/own-computer/ask.mjs', old: "reject(new Hopeless('The address sends on", now: "resolve(send(answer.headers.location, '', body)); else if (!answer) reject(new Hopeless('The address sends on", tests: ['own-computer'] },
  { rule: 'No proxy gets the record.', file: 'examples/own-computer/ask.mjs', old: 'agent: new Agent()', now: 'agent: undefined', tests: ['own-computer'] },
  { rule: 'A piece without notes saves nothing.', file: 'examples/own-computer/write.mjs', old: 'throw new Error(`${name} has no notes after a second try: ${why}`);', now: 'return [];', tests: ['own-computer'] },
  { rule: 'A model that was stopped because of its length saves nothing.', file: 'examples/own-computer/ask.mjs', old: "choice?.finish_reason === 'length'", now: "choice?.finish_reason === 'long'", tests: ['own-computer'] },
  { rule: 'A prompt that the server cut saves nothing.', file: 'examples/own-computer/ask.mjs', old: 'usage.prompt_tokens < words', now: 'usage.prompt_tokens < 0', tests: ['own-computer'] },
  { rule: 'What fails twice is not saved.', file: 'examples/own-computer/check.mjs', old: 'itemFaults(item, answer.items.slice(0, index)).length === 0', now: 'index >= 0', tests: ['own-computer'] },
  { rule: 'Six rows stand in two pieces.', file: 'examples/own-computer/write.mjs', old: 'SHARED = 6', now: 'SHARED = 5', tests: ['own-computer'] },
  { rule: 'A record is in no commit and in no clone.', file: 'src/save.ts', old: 'state: writeState(draft.state),', now: "state: writeState([draft.state, ...(record?.rows ?? []).map(({ text }) => text)].join(' ')),", tests: ['record'] },
  { rule: 'A record is for its owner only.', file: 'src/record/files.ts', old: 'mode: 0o600', now: 'mode: 0o644', tests: ['record'] },
  { rule: 'The filter stands in front of the rows.', file: 'src/save.ts', old: 'cleanRows(filter, readRecord(options.record))', now: 'cleanRows({ hit: () => null }, readRecord(options.record))', tests: ['record'] },
  { rule: 'A record that does not keep the form saves nothing.', file: 'src/record/rows.ts', old: 'if (found) refuse(found);', now: 'if (found) return;', tests: ['record'] },
  { rule: 'A record without a checkpoint is a fault.', file: 'src/verify.ts', old: 'id === name || !ids.has(id)', now: 'id === name', tests: ['record'] },
  { rule: 'What is found goes through the filter once more.', file: 'src/find.ts', old: 'cleanRows(makeFilter(rules), rows)', now: 'cleanRows({ hit: () => null }, rows)', tests: ['find'] },
  { rule: 'Control characters never reach a terminal.', file: 'src/find.ts', old: "rows.some((row) => rowFault(row, 'A row'))", now: "rows.some((row) => rowFault(row, 'A row') === '')", tests: ['find'] },
  { rule: 'The places in a record overlap.', file: 'src/find.ts', old: 'STEP = 3', now: 'STEP = 5', tests: ['find'] },
  { rule: 'Numbers and names stay whole.', file: 'src/find/words.ts', old: 'if (/\\p{N}/u.test(piece)) return [piece];', now: '', tests: ['find'] },
  { rule: 'An item is found at its last words.', file: 'src/find/items.ts', old: 'last.set(item.id,', now: 'if (!last.has(item.id)) last.set(item.id,', tests: ['find'] },
  { rule: 'A branch moves only from where the writer saw it.', file: 'src/git/refs.ts', old: ', to, from ?? NOTHING]', now: ', to]', tests: ['store'] },
  { rule: 'A closed item is gone from the next checkpoint.', file: 'src/items/lay.ts', old: 'parent.filter((item) => !isClosed(item)).map', now: 'parent.map', tests: ['store'] },
  { rule: "The user's own git settings do not get through.", file: 'src/git/run.ts', old: "GIT_CONFIG_GLOBAL: devNull,", now: "GIT_CONFIG_GLOBAL: process.env['GIT_CONFIG_GLOBAL'] ?? devNull,", tests: ['store'] },
  { rule: 'An unknown field is an error.', file: 'src/form/schema.ts', old: 'Object.hasOwn(known, key) ? null :', now: 'Object.hasOwn(known, key) || key ? null :', tests: ['form'] },
  { rule: 'Only what is true holds.', file: 'src/items/lay.ts', old: "if (!LASTING.has(kind) && status === 'holds')", now: "if (LASTING.has(kind) && status === 'holds' && !kind)", tests: ['items'] },
  { rule: 'What is true is never open or done.', file: 'src/items/lay.ts', old: "(status === 'open' || status === 'done')) return 'holds'", now: "(status === 'open' || status === 'done')) return status", tests: ['items'] },
  { rule: 'Only save sets superseded.', file: 'src/items/lay.ts', old: "old?.status !== 'superseded'", now: "old === null", tests: ['items'] },
  { rule: 'Who changes the words of another is named.', file: 'src/items/lay.ts', old: 'old && rewords(part, old) ? agent', now: 'old && !rewords(part, old) && !old ? agent', tests: ['items'] },
  { rule: 'A draft cannot say who changed the words.', file: 'src/items/lay.ts', old: ': base.changed_by);', now: ': item.changed_by);', tests: ['items'] },
  { rule: 'The brief says that the words are not those of the person.', file: 'src/brief.ts', old: 'if (item.changed_by !== null)', now: 'if (item.changed_by === item.who)', tests: ['items'] },
  { rule: 'The lines for people go through the filter.', file: 'src/filter/filter.ts', old: "result['lines'] = lines(result['lines'])", now: "result['lines'] = result['lines'].slice() ?? lines([])", tests: ['filter'] },
  { rule: 'A draft must have a state.', file: 'schema/draft-0.1.schema.json', old: '"required": ["envelope", "state", "items"],', now: '"required": ["envelope", "items"],', tests: ['form'] },
  { rule: 'Changed on both sides in different ways is a conflict.', file: 'src/items/merge.ts', old: "const choice = resolve?.(conflict);", now: "const choice = resolve?.(conflict) ?? 'ours';", tests: ['merge'] },
  { rule: 'The filter runs before the form is checked.', file: 'src/save.ts', old: 'const clean = filter.draft(raw);', now: 'const clean = (checkDraft(raw), filter.draft(raw));', tests: ['filter'] },
  { rule: "The owner's words are taken out.", file: 'src/filter/filter.ts', old: "? 'rules' : null;", now: '? null : null;', tests: ['filter'] },
  { rule: 'The brief keeps its number of words.', file: 'src/brief.ts', old: 'words - countWords(build(', now: 'words + 20 - countWords(build(', tests: ['brief'] },
  { rule: 'How old the notes are changes nothing else in the brief.', file: 'src/brief.ts', old: 'build(kept, withState, {}, 0).text', now: 'build(kept, withState).text', tests: ['brief'] },
  { rule: 'Behind 50 checkpoints the brief says "at least".', file: 'src/brief.ts', old: 'atLeast: goesOn && ', now: 'atLeast: !goesOn && ', tests: ['brief'] },
  { rule: 'The brief says why, also for what is not closed.', file: 'src/brief.ts', old: 'if (item.reason !== null) more', now: 'if (isClosed(item) && item.reason !== null) more', tests: ['brief'] },
  { rule: 'In the brief the last change counts, not the date.', file: 'src/brief.ts', old: 'changed.get(a.id)!.step - changed.get(b.id)!.step || newestFirst', now: 'newestFirst', tests: ['brief'] },
  { rule: 'The brief says what nobody touched for a week.', file: 'src/brief.ts', old: 'UNTOUCHED_DAYS = 7', now: 'UNTOUCHED_DAYS = 700', tests: ['brief'] },
  { rule: 'No group falls out of the brief as a whole.', file: 'src/brief/choose.ts', old: 'if (index >= 0) take(group, index);', now: 'if (index >= 0 && !group) take(group, index);', tests: ['brief'] },
  { rule: 'Each group has a share of the brief.', file: 'src/brief/choose.ts', old: '((room * share) / 100)', now: '(room * share)', tests: ['brief'] },
  { rule: 'The own words of people stand first in the brief.', file: 'src/brief.ts', old: ' || Number(b.quote !== null) - Number(a.quote !== null)', now: '', tests: ['brief'] },
  { rule: 'The brief names what it left out.', file: 'src/brief.ts', old: 'nameSome(gone, Math.min', now: 'nameSome(gone.slice(9), Math.min', tests: ['brief'] },
  { rule: 'What waits is kept from the picture of each branch.', file: 'src/items/pictures.ts', old: '[...pieces.filter(({ urgent }) => urgent), ...pieces.filter(({ urgent }) => !urgent)]', now: 'pieces', tests: ['merge'] },
  { rule: 'No picture takes the room of another one.', file: 'src/items/pictures.ts', old: 'Math.floor(left / open.length)', now: 'left', tests: ['merge'] },
  { rule: 'An id that is in no conflict stops the merge.', file: 'src/merge.ts', old: 'if (strange.length > 0)', now: 'if (strange.length > 99)', tests: ['merge'] },
  { rule: 'An answer names no row that the record does not have.', file: 'src/written.ts', old: 'if (strange !== undefined)', now: 'if (strange === -1)', tests: ['writing'] },
  { rule: 'An answer that breaks off in a quote does not take for ever.', file: 'src/written.ts', old: 'if (!pass(OPEN_STRING) ||', now: "if (!pass(new RegExp(`${OPEN_STRING.source}(?=\")`, 'y')) ||", tests: ['writing'] },
  { rule: 'Two answers in one text are refused.', file: 'src/written.ts', old: 'if (found.length > 1)', now: 'if (found.length > 9)', tests: ['writing'] },
  { rule: 'What git could not write while the store was packed is written again.', file: 'src/git/objects.ts', old: 'const TRIES = 5;', now: 'const TRIES = 1;', tests: ['store'] },
  { rule: 'verify looks again before it names a fault.', file: 'src/verify.ts', old: 'tries < 2', now: 'tries < 0', tests: ['store'] },
  { rule: 'The half pack of a killed packing goes.', file: 'src/git/pack.ts', old: '    clearHalfPacks(store);\n', now: '', tests: ['store'] },
  { rule: 'That of a running one stays.', file: 'src/git/pack.ts', old: 'if (about && Date.now() - about.mtimeMs > STALE) rmSync(join(packs', now: 'if (about) rmSync(join(packs', tests: ['store'] },
  { rule: 'diff says how an item ended.', file: 'src/show.ts', old: 'ended.get(item.id) ?? item', now: 'item', tests: ['store'] },
  { rule: 'A merge that brought nothing is not read.', file: 'src/unread.ts', old: 'parents.length > 1 && [...lines', now: 'parents.length > 9 && [...lines', tests: ['reader'] },
  { rule: 'A store with many loose objects is packed.', file: 'src/git/pack.ts', old: 'LOOSE = 300', now: 'LOOSE = 30_000', tests: ['store'] },
  { rule: 'The brief looks back over 50 checkpoints.', file: 'src/brief.ts', old: 'LOOK_BACK = 50', now: 'LOOK_BACK = 20', tests: ['brief'] },
  { rule: 'The brief names what was superseded.', file: 'src/brief.ts', old: 'isClosed(item) && !holds.has', now: "isClosed(item) && item.status !== 'superseded' && !holds.has", tests: ['items'] },
  { rule: 'The brief has room for 8,000 words.', file: 'src/brief.ts', old: 'WORDS = 8000', now: 'WORDS = 1500', tests: ['brief'] },
  { rule: 'The tokens of a message count once.', file: 'src/read/claude-code.ts', old: 'tokens.set(id, larger', now: 'tokens.set(`${id} ${bookmark.byte}`, larger', tests: ['read'] },
  { rule: 'Only the kind "human" is a person.', file: 'src/read/claude-code.ts', old: "=== 'human' ? 'person' : 'note'", now: "!== 'peer' ? 'person' : 'note'", tests: ['read'] },
  { rule: 'What a schedule sends is a note.', file: 'src/read/claude-code.ts', old: 'isGiven(line.scheduledTaskId) || isGiven(line.wakeupSource) || ', now: '', tests: ['read'] },
  { rule: 'In older chats the beginning of the text tells a note.', file: 'src/read/claude-code.ts', old: "text.startsWith(begin)) ? 'note'", now: "text.startsWith(begin)) ? 'person'", tests: ['read'] },
  { rule: 'The result of a tool is neither a turn nor a note.', file: 'src/read/claude-code.ts', old: ' || isGiven(line.toolUseResult)', now: '', tests: ['read'] },
  { rule: '--no-reports leaves the texts out.', file: 'src/read/claude-code.ts', old: 'options.reports === false ? null', now: 'options.reports === null ? null', tests: ['read'] },
  { rule: 'A measurement always has the side without a text.', file: 'bench/handover.mjs', old: ", 'No text at all': null }", now: ' }', tests: ['bench'] },
  { rule: 'The grader is not told where an answer came from.', file: 'bench/handover.mjs', old: 'grading(item, given)', now: 'grading(item, `${given}\\nThe notes were a checkpoint.`)', tests: ['bench'] },
  { rule: 'An answer that is missing stops the measurement.', file: 'bench/handover.mjs', old: 'code === 0 && out.trim() ?', now: 'code === 0 ?', tests: ['bench'] },
  { rule: 'The history shows when the work was.', file: 'src/cli/print.ts', old: '${clock(e.happened.to, e.offset)}', now: '${clock(e.recorded, e.offset)}', tests: ['store'] },
  { rule: 'It says when something was written down much later.', file: 'src/history.ts', old: '> HOUR', now: '> 24 * HOUR', tests: ['store'] },
  { rule: 'What was said anew has a new date.', file: 'src/items/lay.ts', old: 'saysAnew(item, old) &&', now: '!old &&', tests: ['items'] },
  { rule: 'And the old quote keeps its own.', file: 'src/items/lay.ts', old: ': item.quote !== old.quote);', now: ': item.quote !== old.quote || item.text !== old.text);', tests: ['items'] },
  { rule: 'The same new words at two times are no conflict.', file: 'src/items/merge.ts', old: 'valid_from: isNew ?', now: 'valid_from: !base ?', tests: ['merge'] },
  { rule: 'Who gives a taken-back item again is told.', file: 'src/items/lay.ts', old: 'still.still_taken_back.push(item.id);', now: 'still.still_taken_back.push();', tests: ['items'] },
  { rule: 'An old whole list does not undo a replacement.', file: 'src/items/lay.ts', old: "last.status === 'superseded' && (whole", now: "last.status === 'dropped' && (whole", tests: ['items'] },
  { rule: 'What is said on purpose brings a replaced item back.', file: 'src/items/lay.ts', old: '(whole || part.status === undefined)', now: '(whole || true)', tests: ['items'] },
  { rule: 'Letters without spaces count for the length.', file: 'src/form/check.ts', old: 'words + Math.ceil(letters / 2)', now: 'words + Math.ceil(letters / 2000)', tests: ['spaceless'] },
  { rule: 'In a script without spaces a pair of letters is a word.', file: 'src/find/words.ts', old: 'if (index > 0) words.push', now: 'if (index < 0) words.push', tests: ['spaceless'] },
  { rule: 'A single letter of a longer word comes second.', file: 'src/find.ts', old: 'const weak = onlyLetters(words);', now: 'const weak = onlyLetters([]);', tests: ['spaceless'] },
  { rule: 'find says the same as the brief when both sides ended an item.', file: 'src/find/items.ts', old: 'if (ours !== undefined && ours !== theirs', now: 'if (ours !== undefined && ours === theirs', tests: ['find'] },
  { rule: 'The record stands before the branch moves.', file: 'src/commit.ts', old: 'beside?.before(id);', now: '', tests: ['record'] },
  { rule: 'A record without a branch behind it goes again.', file: 'src/commit.ts', old: '&& !(await isReached(store, id))) beside.missed(id);', now: '&& !(await isReached(store, id))) seen = tip;', tests: ['record'] },
  { rule: 'An event is never glued to half a line.', file: 'src/events.ts', old: 'return end[0] === 10;', now: 'return end[0] !== 0;', tests: ['events'] },
  { rule: 'An id beside the word token is still a key.', file: 'src/filter/shapes.ts', old: String.raw`\bcommits?:?\s+`, now: String.raw`(?:\bcommits?:?\s+)?`, tests: ['filter'] },
  { rule: 'An accent does not hide a word.', file: 'src/find/words.ts', old: "given.normalize('NFKC')", now: 'given', tests: ['find'] },
  { rule: 'A lock that stays is named.', file: 'src/git/refs.ts', old: 'if (lock !== undefined) return', now: "if (lock === '') return", tests: ['lock'] },
  { rule: 'A store with an old lock is not called whole.', file: 'src/verify.ts', old: 'problems.push(...lookForLocks(store));', now: 'lookForLocks(store);', tests: ['lock'] },
  { rule: 'What git says about the rights is passed on.', file: 'src/commit.ts', old: 'fault = found;', now: "fault = { why: 'moved on' } as NotMoved;", tests: ['lock'] },
  { rule: 'A bookmark in a file that was cut is refused.', file: 'src/read/claude-code.ts', old: 'if (from) checkBookmark(file, size, from);', now: 'if (!file) checkBookmark(file, size, from!);', tests: ['read'] },
  { rule: 'The commit keeps the offset of the draft.', file: 'src/save.ts', old: '      offset,\n', now: "      offset: offset && '+00:00',\n", tests: ['clock'] },
  { rule: 'A merge keeps the clock of the checkpoint it builds on.', file: 'src/merge.ts', old: 'offset: ours.offset', now: 'offset: undefined', tests: ['clock'] },
  { rule: 'And not that of the branch that comes in.', file: 'src/merge.ts', old: 'offset: ours.offset', now: 'offset: theirs.offset', tests: ['clock'] },
  { rule: 'A take-back keeps it too.', file: 'src/take-back.ts', old: 'offset: parent.offset', now: 'offset: undefined', tests: ['clock'] },
  { rule: 'It is that of the end of the work.', file: 'src/save.ts', old: 'happened?.to ?? recorded', now: 'recorded ?? happened?.to', tests: ['clock'] },
  { rule: 'Without a time in the draft it is that of the computer.', file: 'src/git/objects.ts', old: 'offset ?? offsetHere(envelope.recorded)', now: "offset ?? (offsetHere(envelope.recorded) && '+00:00')", tests: ['clock'] },
  { rule: 'And that of the moment, not of today.', file: 'src/times.ts', old: 'new Date(time).getTimezoneOffset()', now: "new Date(time && '2026-01-05T12:00:00Z').getTimezoneOffset()", tests: ['clock'] },
  { rule: 'Half an hour of an offset counts.', file: 'src/times.ts', old: 'Number(hours ?? 0) * 60 + Number(minutes ?? 0)', now: 'Number(hours ?? 0) * 60 + 0 * Number(minutes ?? 0)', tests: ['clock'] },
  { rule: 'An offset that no clock has counts as UTC.', file: 'src/times.ts', old: 'all > FURTHEST ? 0', now: 'all > 9 * FURTHEST ? 0', tests: ['clock'] },
  { rule: 'When the work ended on another day, both days stand there.', file: 'src/times.ts', old: "dayOn(from, offset) === dayOn(to, offset) ? ''", now: "offset !== '' ? ''", tests: ['clock'] },
  { rule: 'So does the day on which it was written down.', file: 'src/times.ts', old: 'dayOn(time, offset) === dayOn(after, offset)', now: "after !== ''", tests: ['clock'] },
  { rule: 'The brief says which notes have the times of that clock.', file: 'src/brief.ts', old: "(offset === UTC ? ''", now: "(offset !== '' ? ''", tests: ['clock'] },
  { rule: 'And that older and merged ones can have another.', file: 'src/brief.ts', old: ' if this checkpoint wrote the note; older and merged notes can have another.', now: '.', tests: ['clock'] },
  { rule: 'It says nothing about them when the clock is not known.', file: 'src/brief.ts', old: "(offset === UTC ? ''", now: "(offset === '' ? ''", tests: ['clock'] },
  { rule: 'A brief without an offset is in UTC.', file: 'src/brief.ts', old: 'b.offset ?? UTC', now: 'b.offset', tests: ['clock'] },
  { rule: 'And one that has only the day of a change shows that day.', file: 'src/brief.ts', old: 'unchanged.changed_at ?? unchanged.since', now: 'unchanged.changed_at', tests: ['clock'] },
  { rule: 'The day beside a quote is that of the clock.', file: 'src/brief.ts', old: '${dayOn(item.valid_from, offset)}: ', now: '${item.valid_from.slice(0, 10)}: ', tests: ['clock'] },
  { rule: 'So is the day since when nobody touched an item.', file: 'src/brief.ts', old: 'dayOn(unchanged.changed_at ?? unchanged.since, offset)', now: 'unchanged.since', tests: ['clock'] },
  { rule: 'log shows the clock of the checkpoint.', file: 'src/history.ts', old: 'offset: offsetIn(date!)', now: "offset: offsetIn(date ? '' : '')", tests: ['clock'] },
  { rule: 'unread does too.', file: 'src/unread.ts', old: 'clock(c.happened.to, c.offset)', now: "clock(c.happened.to, '+00:00')", tests: ['clock'] },
  { rule: 'And blame.', file: 'src/blame.ts', old: 'offset: offsetIn(date!)', now: "offset: offsetIn(date ? '' : '')", tests: ['clock'] },
  { rule: 'And diff, to the second.', file: 'src/cli/print.ts', old: 'clock(value, offset, true)', now: 'clock(value, offset)', tests: ['clock'] },
  { rule: 'An answer keeps the offset of its record.', file: 'src/cli.ts', old: 'text === undefined ? undefined : spanOf(text)', now: 'text === undefined || spanOf(text) ? undefined : spanOf(text)', tests: ['clock'] },
  { rule: 'What a slow init still has is taken away before the store is made.', file: 'src/git/init.ts', old: '  await takeAway(dir, own);\n', now: '', tests: ['orders'] },
  { rule: 'Until a look finds nothing more.', file: 'src/git/init.ts', old: 'if (others.length === 0) return;', now: 'if (others.length === 0 || tries > 0) return;', tests: ['orders'], orders: '7/12' },
  { rule: 'Whoever finds a piece that is not whole looks whether the store is made.', file: 'src/git/init.ts', old: "  // After the look: whoever has a finished store can take a piece out of it, or be writing one anew just now.\n  if (isMade(dir)) throw isThere();\n", now: '', tests: ['orders'] },
  { rule: 'And it does that after it looked at the piece.', file: 'src/git/init.ts', old: "  const now = read(to);\n  if (now !== null && now === read(from)) return false;\n  // After the look: whoever has a finished store can take a piece out of it, or be writing one anew just now.\n  if (isMade(dir)) throw isThere();\n", now: "  if (isMade(dir)) throw isThere();\n  const now = read(to);\n  if (now !== null && now === read(from)) return false;\n", tests: ['orders'] },
  { rule: 'store.json comes last.', file: 'src/git/init.ts', old: "['HEAD', 'config']) putInPlace", now: "['HEAD', 'store.json', 'config']) putInPlace", tests: ['init'] },
  { rule: 'A store that no look has shown is not replaced.', file: 'src/git/init.ts', old: 'linkSync(from, to);', now: 'renameSync(from, to);', tests: ['init'] },
  { rule: 'A file system can be without hard links.', file: 'src/git/init.ts', old: "if (codeOf(error) === 'EEXIST') return false;", now: "if (codeOf(error) === 'EEXIST') return false;\n      throw error;", tests: ['init'] },
  { rule: 'git makes a folder again that was taken away, and then it is not ours.', file: 'src/git/init.ts', old: "existsSync(join(own, 'store.json'));", now: 'existsSync(own);', tests: ['orders'] },
  { rule: 'Whoever lost its folder begins again.', file: 'src/git/init.ts', old: 'if (began && !isStillOurs(own)) continue;', now: '', tests: ['orders'] },
  { rule: 'But not for ever.', file: 'src/git/init.ts', old: "for (let tries = 0; tries < 100; tries++) {\n    const own", now: "for (let tries = 0; tries < 1e9; tries++) {\n    if (tries > 200) process.exit(7);\n    const own", tests: ['init'] },
  { rule: 'Who comes too late hears that there is a store, whatever went wrong.', file: 'src/git/init.ts', old: 'throw isMade(dir) ? isThere() : inWords(error);', now: 'throw inWords(error);', tests: ['orders'] },
  { rule: 'An init leaves nothing of its own.', file: 'src/git/init.ts', old: 'if (began) clear(own);', now: '', tests: ['init'] },
  { rule: 'A folder with something of somebody else is not touched.', file: 'src/git/init.ts', old: '      lookAt(dir);\n', now: '', tests: ['init'] },
  { rule: 'The folder is looked at before anything is made in it.', file: 'src/git/init.ts', old: '      lookAt(dir);\n      mkdirSync(own);\n      began = true;\n', now: '      mkdirSync(own);\n      began = true;\n      lookAt(dir);\n', tests: ['init'] },
  { rule: 'The empty repository of somebody else is not ours.', file: 'src/git/init.ts', old: 'return fromInit && isBegun(name, text);', now: 'return isBegun(name, text);', tests: ['init'] },
  { rule: 'Nor is one file that begins like a piece of ours.', file: 'src/git/init.ts', old: 'return fromInit && isBegun(name, text);', now: 'return (fromInit || Object.hasOwn(OURS, name)) && isBegun(name, text);', tests: ['init'] },
  { rule: 'A folder with the name of ours can hold something of somebody else.', file: 'src/git/init.ts', old: '(OWN.test(name) && isOwn(file))', now: 'OWN.test(name)', tests: ['init'] },
  { rule: 'Our rules tell it from ours, so they come before what git makes.', file: 'src/git/init.ts', old: "  for (const name of Object.keys(OURS)) putInPlace(dir, own, name);\n  for (const name of FOLDERS) mkdirSync(join(dir, name), { recursive: true });\n", now: "  for (const name of FOLDERS) mkdirSync(join(dir, name), { recursive: true });\n  for (const name of Object.keys(OURS)) putInPlace(dir, own, name);\n", tests: ['orders'] },
  { rule: 'An old lock says that the pieces beside it are ours.', file: 'src/git/init.ts', old: "?.endsWith('\"empty\":true}')", now: "?.endsWith('none')", tests: ['init'] },
  { rule: 'Only a lock that says that the folder was empty.', file: 'src/git/init.ts', old: "?.endsWith('\"empty\":true}')", now: "?.startsWith('{')", tests: ['init'] },
  { rule: 'A file with the name of an old lock can be of somebody else.', file: 'src/git/init.ts', old: "return '{\"id\":\"'.startsWith(cut.slice(0, 7)) &&", now: 'return', tests: ['init'] },
  { rule: 'Also when it begins like one.', file: 'src/git/init.ts', old: ' && /^[0-9a-f-]{0,36}(?:$|",)/.test(cut.slice(7))', now: '', tests: ['init'] },
  { rule: 'An old lock can be cut or full of zeros.', file: 'src/git/init.ts', old: "text.replace(/\\0+$/, '')", now: 'text', tests: ['init'] },
  { rule: 'An empty store.json is no store.', file: 'src/git/init.ts', old: " && read(join(dir, 'store.json')) !== '';", now: ';', tests: ['init'] },
  { rule: 'But beside other files it stays, and is one.', file: 'src/git/init.ts', old: "throw existsSync(join(dir, 'store.json')) ? isThere() : isFull();", now: 'throw isFull();', tests: ['init'] },
  { rule: 'In a folder of git there is no file yet.', file: 'src/git/init.ts', old: '.every((inside) => inside.isDirectory())', now: '.length >= 0', tests: ['init'] },
  { rule: 'A config with more in it than git writes is of somebody else.', file: 'src/git/init.ts', old: 'const CONFIG = /^(?:\\[core\\]\\n[\\t\\n\\w =]*)?$/;', now: 'const CONFIG = /^(?:\\[core\\]\\n[^]*)?$/;', tests: ['init'] },
  { rule: 'What git tries out on a Mac is not of somebody else.', file: 'src/git/init.ts', old: '|\\u00e4|a\\u0308', now: '', tests: ['init'] },
  { rule: 'What an older git left there goes.', file: 'src/git/init.ts', old: ' || OLD_TRY.test(entry.name) ||', now: ' ||', tests: ['init'] },
  { rule: 'The disk can be full.', file: 'src/git/init.ts', old: "['ENOSPC', 'EDQUOT']", now: "['EDQUOT']", tests: ['init'] },
  { rule: 'Also when it takes folders and no files.', file: 'src/git/init.ts', old: '  if (inWords(last) !== last) throw inWords(last);\n', now: '', tests: ['init'] },
  { rule: 'And when git is the one that finds out.', file: 'src/git/init.ts', old: '/: (?:No space left on device|Disk quota exceeded)$|', now: '/', tests: ['init'] },
  { rule: 'Whatever words git has for it.', file: 'src/git/init.ts', old: '|: failed to write new configuration file /', now: '/', tests: ['init'] },
  { rule: 'The right to write is asked for first.', file: 'src/git/init.ts', old: '      accessSync(dir, constants.W_OK);\n', now: '', tests: ['init'] },
  { rule: 'The rules are readable for their owner only.', file: 'src/git/init.ts', old: "name === 'rules.json' ? 0o600 : 0o666", now: '0o666', tests: ['init'] },
  { rule: 'verify looks into no folder of an init.', file: 'src/verify.ts', old: '|init\\.new\\..+|', now: '|', tests: ['init'] },
];

function run(program, args, cwd, env = {}) {
  return new Promise((resolve) => {
    const child = spawn(program, args, { cwd, env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'inherit'] });
    let out = '';
    child.stdout.on('data', (chunk) => (out += chunk));
    child.on('close', (code) => resolve({ code, out }));
  });
}

async function look({ rule, file, old, now, tests, orders = '' }) {
  const copy = mkdtempSync(join(tmpdir(), 'checkpoint-rule-'));
  try {
    for (const part of ['src', 'test', 'schema', 'docs', 'bench', 'examples', 'package.json', 'tsconfig.json']) cpSync(join(root, part), join(copy, part), { recursive: true });
    symlinkSync(join(root, 'node_modules'), join(copy, 'node_modules'));
    if (file) {
      const text = readFileSync(join(copy, file), 'utf8');
      if (text.split(old).length !== 2) return { rule, result: 'the place in the source was not found', good: false };
      writeFileSync(join(copy, file), text.replace(old, () => now));
    }
    // What the compiler alone would refuse proves nothing about the tests.
    const built = await run(process.execPath, [join(root, 'node_modules/typescript/bin/tsc'), '-p', 'test', '--noUnusedLocals', 'false', '--noUnusedParameters', 'false'], copy);
    if (built.code !== 0) return { rule, result: 'does not compile', good: false, out: built.out };
    cpSync(join(copy, 'schema'), join(copy, 'build/schema'), { recursive: true });
    symlinkSync(join(copy, 'build/src'), join(copy, 'dist'));
    const { code, out } = await run(process.execPath, ['--test', '--test-reporter=tap', '--test-concurrency=2', ...tests.map((name) => `build/test/${name}.test.js`)], copy, { ORDERS: orders });
    // A test that the system stopped, for example for want of memory, says nothing about the rule.
    if (/SIGKILL|SIGTERM/.test(out)) return { rule, result: 'stopped', good: false, out };
    const red = code !== 0;
    return { rule, result: red ? 'red' : 'green', good: red === Boolean(file), out };
  } finally {
    rmSync(copy, { recursive: true, force: true });
  }
}

const [part, parts] = (process.argv[2] ?? '1/1').split('/').map(Number);
if (!(part >= 1 && part <= parts)) throw new Error('A part is given as 2/3.');
const waiting = rules.filter(({ file }) => !process.argv[3] || file === process.argv[3]).filter((_, index) => index % parts === part - 1);
let bad = 0;
// Three at a time: each one starts many git processes of its own.
await Promise.all(
  Array.from({ length: 3 }, async () => {
    for (let next = waiting.shift(); next; next = waiting.shift()) {
      const { rule, result, good, out } = await look(next);
      if (!good) bad++;
      console.log(`${good ? 'ok ' : 'BAD'}  ${result.padEnd(5)}  ${rule}`);
      if (!good && out) console.log(out.split('\n').filter((line) => /not ok|error/i.test(line)).slice(0, 12).join('\n'));
    }
  }),
);
process.exitCode = bad === 0 ? 0 : 1;
