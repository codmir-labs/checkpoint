import { globalAgent } from 'node:http';
import { CheckpointError } from '../errors.ts';

const HERE = new Set(['localhost', '127.0.0.1', '[::1]']);
const refuse = (what: string): never => {
  throw new CheckpointError('REMOTE', what);
};

/**
 * The address of one project at a server, as requests use it: without a slash at the end. A key goes there, so it has to
 * be `https`; only on this computer nobody can listen in between. No message repeats the address, because a key can stand in it.
 */
export function readAddress(text: string): string {
  const url = URL.canParse(text) ? new URL(text) : null;
  if (!url || !['https:', 'http:'].includes(url.protocol)) return refuse('This is not an address of a server. It begins with https://.');
  if (url.username !== '' || url.password !== '') return refuse('An address with a name or a password in it is not taken. The key belongs into a file, and --key-file says where it is.');
  if (/[?#]/.test(text)) return refuse('An address with a "?" or a "#" in it is not taken. The key belongs into a file, and --key-file says where it is.');
  if (url.protocol === 'http:' && !HERE.has(url.hostname)) return refuse('Only https is taken, because everybody on the way could read your key. http is for localhost, 127.0.0.1 and [::1].');
  return url.href.replace(/\/+$/, '');
}

/** Two switches of Node would give the key to somebody else: one believes every server, the other sends `http` through a proxy. */
export function refuseUnsafe(address: string): void {
  if (address.startsWith('https:') && process.env['NODE_TLS_REJECT_UNAUTHORIZED'] === '0') {
    refuse('NODE_TLS_REJECT_UNAUTHORIZED=0 is set, so nobody could tell your server from another one. Take it away and try again.');
  }
  if (address.startsWith('http:') && goesThroughProxy(new URL(address).hostname)) {
    // Node reads NO_PROXY only when the small name is not set at all.
    const name = process.env['no_proxy'] === undefined ? 'NO_PROXY' : 'no_proxy';
    refuse(`Node is set to use a proxy, and it would get your key in plain text. Set ${name}=localhost,127.0.0.1,[::1] and try again.`);
  }
}

/** `https` goes through a proxy closed, and `http` open. That matters here also for an address on this computer. */
function goesThroughProxy(host: string): boolean {
  const { NODE_USE_ENV_PROXY: use, HTTP_PROXY, http_proxy, NO_PROXY, no_proxy } = process.env;
  // The switch can be written in many ways and come from a file. Node's own agent knows whether it is on; the first versions with a proxy only had the variable.
  const switched = use === '1' || Boolean((globalAgent as { options?: { proxyEnv?: unknown } }).options?.proxyEnv);
  // An empty `no_proxy` counts too: Node takes it before `NO_PROXY`, and then no host is left out.
  const without = (no_proxy ?? NO_PROXY ?? '').split(/[\s,]+/);
  return switched && Boolean(http_proxy || HTTP_PROXY) && !without.includes(host) && !without.includes('*');
}
