'use strict';
// Every Node client (http, https, http2, tls, fetch, WebSocket, gRPC, ws) opens
// its connections through net.Socket#connect, and every one that resolves a
// name asks node:dns. Guarding those two covers them all, also the ones that
// take an agent, a connector or a resolver of their own.
const { blockedError, isLoopbackAddress } = require('./outboundPolicy.cjs');

/** Node's own reading of connect()'s arguments (normalizeArgs in lib/net.js). */
function connectArguments(args) {
  const [first] = args;
  // net.connect() passes on an array it has already sorted: [options, callback].
  if (Array.isArray(first) && Object.getOwnPropertySymbols(first).length > 0) return { options: first[0], callback: first[1] };
  const last = args[args.length - 1];
  const callback = typeof last === 'function' ? last : null;
  if (typeof first === 'object' && first !== null) return { options: first, callback };
  if (typeof first === 'string' && !(Number(first) >= 0)) return { options: { path: first }, callback };
  return { options: { port: first, host: typeof args[1] === 'string' ? args[1] : undefined }, callback };
}

/** Windows opens \\server\pipe\name on another computer; \\.\ and \\?\ are this one. */
const isRemotePipe = path => typeof path === 'string' && /^[\\/]{2}(?![.?][\\/])/.test(path);

/** A resolver that answers only if every address passes, and `refuse(address)` otherwise. */
function checkedLookup(lookup, passes, refuse) {
  return (host, options, callback) => lookup(host, options, (error, address, family) => {
    const addresses = Array.isArray(address) ? address.map(item => item.address) : [address];
    const bad = error ? undefined : addresses.find(item => !passes(item));
    if (error || bad !== undefined) callback(error || refuse(bad));
    else callback(null, address, family);
  });
}

function guardSockets(policy, net, dns) {
  const original = net.Socket.prototype.connect;
  net.Socket.prototype.connect = function connect(...args) {
    const { options, callback } = connectArguments(args);
    const host = options.host || 'localhost';
    const refused = options.path
      ? (isRemotePipe(options.path) ? blockedError('a pipe on another computer', '.') : null)
      : typeof host === 'string' ? policy.endpointRefusal(host, options.port) : null; // else Node's own argument error
    let checked = null;
    if (refused) {
      // Node's own path for a name that does not resolve: no query, no
      // connection, and an 'error' event with the refusal.
      checked = { host: 'blocked.invalid', port: 443, autoSelectFamily: false, lookup: (_host, _options, done) => process.nextTick(done, refused) };
    } else if (!options.path && /^localhost\.?$/i.test(host)) {
      // Allowed for its name, so the name has to mean this machine.
      checked = { ...options, lookup: checkedLookup(options.lookup || ((...query) => dns.lookup(...query)), isLoopbackAddress, address => policy.endpointRefusal(address, options.port)) };
    }
    return Reflect.apply(original, this, checked ? [checked, ...(callback ? [callback] : [])] : args);
  };
}

const QUERIES = [
  'lookup', 'resolve', 'resolve4', 'resolve6', 'resolveAny', 'resolveCaa', 'resolveCname', 'resolveMx',
  'resolveNaptr', 'resolveNs', 'resolvePtr', 'resolveSoa', 'resolveSrv', 'resolveTlsa', 'resolveTxt',
];
function guardResolver(policy, dns) {
  const wrap = (target, makeGuard) => {
    for (const name of QUERIES) {
      const original = target[name];
      if (typeof original !== 'function') continue;
      const guarded = makeGuard(original);
      // util.promisify() reads how dns.lookup answers from a symbol on it.
      for (const key of Object.getOwnPropertySymbols(original)) Object.defineProperty(guarded, key, Object.getOwnPropertyDescriptor(original, key));
      target[name] = guarded;
    }
  };
  for (const target of [dns, dns.Resolver.prototype]) {
    wrap(target, original => function (host, ...rest) {
      const callback = rest.pop();
      if (typeof callback !== 'function') return Reflect.apply(original, this, [host, ...rest, callback]); // Node's own argument error
      const refused = policy.nameRefusal(host);
      if (refused) { process.nextTick(callback, refused); return undefined; }
      return Reflect.apply(original, this, [host, ...rest, (error, result, ...more) => {
        if (!error) policy.learn(host, result);
        callback(error, result, ...more);
      }]);
    });
  }
  for (const target of [dns.promises, dns.promises.Resolver.prototype]) {
    wrap(target, original => async function (host, ...rest) {
      const refused = policy.nameRefusal(host);
      if (refused) throw refused;
      const result = await Reflect.apply(original, this, [host, ...rest]);
      policy.learn(host, result);
      return result;
    });
  }
}

/** UDP has no origin to approve: it reaches this machine and nothing else. */
function guardDatagrams(dgram, dns) {
  const original = dgram.createSocket;
  // Node resolves the address of every send() and connect() through `lookup`,
  // and the one to listen on, where 0.0.0.0 and :: mean "any of mine".
  const passes = address => address === '0.0.0.0' || address === '::' || isLoopbackAddress(address);
  dgram.createSocket = function createSocket(type, listener) {
    const options = typeof type === 'object' && type !== null ? { ...type } : { type };
    options.lookup = checkedLookup(options.lookup || ((...query) => dns.lookup(...query)), passes, address => blockedError('UDP traffic to ' + address, ': only https origins can be approved.'));
    return Reflect.apply(original, this, [options, listener]);
  };
}
module.exports = { guardSockets, guardResolver, guardDatagrams };
