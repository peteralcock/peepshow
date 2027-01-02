'use strict';
// Default-deny application network policy. This is defense in depth, not an OS sandbox.
// This file decides, and guards requests, where the whole URL is known.
// socketGuard.cjs holds every connection, name lookup and datagram to the same
// decisions, whichever client opened it.
const net = require('node:net');
const { urlToHttpOptions } = require('node:url');

const CODE = 'PEEPSHOW_EGRESS_BLOCKED';
const BLOCKED = [
  'natively.software', 'heynatively.com', 'natively.workers.dev',
  'natively-disabled.invalid', 'campaign-sand.vercel.app',
  'google-analytics.com', 'analytics.google.com', 'googletagmanager.com',
  'posthog.com', 'axiom.co', 'sentry.io', 'sentry-cdn.com',
];
/** Addresses remembered for approved names; the oldest goes first. */
const MAX_LEARNED = 4096;

const loopback = new net.BlockList();
loopback.addSubnet('127.0.0.0', 8, 'ipv4');
loopback.addAddress('::1', 'ipv6');
function isLoopbackAddress(address) {
  const family = net.isIP(address);
  return family !== 0 && loopback.check(address, family === 6 ? 'ipv6' : 'ipv4');
}

function hostName(url) { return url.hostname.toLowerCase().replace(/\.$/, ''); }
function isBlockedHost(url) {
  const host = hostName(url);
  return BLOCKED.some(domain => host === domain || host.endsWith('.' + domain));
}
function localHost(url) {
  const host = hostName(url);
  // A client that dials 0.0.0.0 gets this computer too, or nothing at all (Windows).
  return host === 'localhost' || host === '0.0.0.0' || isLoopbackAddress(host.replace(/^\[|\]$/g, ''));
}
function parseNetworkUrl(input) {
  try {
    const url = new URL(input instanceof URL ? input.href : input);
    if (!['http:', 'https:', 'ws:', 'wss:'].includes(url.protocol) || url.username || url.password) return null;
    // Normalize websocket destinations to their HTTP equivalents for an origin policy.
    if (url.protocol === 'wss:') url.protocol = 'https:';
    if (url.protocol === 'ws:') url.protocol = 'http:';
    url.hostname = hostName(url);
    return url;
  } catch { return null; }
}
/** One host and one port as an https URL, or null: "evil.test/@ok.test" is not a host. */
function endpointUrl(host, port, protocol = 'https:') {
  if (typeof host !== 'string' || /[/\\@?#%\s]/.test(host)) return null;
  const name = net.isIPv6(host) ? '[' + host + ']' : host;
  return parseNetworkUrl(protocol + '//' + name + (port === undefined || port === '' ? '' : ':' + port));
}
/**
 * The error every refusal ends in. It names the origin, which is what the user
 * has to approve, and never the path, the query or credentials: they may be secrets.
 */
function blockedError(what, why) {
  const error = new Error("Peepshow's network policy blocked " + what + why);
  error.code = CODE;
  return error;
}
const CAN_APPROVE = '. To allow it, add that origin to PEEPSHOW_ALLOWED_ORIGINS and restart Peepshow.';
const ONLY_HTTPS = ': only https origins can be approved.';
const NEVER = ': upstream and analytics hosts are always refused.';
function refusalOf(url) {
  if (!url) return blockedError('a request', ' whose address is not a plain http(s) or ws(s) URL without credentials.');
  if (isBlockedHost(url)) return blockedError(url.origin, NEVER);
  return blockedError(url.origin, url.protocol === 'https:' ? CAN_APPROVE : ONLY_HTTPS);
}
/** The policy's refusal inside another client's error ("fetch failed"), or null. */
function refusalIn(error) {
  for (let e = error, depth = 0; e && depth < 5; e = e.cause, depth++) if (e.code === CODE) return e;
  return null;
}

const PROXY_VARIABLES = ['HTTPS_PROXY', 'HTTP_PROXY', 'ALL_PROXY'].flatMap(name => [name, name.toLowerCase()]);
/** The proxies a user's environment names, as 'host:port'. */
function proxiesIn(env) {
  return PROXY_VARIABLES.filter(name => env[name]).flatMap(name => {
    try {
      const url = new URL(env[name].includes('://') ? env[name] : 'http://' + env[name]);
      return [hostName(url) + ':' + (url.port || (url.protocol === 'https:' ? 443 : 80))];
    } catch { return []; }
  });
}

/** `env`: where the user's proxies are named. Read when needed: .env and a worker's start add to it. */
function createOutboundPolicy(value = '', env = {}) {
  const approved = new Set();
  const names = new Set();
  /** Address -> the approved names it was resolved from. */
  const learned = new Map();
  /** What to tell the user about entries that approve nothing. By position: an entry may hold a secret. */
  const problems = [];
  for (const [index, entry] of String(value).split(/[\s,]+/).filter(Boolean).entries()) {
    const url = parseNetworkUrl(entry);
    const problem = url && isBlockedHost(url) ? NEVER
      // A '*' is a legal host to the URL parser and a wildcard to Chromium's resolver.
      : !url || url.protocol !== 'https:' || url.pathname !== '/' || url.search || url.hash || url.hostname.includes('*')
        ? ': it has to be an https origin like https://api.example.com, without a path, a wildcard or credentials.' : null;
    // Invalid configuration fails closed for that entry.
    if (problem) { problems.push('PEEPSHOW_ALLOWED_ORIGINS entry ' + (index + 1) + ' is ignored' + problem); continue; }
    approved.add(url.origin);
    names.add(url.hostname);
  }
  function allows(input) {
    const url = parseNetworkUrl(input);
    if (!url || isBlockedHost(url)) return false;
    if (localHost(url)) return true;
    return url.protocol === 'https:' && approved.has(url.origin);
  }
  /** Why `input` may not be requested, or null when it may. */
  function refusal(input) { return allows(input) ? null : refusalOf(parseNetworkUrl(input)); }
  function assertAllowed(input) {
    const refused = refusal(input);
    if (refused) throw refused;
  }
  /** The same for a connection, of which only the host and the port are known. */
  function endpointRefusal(host, port) {
    const url = endpointUrl(host, port);
    if (endpointUrl(host) && localHost(endpointUrl(host))) return null;
    if (url && approved.has(url.origin)) return null;
    // A client that resolves for itself (gRPC) dials the address it was given.
    for (const name of (url && learned.get(url.hostname)) || []) {
      if (approved.has(endpointUrl(name, port)?.origin)) return null;
    }
    // A proxy is a way, not a destination: what it is asked for is judged by its target.
    if (url && proxiesIn(env).includes(url.hostname + ':' + (url.port || 443))) return null;
    return refusalOf(Number(port) === 80 ? endpointUrl(host, port, 'http:') : url);
  }
  /** The same for a name lookup: the query itself would leave the machine. */
  function nameRefusal(host) {
    if (typeof host !== 'string' || !host || net.isIP(host)) return null; // no query is made
    const url = endpointUrl(host);
    if (url && (localHost(url) || names.has(url.hostname))) return null;
    return url && proxiesIn(env).some(proxy => proxy.startsWith(url.hostname + ':')) ? null : refusalOf(url);
  }
  /** `result`: what the resolver answered for `host`, in any of its shapes. */
  function learn(host, result) {
    const name = endpointUrl(host)?.hostname;
    if (!names.has(name)) return;
    for (const item of Array.isArray(result) ? result : [result]) {
      const address = endpointUrl(typeof item === 'object' ? item?.address : item)?.hostname;
      if (!address || !net.isIP(address.replace(/^\[|\]$/g, ''))) continue;
      if (!learned.has(address)) {
        if (learned.size >= MAX_LEARNED) learned.delete(learned.keys().next().value);
        learned.set(address, new Set());
      }
      learned.get(address).add(name);
    }
  }
  return Object.freeze({ allows, refusal, assertAllowed, endpointRefusal, nameRefusal, learn, approvedHosts: () => [...names], problems });
}

const isUrlArgument = first => typeof first === 'string'
  || Boolean(first?.href && first.protocol && first.auth === undefined && first.path === undefined);
/** Why http(s).request(...args) is refused, or null. Node's own rules for merging a URL with options apply. */
function requestRefusal(policy, protocol, args) {
  let base = null;
  let options;
  try {
    if (isUrlArgument(args[0])) base = new URL(typeof args[0] === 'string' ? args[0] : args[0].href);
    const given = base ? args[1] : args[0];
    options = { ...(base && urlToHttpOptions(base)), ...(typeof given === 'object' ? given : null) };
  } catch { return null; } // Node throws its own error for these arguments.
  if (base?.username || base?.password) return blockedError('a request', ' that carries credentials in its URL.');
  // A proxy, also one on this machine, sends the request on to its target.
  // guardSockets() judges the connection to the proxy, like any other.
  if (String(options.method).toUpperCase() === 'CONNECT') return policy.refusal('https://' + options.path);
  if (/^https?:\/\//i.test(options.path)) return policy.refusal(options.path);
  // With a socketPath no host is dialled: the connection is judged as a pipe.
  if (options.socketPath) return null;
  // An agent may bring a default port of its own, and some only tell it to
  // Node. The port that is really dialled is judged with the connection.
  return policy.refusal(endpointUrl(options.hostname || options.host || 'localhost', options.port || options.defaultPort, options.protocol || protocol));
}
/**
 * The same call, whose connection fails with `error`. A refusal arrives the way
 * a lost connection does, as an 'error' event: thrown from request(), it left
 * speech providers stuck on "connecting", and the meeting's start blamed the microphone.
 */
function failingRequest(args, error) {
  const index = isUrlArgument(args[0]) ? 1 : 0;
  const given = args[index];
  const options = { ...(typeof given === 'object' ? given : null), agent: undefined, socketPath: undefined, createConnection: (_options, done) => { done(error); } };
  return [...args.slice(0, index), options, ...args.slice(typeof given === 'function' ? index : index + 1)];
}
function guardNodeRequests(policy, http, https) {
  for (const [protocol, mod] of [['http:', http], ['https:', https]]) {
    for (const name of ['request', 'get']) {
      const original = mod[name];
      mod[name] = function (...args) {
        const refused = requestRefusal(policy, protocol, args);
        return Reflect.apply(original, this, refused ? failingRequest(args, refused) : args);
      };
    }
  }
}
/**
 * undici follows redirects by itself. Each hop opens a connection of its own,
 * which guardSockets() judges, unless a proxy carries them all: then only the
 * dispatcher knows where a hop goes. Node makes that one when it starts
 * (NODE_USE_ENV_PROXY); without one there is no proxy.
 */
function guardDispatcher(policy) {
  const key = Symbol.for('undici.globalDispatcher.1');
  const dispatcher = globalThis[key];
  if (typeof dispatcher?.compose !== 'function') return;
  globalThis[key] = dispatcher.compose(dispatch => (options, handler) => {
    policy.assertAllowed(String(options.origin));
    return dispatch(options, handler);
  });
}
function guardedFetch(policy, original) {
  return async function fetch(input, init) {
    policy.assertAllowed(typeof input === 'string' || input instanceof URL ? input : input?.url);
    try { return await Reflect.apply(original, this, [input, init]); } catch (error) { throw refusalIn(error) ?? error; }
  };
}
/** Where a file URL leads on another computer, or null. Windows connects to that computer, and signs in there. */
function sharePath(url) {
  const path = (url.hostname ? '//' + url.hostname : '') + url.pathname;
  return path.startsWith('//') ? path.toLowerCase() : null;
}
/** `appFolder`: the app may itself stand on a network share. */
function allowChromiumUrl(policy, input, appFolder = '') {
  try {
    const url = new URL(input);
    if (url.protocol === 'file:') {
      const share = sharePath(url);
      const own = appFolder && sharePath(new URL('file://' + appFolder));
      return !share || Boolean(own) && share.startsWith(own + '/');
    }
    if (['data:', 'blob:', 'about:', 'devtools:', 'chrome-extension:'].includes(url.protocol)) return true;
  } catch { return false; }
  return policy.allows(input);
}
/**
 * Chromium's own resolver rules. A request filter never sees spellcheck
 * downloads, WebRTC or preconnects, and all of them resolve a host first.
 */
function chromiumResolverRules(policy) {
  return ['MAP * ~NOTFOUND', ...['localhost', '127.0.0.1', '[::1]', ...policy.approvedHosts()].map(host => 'EXCLUDE ' + host)].join(' , ');
}
module.exports = { CODE, blockedError, createOutboundPolicy, isBlockedHost, isLoopbackAddress, guardNodeRequests, guardDispatcher, guardedFetch, allowChromiumUrl, chromiumResolverRules };
