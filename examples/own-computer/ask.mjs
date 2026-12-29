// Asks a model on this computer, over the interface that llama.cpp, Ollama, LM Studio and vLLM share.
import http from 'node:http';
import https from 'node:https';

const LONGEST = 30 * 60 * 1000;

/** What a second try cannot cure. */
export class Hopeless extends Error {}

/** Refuses every address that is not this computer itself. */
export function localAddress(text) {
  const url = URL.canParse(text) ? new URL(text) : null;
  const isHere = url && ['http:', 'https:'].includes(url.protocol) && (['localhost', '[::1]'].includes(url.hostname) || /^127\.\d+\.\d+\.\d+$/.test(url.hostname));
  if (!isHere) throw new Hopeless('Only an address on this computer is allowed (localhost, 127.x.x.x or ::1), because the whole record would go there.');
  return url;
}

/** Follows no redirect and uses no proxy from the environment: both could carry the record away. */
function send(address, path, body) {
  const url = new URL(path, address);
  const { request, Agent } = url.protocol === 'https:' ? https : http;
  return new Promise((resolve, reject) => {
    const options = { method: body ? 'POST' : 'GET', agent: new Agent(), headers: body ? { 'content-type': 'application/json' } : {}, signal: AbortSignal.timeout(LONGEST) };
    const failed = (error) => reject(new Hopeless(error.name === 'AbortError' || error.name === 'TimeoutError' ? 'The model gave no answer in 30 minutes.' : `No model answers at ${url.origin}.`));
    const sent = request(url, options, (answer) => {
      const parts = [];
      answer.on('data', (part) => parts.push(part));
      answer.on('error', failed);
      answer.on('end', () => {
        const { statusCode } = answer;
        if (statusCode >= 300 && statusCode < 400) reject(new Hopeless('The address sends on to another one. That is not followed, because the whole record would go there.'));
        else if (statusCode !== 200) reject(new Error(`the server answered with the code ${statusCode}`));
        else resolve(Buffer.concat(parts).toString('utf8'));
      });
    });
    sent.on('error', failed);
    sent.end(body);
  });
}

function parse(text, what) {
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`${what} is not valid JSON`);
  }
}

/** The name of the model, when the server has only one. */
export async function onlyModel(address) {
  const names = (parse(await send(address, '/v1/models'), 'the list of models').data ?? []).map(({ id }) => id);
  if (names.length !== 1) throw new Hopeless(`Say which model with --model. The server has ${names.join(', ') || 'none'}.`);
  return names[0];
}

const countWords = (text) => text.match(/\S+/g)?.length ?? 0;

/** Gives the answer as an object. `schema` holds the model to a form, `tokens` is where it is stopped. */
export async function ask({ address, model }, { messages, name, schema, tokens, temperature = 0 }) {
  const response_format = { type: 'json_schema', json_schema: { name, strict: true, schema } };
  const { choices, usage } = parse(await send(address, '/v1/chat/completions', JSON.stringify({ model, messages, temperature, max_tokens: tokens, response_format, stream: false })), 'the answer of the server');
  const choice = choices?.[0];
  if (choice?.finish_reason === 'length') throw new Hopeless('the model was stopped because of its length');
  // A word has at least one token. Some servers cut a prompt that is too long and say nothing about it.
  const words = messages.reduce((sum, { content }) => sum + countWords(content), 0);
  if (usage?.prompt_tokens > 0 && usage.prompt_tokens < words) throw new Hopeless('the server cut off a part of what the model should read. Give the model a larger context');
  return parse(choice?.message?.content ?? '', 'the answer of the model');
}
