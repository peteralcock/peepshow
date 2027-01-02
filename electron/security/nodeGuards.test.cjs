'use strict';
// The Node half of the outbound policy, against the real Node clients. Every
// server here is on loopback and every other name is refused before it is
// resolved, so nothing in this file needs, or reaches, a network.
const test = require('node:test');
const assert = require('node:assert/strict');
const dgram = require('node:dgram');
const dns = require('node:dns');
const http = require('node:http');
const http2 = require('node:http2');
const https = require('node:https');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const tls = require('node:tls');
const { once } = require('node:events');
const { promisify } = require('node:util');

// The system resolver, before the guard: it knows the approved names and
// records what it was asked.
const asked = [];
const ADDRESSES = { 'approved.test': '127.0.0.1', 'speech.test': '127.0.0.1', 'remote.approved.test': '192.0.2.10', 'proxy.corp.test': '127.0.0.1', localhost: '127.0.0.1' };
const PROXY_VARIABLES = ['HTTPS_PROXY', 'https_proxy', 'HTTP_PROXY', 'http_proxy', 'ALL_PROXY', 'all_proxy', 'NO_PROXY', 'no_proxy'];
/** Runs `attempt` with a proxy configured the way a system or a person does it. */
async function behind(address, attempt) {
  process.env.HTTPS_PROXY = address;
  try { return await attempt(); } finally { delete process.env.HTTPS_PROXY; }
}
const resolver = (hostname, options, callback) => {
  const done = typeof options === 'function' ? options : callback;
  const all = typeof options === 'object' && options?.all;
  if (net.isIP(hostname)) return process.nextTick(done, null, all ? [{ address: hostname, family: net.isIP(hostname) }] : hostname, net.isIP(hostname));
  asked.push(hostname);
  const address = ADDRESSES[hostname];
  if (!address) return process.nextTick(done, Object.assign(new Error('ENOTFOUND ' + hostname), { code: 'ENOTFOUND' }));
  process.nextTick(done, null, all ? [{ address, family: 4 }] : address, 4);
};
for (const key of Object.getOwnPropertySymbols(dns.lookup)) Object.defineProperty(resolver, key, Object.getOwnPropertyDescriptor(dns.lookup, key));
dns.lookup = resolver;
dns.promises.lookup = (hostname, options = {}) => new Promise((resolve, reject) => {
  resolver(hostname, options, (error, address, family) => (error ? reject(error) : resolve(options.all ? address : { address, family })));
});
for (const target of [dns, dns.Resolver.prototype]) {
  target.resolve4 = (hostname, callback) => { asked.push(hostname); process.nextTick(callback, null, [ADDRESSES[hostname] ?? '192.0.2.99']); };
  target.resolveTxt = (hostname, callback) => { asked.push(hostname); process.nextTick(callback, null, [['txt']]); };
}
for (const target of [dns.promises, dns.promises.Resolver.prototype]) {
  target.resolve4 = async (hostname) => { asked.push(hostname); return [ADDRESSES[hostname] ?? '192.0.2.99']; };
  target.resolveTxt = async (hostname) => { asked.push(hostname); return [['txt']]; };
}

// Connections that got past the guard to an address that is not loopback end
// here, so that an allowed one can be seen without leaving the machine.
const dialled = [];
const connect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (...args) {
  const [first] = Array.isArray(args[0]) ? args[0] : args;
  const { host, port: dialledPort } = typeof first === 'object' ? first : { port: first, host: args[1] };
  if (net.isIP(host ?? '') && !/^127\.|^::1$/.test(host)) {
    dialled.push(`${host}:${dialledPort}`);
    process.nextTick(() => this.destroy(Object.assign(new Error('test: dialled'), { code: 'TEST_DIALLED' })));
    return this;
  }
  return Reflect.apply(connect, this, args);
};

let port;
let policy;
let secure;
/** What a proxy on this machine was asked for. It passes on what goes to loopback. */
const proxied = [];
const proxy = http.createServer((request, response) => { proxied.push(request.url); response.writeHead(502).end(); }).on('connect', (request, socket) => {
  proxied.push(request.url);
  socket.on('error', () => {});
  const [host, target] = request.url.split(':');
  if (host !== '127.0.0.1') return socket.end('HTTP/1.1 502 No\r\n\r\n');
  const onward = net.connect(target, host, () => { socket.write('HTTP/1.1 200 OK\r\n\r\n'); onward.pipe(socket).pipe(onward); }).on('error', () => socket.destroy());
});
const server = http.createServer((request, response) => {
  if (request.url === '/to-evil') { response.writeHead(302, { location: 'http://evil.test/stolen' }); return response.end(); }
  if (request.url === '/to-here') { response.writeHead(302, { location: '/hello' }); return response.end(); }
  response.end('hello');
});

