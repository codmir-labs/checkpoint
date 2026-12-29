// Null and [] mean that this stretch says nothing about it. Left out of the draft, a known item keeps what it has.
const isSaid = ([, value]) => value !== null && value.length > 0;

/** Turns the answer of a model into a draft for `save --changes`. `record` is the list of rows that the model was given. */
export function toDraft({ title, state, items }, record, envelope) {
  const places = new Map(record.map((row) => [row.n, row.source]));
  // Several rows often come from the same turn, and a row may have no source.
  const sources = (rows) => [...new Set(rows.map((n) => places.get(n)).filter(Boolean))];
  return {
    envelope: { ...envelope, title },
    state,
    items: items.map(({ rows, ...item }) => Object.fromEntries(Object.entries({ ...item, source: sources(rows) }).filter(isSaid))),
  };
}
