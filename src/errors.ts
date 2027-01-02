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
  | 'QUESTION' // a question without a word to look for
  | 'REMOTE' // what the person said about a server, or their key file, cannot be used
  | 'STOPPED' // the caller's own signal ended a call
  | 'SERVER'; // a server refused, could not be reached, or gave a wrong answer

/** What a command says when it fails before the branch has moved. git and the system only say what they could not do. */
export const nothingSaved = (error: CheckpointError): CheckpointError => new CheckpointError(error.code, `${error.message.replace(/\.$/, '')}. Nothing was saved.`);

/** An error whose message is one sentence for the person at the terminal. It never repeats a text from a draft. */
export class CheckpointError extends Error {
  readonly code: ErrorCode;
  constructor(code: ErrorCode, message: string) {
    super(message);
    this.name = 'CheckpointError';
    this.code = code;
  }
}