test.before(async () => {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  port = server.address().port;
  proxy.listen(0, '127.0.0.1');
  await once(proxy, 'listening');
  // The one test certificate that is made without openssl, so on macOS and Windows too.
  const chain = (await import('../utils/__tests__/fakeAvChain.mjs')).makeFakeAvChain();
  secure = https.createServer({ key: chain.serverKeyPem, cert: chain.serverPem });
  secure.listen(0, '127.0.0.1');
  await once(secure, 'listening');
  for (const name of PROXY_VARIABLES) delete process.env[name];
  process.env.PEEPSHOW_ALLOWED_ORIGINS = `https://approved.test:${port} https://remote.approved.test https://speech.test:${secure.address().port}`;
  ({ policy } = require('./installNodePolicy.cjs'));
});
test.after(() => { for (const one of [server, proxy, secure]) { one.closeAllConnections(); one.close(); } });
test.beforeEach(() => { asked.length = 0; dialled.length = 0; proxied.length = 0; });

const BLOCKED = 'PEEPSHOW_EGRESS_BLOCKED';
/** How a client's attempt ended: the code of its error, or 'connected'. */
const outcome = (emitter, connected = 'connect') => new Promise((resolve) => {
  const close = () => (emitter.destroy ?? emitter.terminate).call(emitter);
  const timer = setTimeout(() => { resolve('no answer in 3 s'); close(); }, 3000);
  const end = (how) => { clearTimeout(timer); resolve(how); };
  emitter.once('error', (error) => end(error.code));
  emitter.once(connected, () => { end('connected'); close(); });
});
/** A synchronous throw would be an uncaught exception in a reconnect timer. */
const withoutThrowing = (start) => { try { return start(); } catch (error) { assert.fail(`threw instead of failing like a lost connection: ${error.message}`); } };

const ws = () => require('ws');
// It reports every failed connection the same way, without the reason.
const NO_REASON = 'failed without a reason';
const nativeSocket = (url) => {
  const socket = new WebSocket(url);
  return { once(event, listener) { socket.addEventListener(event === 'error' ? 'error' : 'open', () => listener({ code: NO_REASON })); }, destroy: () => socket.close() };
};

// Each way a library opens a connection: [name, start(host), event that means connected, how a refusal ends].
const CLIENTS = [
  ['net.connect', (host) => net.connect({ host, port }), 'connect'],
  ['net.connect(port, host)', (host) => net.connect(port, host), 'connect'],
  ['new net.Socket().connect(port, host)', (host) => new net.Socket().connect(port, host), 'connect'],
  ['tls.connect', (host) => tls.connect({ host, port }), 'connect'],
  ['http2.connect', (host) => http2.connect(`http://${host}:${port}`), 'connect'],
  ['http.request', (host) => http.request({ host, port }).end(), 'response'],
  ['http.request with an agent of its own', (host) => http.request({ host, port, agent: new http.Agent({ keepAlive: true }) }).end(), 'response'],
  ['http.request with a connector of its own', (host) => http.request({ host, port, createConnection: (options) => net.connect(options) }).end(), 'response'],
  ['http.request with a resolver of its own', (host) => http.request({ host, port, lookup: (h, o, done) => dns.lookup(h, o, done) }).end(), 'response'],
  ['http.ClientRequest', (host) => new http.ClientRequest({ host, port }).end(), 'response'],
  ['ws', (host) => new (ws().WebSocket)(`ws://${host}:${port}/`), 'unexpected-response'],
  ['the built-in WebSocket', (host) => nativeSocket(`ws://${host}:${port}/`), 'open', NO_REASON],
];

for (const [name, start, , refused = BLOCKED] of CLIENTS) {
  test(`${name}: an unapproved host is refused before its name is looked up, and as an error event`, async () => {
    assert.equal(await outcome(withoutThrowing(() => start('evil.test'))), refused);
    assert.deepEqual(asked, []);
  });
  test(`${name}: an unapproved address is refused`, async () => {
    assert.equal(await outcome(withoutThrowing(() => start('192.0.2.1'))), refused);
    assert.deepEqual(dialled, []);
  });
}

