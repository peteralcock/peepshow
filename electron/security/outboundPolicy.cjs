'use strict';
// Default-deny application network policy. This is defense in depth, not an OS sandbox.
const BLOCKED = [
  'natively.software', 'heynatively.com', 'natively.workers.dev',
  'natively-disabled.invalid', 'campaign-sand.vercel.app',
  'google-analytics.com', 'analytics.google.com', 'googletagmanager.com',
  'posthog.com', 'axiom.co', 'sentry.io', 'sentry-cdn.com',
];
function hostName(url) { return url.hostname.toLowerCase().replace(/\.$/, ''); }
function isBlockedHost(url) {
  const host = hostName(url);
  return BLOCKED.some(domain => host === domain || host.endsWith('.' + domain));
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
function localHost(url) {
  return ['localhost', '127.0.0.1', '[::1]'].includes(hostName(url));
}
function createOutboundPolicy(value = '') {
  const approved = new Set();
  for (const entry of String(value).split(/[\s,]+/).filter(Boolean)) {
    const url = parseNetworkUrl(entry);
    if (!url || url.protocol !== 'https:' || url.pathname !== '/' || url.search || url.hash || isBlockedHost(url)) {
      // Invalid configuration fails closed for that entry, never opens a wildcard.
      continue;
    }
    approved.add(url.origin);
  }
  function allows(input) {
    const url = parseNetworkUrl(input);
    if (!url || isBlockedHost(url)) return false;
    if (localHost(url)) return true;
    return url.protocol === 'https:' && approved.has(url.origin);
  }
  function assertAllowed(input) {
    if (!allows(input)) {
      const error = new Error('Peepshow blocked an unapproved network destination. Configure PEEPSHOW_ALLOWED_ORIGINS for trusted HTTPS origins.');
      error.code = 'PEEPSHOW_EGRESS_BLOCKED';
      throw error; // Do not log a URL: it may contain secrets.
    }
  }
  return Object.freeze({ allows, assertAllowed });
}
// Node request() accepts URL/string and optional overriding options, or options alone.
function requestDestinations(protocol, args) {
  const first = args[0];
  const hasUrl = typeof first === 'string' || first instanceof URL;
  const base = hasUrl ? new URL(first) : null;
  if (base?.username || base?.password) { const error = new Error('Network URL credentials are not permitted'); error.code = 'PEEPSHOW_EGRESS_BLOCKED'; throw error; }
  const options = (hasUrl ? args[1] : first) || {};
  const scheme = options.protocol ?? base?.protocol ?? protocol;
  let host = options.hostname ?? options.host ?? base?.hostname ?? 'localhost';
  if (typeof host !== 'string' || /[\/@?#\\\s]/.test(host)) throw new Error('Invalid network host');
  if (host.includes(':') && !host.startsWith('[')) host = '[' + host + ']';
  const port = options.port ?? base?.port ?? '';
  if (options.socketPath !== undefined || options.createConnection !== undefined) {
    throw new Error('Custom socket paths/connections are not permitted by the Peepshow network policy');
  }
  const destinations = [new URL(scheme + '//' + host + (port === '' ? '' : ':' + port))];
  // Absolute-form request targets (HTTP proxies) must also be approved.
  const target = options.path ?? (base ? base.pathname + base.search : '');
  if (typeof target === 'string' && /^https?:\/\//i.test(target)) destinations.push(new URL(target));
  return destinations;
}
// The ws client supplies createConnection even for ordinary TCP and TLS
// upgrades. Use Node's own one-off agent for these requests. Never invoke an
// arbitrary connector just because the caller supplied WebSocket headers.
function useStandardWebSocketTransport(args) {
  const index = typeof args[0] === 'string' || args[0] instanceof URL ? 1 : 0;
  const options = args[index];
  if (typeof options?.createConnection !== 'function' || options.method !== 'GET') return;
  if (String(options.headers?.Upgrade).toLowerCase() !== 'websocket' ||
      String(options.headers?.Connection).toLowerCase() !== 'upgrade') return;
  if (options.socket !== undefined) throw new Error('Custom WebSocket sockets are not permitted');
  const standard = { ...options, agent: false };
  delete standard.createConnection;
  delete standard.lookup;
  args[index] = standard;
}
function guardNodeRequests(policy, http, https) {
  for (const [protocol, mod] of [['http:', http], ['https:', https]]) {
    for (const name of ['request', 'get']) {
      const original = mod[name];
      mod[name] = function (...args) {
        useStandardWebSocketTransport(args);
        for (const target of requestDestinations(protocol, args)) policy.assertAllowed(target);
        return Reflect.apply(original, this, args);
      };
    }
  }
}
function guardedFetch(policy, original) {
  return async function (input, init) {
    const url = typeof input === 'string' || input instanceof URL ? input : input?.url;
    policy.assertAllowed(url);
    // Fetch follows redirects inside undici; check before following by refusing
    // automatic redirects. An explicit manual response is allowed but a
    // subsequent request must pass the same policy.
    const redirect = (init?.redirect ?? (typeof input === 'object' ? input?.redirect : undefined)) === 'manual' ? 'manual' : 'error';
    return Reflect.apply(original, this, [input, { ...init, redirect }]);
  };
}
function allowChromiumUrl(policy, input) {
  try {
    const url = new URL(input);
    if (['file:', 'data:', 'blob:', 'about:', 'devtools:', 'chrome-extension:'].includes(url.protocol)) return true;
  } catch { return false; }
  return policy.allows(input);
}
module.exports = { createOutboundPolicy, isBlockedHost, guardNodeRequests, guardedFetch, allowChromiumUrl };
