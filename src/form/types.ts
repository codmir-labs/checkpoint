export const FORMAT = 'checkpoint/0.1';
/** Only for a checkpoint that has what 0.1 does not know: a `due` or a `record`. */
export const NEWEST_FORMAT = 'checkpoint/0.2';

export type Kind = 'goal' | 'task' | 'decision' | 'question' | 'fact' | 'rule' | 'lesson';
export type Status = 'open' | 'holds' | 'done' | 'dropped' | 'superseded' | 'taken_back';
export type Sure = 'said' | 'done' | 'inferred';

export interface Item {
  id: string;
  kind: Kind;
  text: string;
  status: Status;
  who: string;
  /** Who last gave the item other words, when that is somebody else than `who`. `save` works it out. */
  changed_by: string | null;
  quote: string | null;
  valid_from: string;
  valid_to: string | null;
  /** Until when it is promised: a day or a minute. Not there when there is no date. */
  due?: string;
  supersedes: string[];
  contradicts: string[];
  source: string[];
  sure: Sure;
  reason: string | null;
}

export interface Span {
  from: string;
  to: string;
}
export interface Agent {
  name: string;
  model: string | null;
}
export interface TimeSpent {
  worked_ms?: number;
  waited_ms?: number;
}
export interface Use {
  turns?: number;
  input_tokens?: number;
  output_tokens?: number;
  cached_tokens?: number;
}
export interface Source {
  kind: string;
  session: string | null;
  from: string | null;
  to: string | null;
}
export interface LeftOut {
  keys: number;
  rules: number;
}

/** What the envelope says of a record that never leaves the computer. */
export interface Sealed {
  rows: number;
  seal: string;
}

export interface Envelope {
  format: string;
  title: string;
  /** For people who read about the checkpoint and never open it. */
  lines: string[];
  branch: string;
  parents: string[];
  agent: Agent;
  session: string | null;
  happened: Span;
  recorded: string;
  time: TimeSpent;
  use: Use;
  source: Source | null;
  left_out: LeftOut;
  /** Not there when the checkpoint was saved without a record, or without a seal. */
  record?: Sealed;
}

/** What stands in the three files of a checkpoint. */
export interface Content {
  envelope: Envelope;
  state: string;
  items: Item[];
}
export interface Checkpoint extends Content {
  id: string;
}

/** `due: null` takes the date away. */
export type DraftItem = Pick<Item, 'id'> & Partial<Omit<Item, 'due'>> & { due?: string | null };
export interface Draft {
  envelope: {
    format?: string;
    title: string;
    lines?: string[];
    branch?: string;
    agent: { name: string; model?: string | null };
    session?: string | null;
    happened?: Span;
    recorded?: string;
    time?: TimeSpent;
    use?: Use;
    source?: Source | null;
  };
  state: string;
  items: DraftItem[];
}

/** What happened to the items against the first parent. */
export interface Counts {
  new: number;
  changed: number;
  closed: number;
  taken_back: number;
}