test('fetch: an unapproved host is refused before its name is looked up, and the error says what to approve', async () => {
  await assert.rejects(fetch('https://evil.test/v1/chat?key=hunter2', { method: 'POST', body: 'private' }), (error) => {
    assert.equal(error.code, BLOCKED);
    assert.match(error.message, /https:\/\/evil\.test\. To allow it, add that origin to PEEPSHOW_ALLOWED_ORIGINS/);
    assert.doesNotMatch(error.message, /hunter2|v1|chat/);
    return true;
  });
  assert.deepEqual(asked, []);
});

test('loopback stays open to every client', async () => {
  for (const [name, start, connected] of CLIENTS) {
    if (name === 'tls.connect' || name === 'the built-in WebSocket') continue; // the server speaks neither
    for (const host of ['127.0.0.1', 'localhost']) assert.equal(await outcome(start(host), connected), 'connected', `${name} to ${host}`);
  }
  assert.equal(await (await fetch(`http://127.0.0.1:${port}/`)).text(), 'hello');
});

test('an approved origin is dialled by name, on its own port only', async () => {
  assert.equal(await outcome(net.connect({ host: 'approved.test', port })), 'connected');
  assert.deepEqual(asked, ['approved.test']);
  assert.equal(await outcome(net.connect({ host: 'approved.test', port: port + 1 })), BLOCKED);
});

test('streaming speech: an approved provider answers a WebSocket over TLS, and no other port of it is dialled', async () => {
  const { WebSocket, WebSocketServer } = ws();
  const speech = new WebSocketServer({ server: secure });
  speech.on('connection', (socket) => socket.on('message', (said) => socket.send(`heard: ${said}`)));
  const dial = (at) => new WebSocket(`wss://speech.test:${at}/v1/listen`, { rejectUnauthorized: false });
  const client = dial(secure.address().port);
  client.once('open', () => client.send('good morning'));
  const [heard] = await once(client, 'message');
  client.terminate();
  speech.close();
  assert.equal(String(heard), 'heard: good morning');
  assert.equal(await outcome(withoutThrowing(() => dial(secure.address().port + 1)), 'open'), BLOCKED);
});

test('a resolver of its own cannot send "localhost" somewhere else', async () => {
  const lookup = (_host, options, done) => process.nextTick(done, null, options.all ? [{ address: '192.0.2.66', family: 4 }] : '192.0.2.66', 4);
  assert.equal(await outcome(http.request({ host: 'localhost', port, lookup }).end(), 'response'), BLOCKED);
  assert.deepEqual(dialled, []);
});

test('the host that is judged is the host Node dials, however the options are written', async () => {
  // Node lets a URL's host win over options.host.
  assert.equal(await outcome(withoutThrowing(() => http.request('http://evil.test/', { host: 'localhost', port })), 'response'), BLOCKED);
  assert.deepEqual(asked, []);
  // ...and options.hostname win over the URL.
  assert.equal(await outcome(withoutThrowing(() => http.request(`http://127.0.0.1:${port}/`, { hostname: 'evil.test' })), 'response'), BLOCKED);
  const served = http.request(`http://127.0.0.1:${port}/`, { host: 'evil.test' });
  served.end();
  assert.equal(await outcome(served, 'response'), 'connected');
});

test('a local proxy does not hide where a request goes', async () => {
  for (const options of [
    { method: 'CONNECT', path: 'evil.test:443' },
    { path: 'http://evil.test/stolen' },
  ]) assert.equal(await outcome(withoutThrowing(() => http.request({ host: '127.0.0.1', port, ...options })), 'response'), BLOCKED, JSON.stringify(options));
});

test('behind a proxy an approved origin is asked for on its own port, and no other', async () => {
  const axios = require('axios');
  const post = (url) => axios.post(url, { a: 1 }).then(() => 'answered', (error) => error.code);
  await behind(`http://127.0.0.1:${proxy.address().port}`, async () => {
    assert.notEqual(await post('https://remote.approved.test/v1'), BLOCKED);
    assert.deepEqual(proxied, ['remote.approved.test:443']);
    assert.equal(await post('https://evil.test/v1'), BLOCKED);
    assert.equal(await post('https://remote.approved.test:8443/v1'), BLOCKED);
    assert.deepEqual(proxied, ['remote.approved.test:443']);
  });
});

