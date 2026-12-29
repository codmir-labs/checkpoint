// The checks of docs/WRITING.md: mistakes of a model that code finds without another model.
import { checkpointForm, misfit } from './forms.mjs';

const flat = (text) => text.replace(/\s+/g, ' ').trim();
const letters = (text) => [...text].length;

/** Numbers and names of a text that stand nowhere in what is known. A name is a word with a capital letter inside a sentence. */
function strangers(text, known) {
  const numbers = text.replace(/^\s*\d+[.)]\s/gm, '').match(/\d+(?:[.,:-]\d+)*/g) ?? [];
  const names = text.match(/(?<=[\p{Ll}\p{N},;:)] )\p{Lu}[\p{L}\p{N}]+(?:-[\p{L}\p{N}]+)*/gu) ?? [];
  return [...new Set([...numbers, ...names])].filter((word) => !new RegExp(`(?<![\\p{L}\\p{N}])${word.replace(/[.]/g, '\\.')}(?![\\p{L}\\p{N}])`, 'iu').test(known));
}

export function makeChecks(rows, memory) {
  const known = [...rows.map((row) => `${row.time} ${row.text} ${row.source ?? ''}`), JSON.stringify(memory)].join('\n');
  const byNumber = new Map(rows.map((row) => [row.n, row]));
  const asked = rows.filter(({ kind }) => kind === 'asked');
  const { properties } = checkpointForm;
  const isCut = (name, text, form = properties) => text !== null && letters(text) >= form[name].maxLength;

  function itemFaults(item, earlier) {
    const faults = [];
    const { id, kind, text, status, who, quote, reason } = item;
    if (!/^[a-z]+:[A-Za-z0-9][A-Za-z0-9._:~+/-]*$/.test(id) || !id.startsWith(`${kind}:`)) faults.push(`its id must be "${kind}:" and a name in small letters`);
    if (earlier.some((other) => other.id === id)) faults.push('another item has the same id');
    if (!text.trim() || !who.trim()) faults.push('text and who must not be empty');
    if (status === 'holds' && ['goal', 'task', 'question'].includes(kind)) faults.push(`a ${kind} is open or done, it does not hold`);
    if (['dropped', 'taken_back'].includes(status) && !reason) faults.push(`it is ${status} and has no reason`);
    if ([text, who, quote, reason].some((value) => /\p{Cc}/u.test(flat(value ?? '')))) faults.push('it holds control characters');
    for (const name of ['text', 'quote', 'reason']) if (isCut(name, item[name], properties.items.items.properties)) faults.push(`its ${name} is too long and was cut`);
    const missing = item.rows.filter((n) => !byNumber.has(n));
    if (missing.length > 0) faults.push(`the row ${missing.join(', ')} does not exist`);
    if (item.rows.length === 0) faults.push('it names no row that proves it');
    if (quote !== null && !asked.some((row) => flat(row.text).includes(flat(quote)))) faults.push('its quote does not stand like this in a row of the kind asked');
    // A row can begin with the name of the one who speaks. When all rows with these words do, one of the names must be in "who".
    const speakers = quote === null ? [] : asked.filter((row) => flat(row.text).includes(flat(quote))).map((row) => /^(\p{L}[\p{L} .'-]{0,40}):\s/u.exec(row.text)?.[1]);
    if (speakers.length > 0 && speakers.every((name) => name && name !== who.trim())) faults.push(`its quote is by ${speakers[0]}, and "who" names somebody else`);
    const strange = strangers(`${text} ${reason ?? ''}`, known);
    if (strange.length > 0) faults.push(`${strange.join(', ')} stands neither in the record nor in the memory`);
    return faults;
  }

  const uncovered = (items) => asked.filter(({ n }) => !items.some((item) => item.rows.includes(n)));

  /** One sentence for each fault, to be sent back. */
  function faults(answer) {
    const wrong = misfit(checkpointForm, answer, 'answer');
    if (wrong) return [`${wrong}.`];
    const { title, state, items } = answer;
    const found = [];
    if (items.length === properties.items.maxItems) found.push('The list of items is full, so something may be missing. Put together what belongs together.');
    for (const [name, text] of [['title', title], ['state', state]]) {
      if (!text.trim()) found.push(`The ${name} is empty.`);
      if (isCut(name, text)) found.push(`The ${name} is too long and was cut. Write it shorter.`);
      const strange = strangers(text, known);
      if (strange.length > 0) found.push(`The ${name} says ${strange.join(', ')}, and that stands neither in the record nor in the memory.`);
    }
    items.forEach((item, index) => itemFaults(item, items.slice(0, index)).forEach((fault) => found.push(`The item ${item.id}: ${fault}.`)));
    uncovered(items).forEach(({ n, text }) => found.push(`No item names the row ${n}, the words of a person: "${text}"`));
    return found;
  }

  /**
   * After the second answer nothing is sent back any more. What still fails does not belong in the memory and is left out.
   * Gives null as `answer` when the whole cannot be used.
   */
  function settle(answer) {
    const unusable = misfit(checkpointForm, answer, 'answer') ?? (isCut('state', answer.state) || answer.items.length === properties.items.maxItems ? 'it is too long' : null);
    if (unusable) return { answer: null, why: unusable };
    const items = answer.items.filter((item, index) => itemFaults(item, answer.items.slice(0, index)).length === 0);
    const isKnown = (text) => strangers(text, known).length === 0;
    const state = answer.state.split('\n').map((line) => line.split(/(?<=[.!?])\s+/).filter(isKnown).join(' ')).join('\n').trim();
    if (items.length === 0 || !state.replace(/^#.*$/gm, '').trim()) return { answer: null, why: 'nothing of it passes the checks' };
    const title = answer.title.trim() && !isCut('title', answer.title) && isKnown(answer.title) ? answer.title : 'The work goes on';
    const left = answer.items.filter((item) => !items.includes(item)).map(({ id }) => id);
    return { answer: { title, state, items }, left, uncovered: uncovered(items).map(({ n }) => n) };
  }

  return { faults, settle };
}
