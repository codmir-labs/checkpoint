import { createReadStream } from 'node:fs';

export interface Line {
  /** Where the line begins and where the next one begins, in bytes. */
  start: number;
  end: number;
  /** Null for a line that is too long to be held as text. */
  text: string | null;
}

const LONGEST = 256 * 1024 * 1024;

/** Gives the whole lines of a file from a place on, one at a time. Half a line at the end is not given. */
export async function* readLines(file: string, from: number, longest = LONGEST): AsyncGenerator<Line> {
  let parts: Buffer[] = [];
  let length = 0;
  let start = from;
  for await (const chunk of createReadStream(file, { start: from, highWaterMark: 1024 * 1024 }) as AsyncIterable<Buffer>) {
    let at = 0;
    for (let feed = chunk.indexOf(10); feed !== -1; feed = chunk.indexOf(10, at)) {
      length += feed - at;
      if (length <= longest) parts.push(chunk.subarray(at, feed));
      const end = start + length + 1;
      yield { start, end, text: length <= longest ? (parts.length === 1 ? parts[0]! : Buffer.concat(parts)).toString('utf8') : null };
      parts = [];
      length = 0;
      start = end;
      at = feed + 1;
    }
    length += chunk.length - at;
    // A line beyond the limit is only measured, so it cannot fill the memory.
    if (length <= longest) parts.push(chunk.subarray(at));
    else parts = [];
  }
}