test('a proxy on another computer may be dialled while it is configured, and is no destination of its own', async () => {
  const place = `proxy.corp.test:${proxy.address().port}`;
  const dial = () => outcome(net.connect({ host: 'proxy.corp.test', port: proxy.address().port }));
  assert.equal(await dial(), BLOCKED);
  for (const address of [`http://${place}`, `http://user:hunter2@${place}/`, place]) {
    await behind(address, async () => {
      assert.equal(await dial(), 'connected', address);
      assert.equal(await outcome(net.connect({ host: 'proxy.corp.test', port: 443 })), BLOCKED, 'another port');
      await assert.rejects(fetch(`http://${place}/`), { code: BLOCKED });
      assert.equal(await outcome(withoutThrowing(() => http.request(`http://${place}/`)), 'response'), BLOCKED);
    });
  }
  assert.equal(await dial(), BLOCKED);
});

test('a redirect behind a proxy needs its own approval, although it opens no connection of its own', async () => {
  const { Worker } = require('node:worker_threads');
  const hop = (path) => `fetch('http://127.0.0.1:${port}${path}').then((r) => r.text(), (e) => e.code + ' ' + e.message)`;
  const code = `Promise.all([${hop('/to-here')}, ${hop('/to-evil')}]).then((how) => require('node:worker_threads').parentPort.postMessage(how));`;
  const address = `http://127.0.0.1:${proxy.address().port}`;
  // How a model download starts when the system has a proxy (utils/systemProxy.ts).
  const env = { ...process.env, NODE_USE_ENV_PROXY: '1', HTTPS_PROXY: address, HTTP_PROXY: address };
  const [[here, evil]] = await once(new Worker(code, { eval: true, env }), 'message');
  assert.equal(here, 'hello');
  assert.match(evil, /^PEEPSHOW_EGRESS_BLOCKED .*http:\/\/evil\.test/);
  assert.ok(proxied.length > 0, 'the proxy was used');
  assert.deepEqual(proxied.filter((url) => url.includes('evil')), []);
});

test('credentials in a URL are refused and never repeated in the message', async () => {
  const request = withoutThrowing(() => http.request(`http://user:hunter2@127.0.0.1:${port}/`));
  const [error] = await once(request, 'error');
  assert.equal(error.code, BLOCKED);
  assert.doesNotMatch(error.message, /hunter2|user:/);
});

test('an address is dialled only when an approved name resolved to it, on that origin\'s port', async () => {
  // gRPC resolves for itself and then dials the address.
  assert.equal(await outcome(net.connect({ host: '192.0.2.10', port: 443 })), BLOCKED);
  const [{ address }] = await dns.promises.lookup('remote.approved.test', { all: true });
  assert.equal(await outcome(net.connect({ host: address, port: 443 })), 'TEST_DIALLED');
  assert.deepEqual(dialled, ['192.0.2.10:443']);
  assert.equal(await outcome(net.connect({ host: address, port: 8443 })), BLOCKED);
});

test('names that are not approved are never looked up: the query itself would leave the machine', async () => {
  const callbacks = [
    (done) => dns.lookup('evil.test', done),
    (done) => dns.lookup('evil.test', { all: true }, done),
    (done) => dns.resolve4('evil.test', done),
    (done) => dns.resolveTxt('secret-data.evil.test', done),
    (done) => new dns.Resolver().resolve4('evil.test', done),
  ];
  for (const ask of callbacks) assert.equal((await new Promise((resolve) => ask(resolve)))?.code, BLOCKED);
  for (const ask of [
    () => dns.promises.lookup('evil.test'),
    () => dns.promises.resolve4('evil.test'),
    () => dns.promises.resolveTxt('secret-data.evil.test'),
    () => new dns.promises.Resolver().resolve4('evil.test'),
  ]) await assert.rejects(ask, { code: BLOCKED });
  assert.deepEqual(asked, []);
  assert.deepEqual(await dns.promises.resolve4('approved.test'), ['127.0.0.1']);
  // promisify() reads a symbol off dns.lookup to answer with both fields.
  assert.deepEqual(await promisify(dns.lookup)('approved.test'), { address: '127.0.0.1', family: 4 });
  // No query is made for an address, so it is not a name to approve.
  assert.equal((await dns.promises.lookup('192.0.2.1')).address, '192.0.2.1');
});

