export type ErrorCode =
  | 'FORM' // a draft or a checkpoint does not keep the form
  | 'NEWER_FORMAT'
  | 'NOT_FOUND'
  | 'EXISTS'
  | 'STORE'
  | 'RULES'
  | 'REFUSED' // the filter does not allow a name
  | 'BUSY'
  | 'GIT'
  | 'BOOKMARK_LOST'
  | 'TOO_SMALL'
  | 'RECORD' // a record does not keep the form
  | 'READER' // how far the person has read cannot be said or changed
  | 'QUESTION'; // a question without a word to look for

/** An error whose message is one sentence for the person at the terminal. It never repeats a text from a draft. */
export class CheckpointError extends Error {
  readonly code: ErrorCode;
  constructor(code: ErrorCode, message: string) {
    super(message);
    this.name = 'CheckpointError';
    this.code = code;
  }
}
