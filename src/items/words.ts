import type { Item } from '../form/types.ts';

type Words = Pick<Item, 'text' | 'reason' | 'quote'>;
const WORDS = ['text', 'reason', 'quote'] as const;

/** Whether a draft gives an item other words. What the draft does not name stays as it was. */
export const rewords = (part: Partial<Words>, old: Words): boolean => WORDS.some((key) => part[key] !== undefined && part[key] !== old[key]);

/** Nobody is named as the one who changed their own words. */
export const otherThan = (who: string, name: string | null): string | null => (name === who ? null : name);