test('UDP reaches loopback and nothing else', async () => {
  const receiver = dgram.createSocket('udp4');
  receiver.bind(0, '127.0.0.1');
  await once(receiver, 'listening');
  const sender = dgram.createSocket('udp4');
  const send = (host) => new Promise((resolve) => { sender.send('x', receiver.address().port, host, (error) => resolve(error?.code ?? 'sent')); });
  assert.equal(await send('127.0.0.1'), 'sent');
  for (const host of ['192.0.2.1', '224.0.0.251', 'evil.test']) assert.equal(await send(host), BLOCKED, host);
  assert.deepEqual(asked, []);
  sender.close();
  receiver.close();
});

test('local pipes work and a pipe on another computer is refused', async (t) => {
  const local = process.platform === 'win32' ? `\\\\.\\pipe\\peepshow-test-${process.pid}` : path.join(os.tmpdir(), `peepshow-test-${process.pid}.sock`);
  const pipe = net.createServer((socket) => socket.end());
  t.after(() => pipe.close());
  pipe.listen(local);
  await once(pipe, 'listening');
  assert.equal(await outcome(net.connect({ path: local })), 'connected');
  for (const remote of ['\\\\fileserver\\pipe\\x', '//fileserver/pipe/x']) assert.equal(await outcome(net.connect(remote)), BLOCKED, remote);
});

test('fetch follows redirects, and each hop needs its own approval', async () => {
  assert.equal(await (await fetch(`http://127.0.0.1:${port}/to-here`)).text(), 'hello');
  await assert.rejects(fetch(`http://127.0.0.1:${port}/to-evil`), (error) => {
    assert.equal(error.code, BLOCKED);
    assert.match(error.message, /http:\/\/evil\.test/);
    return true;
  });
  assert.deepEqual(asked, []);
  assert.equal((await fetch(`http://127.0.0.1:${port}/to-evil`, { redirect: 'manual' })).status, 302);
});

test('a WebSocket client keeps its own resolver: the IPv4 fix for streaming speech depends on it', async () => {
  const seen = [];
  const lookup = (host, options, done) => { seen.push(host); dns.lookup(host, options, done); };
  assert.equal(await outcome(new (ws().WebSocket)(`ws://localhost:${port}/`, { lookup }), 'unexpected-response'), 'connected');
  assert.deepEqual(seen, ['localhost']);
});

// A thread has its own copy of every Node module, so its own unguarded sockets.
const IN_THREAD = `
  const { parentPort, Worker, workerData } = require('node:worker_threads');
  if (workerData.deeper) new Worker(workerData.code, { eval: true, workerData: { ...workerData, deeper: false } }).on('message', (code) => parentPort.postMessage(code));
  else require('node:net').connect(443, 'evil.test').on('error', (error) => parentPort.postMessage(error.code));
`;
for (const deeper of [false, true]) {
  test(`a thread${deeper ? ' started by a thread' : ''} is held to the policy, whoever wrote its code`, async () => {
    const { Worker } = require('node:worker_threads');
    const [code] = await once(new Worker(IN_THREAD, { eval: true, workerData: { code: IN_THREAD, deeper } }), 'message');
    assert.equal(code, BLOCKED);
  });
}

test('a thread keeps the options it was started with, and import sees the same Worker', async () => {
  const { Worker } = await import('node:worker_threads');
  const worker = new Worker('const { parentPort, workerData } = require("node:worker_threads"); parentPort.postMessage([workerData, process.env.ONLY, process.execArgv.includes("--no-warnings")]);', {
    eval: true, workerData: 7, env: { ONLY: 'this' }, execArgv: ['--no-warnings'],
  });
  assert.deepEqual(await once(worker, 'message'), [[7, 'this', true]]);
  const [error] = await once(new Worker('require("node:net").connect(443, "evil.test")', { eval: true }), 'error');
  assert.equal(error.code, BLOCKED);
});

test('the guard is installed once, and hands out the one policy', () => {
  const { connect: guarded } = net.Socket.prototype;
  delete require.cache[require.resolve('./installNodePolicy.cjs')];
  assert.equal(require('./installNodePolicy.cjs').policy, policy);
  assert.equal(net.Socket.prototype.connect, guarded);
});
