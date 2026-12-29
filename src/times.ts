/** Now, or the given moment, in the form of a checkpoint. */
export const utc = (at: Date | number = Date.now()): string => new Date(at).toISOString().replace('.000Z', 'Z');

const withOffset = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?(?:Z|[+-]\d{2}:\d{2})$/;

/** Turns a time with any offset into UTC. Everything else is left as it is, for the check of the form to refuse. */
export function toUtc(value: unknown): unknown {
  if (typeof value !== 'string' || !withOffset.test(value)) return value;
  const at = Date.parse(value);
  // A day like the 30th of February would silently become another one.
  const day = new Date(`${value.slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(at) || Number.isNaN(day.getTime()) || day.toISOString().slice(0, 10) !== value.slice(0, 10)) return value;
  return utc(at);
}
