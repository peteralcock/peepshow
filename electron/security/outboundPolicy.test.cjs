'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createOutboundPolicy, allowChromiumUrl, chromiumResolverRules } = require('./outboundPolicy.cjs');

test('offline by default: only loopback network destinations', () => {
  const p = createOutboundPolicy();
  for (const u of ['http://127.0.0.1:11434/api/chat','http://localhost:5180','ws://127.0.0.1:10086/ws','http://[::1]:8888','http://0.0.0.0:8080/v1']) assert.equal(p.allows(u), true, u);
  for (const u of ['https://api.openai.com/v1/chat/completions','https://127.0.0.1.evil.test','https://10.1.1.1','file:///tmp/test','https://localhost@evil.test','http://0.0.0.1:8080','http://[::]:8080','http://0.0.0.0.evil.test','https://bad.test','https://api.natively.software']) assert.equal(p.allows(u), false, u);
});
test('explicit exact HTTPS origin; no wildcard, path, port or deny-list override', () => {
  const p = createOutboundPolicy('https://api.openai.com, wss://other.test:444 https://api.natively.software https://www.googletagmanager.com https://example.test/path http://unsafe.test');
  assert.equal(p.allows('https://api.openai.com/v1/chat/completions'), true);
  assert.equal(p.allows('wss://other.test:444/socket'), true);
  for (const u of ['https://api.openai.com.evil.test','https://api.openai.com:8443','https://other.test','https://api.natively.software','https://api.natively.software.','https://www.googletagmanager.com','https://example.test/path','http://unsafe.test','https://api.openai.com@bad.test']) assert.equal(p.allows(u), false, u);
});
test('a wildcard is not an origin: it would open Chromium\'s resolver to every name it matches', () => {
  const p = createOutboundPolicy('https://*.openai.com https://* https://api.openai.com');
  assert.deepEqual(p.approvedHosts(), ['api.openai.com']);
  assert.equal(p.allows('https://other.openai.com'), false);
});
test('an entry that approves nothing is reported, without repeating what it holds', () => {
  assert.deepEqual(createOutboundPolicy('https://api.openai.com').problems, []);
  const { problems } = createOutboundPolicy('https://api.openai.com, api.groq.com https://user:hunter2@a.test https://b.test/v1 http://c.test https://api.natively.software');
  assert.deepEqual(problems.map(line => Number(/entry (\d)/.exec(line)[1])), [2, 3, 4, 5, 6]);
  assert.match(problems[0], /https origin/);
  assert.match(problems[4], /always refused/);
  assert.doesNotMatch(problems.join(), /hunter2|groq|v1/);
});
test('a refusal says why: what to approve, or that it cannot be approved', () => {
  const p = createOutboundPolicy('https://api.openai.com');
  const why = url => p.refusal(url)?.message;
  assert.equal(why('https://api.openai.com/v1'), undefined);
  assert.match(why('https://api.groq.com/openai/v1?key=hunter2'), /blocked https:\/\/api\.groq\.com\. To allow it, add that origin/);
  assert.match(why('http://192.168.1.10:11434'), /blocked http:\/\/192\.168\.1\.10:11434: only https origins/);
  assert.match(why('https://api.natively.software/v1'), /always refused/);
  assert.match(why('https://user:hunter2@api.openai.com'), /without credentials/);
  assert.doesNotMatch(why('https://user:hunter2@api.openai.com'), /hunter2/);
  // A connection tells its port, not its scheme.
  assert.match(p.endpointRefusal('evil.test', 80).message, /blocked http:\/\/evil\.test: only https/);
  assert.match(p.endpointRefusal('evil.test', 8443).message, /blocked https:\/\/evil\.test:8443\. To allow it/);
});
test('Chromium loads local assets but protects HTTP and websocket egress', () => {
  const p = createOutboundPolicy('https://api.openai.com');
  assert.equal(allowChromiumUrl(p, 'file:///app/index.html'), true);
  assert.equal(allowChromiumUrl(p, 'data:image/png;base64,AA'), true);
  assert.equal(allowChromiumUrl(p, 'wss://api.openai.com/v1/realtime'), true);
  assert.equal(allowChromiumUrl(p, 'https://remote-image.test/pixel'), false);
  assert.equal(allowChromiumUrl(p, 'https://api.natively.software'), false);
});

test('a file URL that names another computer is a network request: Windows signs in to it', () => {
  const p = createOutboundPolicy();
  for (const local of ['file:///app/index.html', 'file:///C:/Program%20Files/Peepshow/index.html', 'file://C:\\Users\\me\\dist\\index.html?window=notes', 'file://localhost/app/index.html']) assert.equal(allowChromiumUrl(p, local), true, local);
  for (const remote of ['file://attacker.test/share/x.png', 'file:////attacker.test/share/x.png', 'file:///\\\\attacker.test\\share\\x.png', 'file:\\\\attacker.test\\share\\x.png', 'file://192.0.2.1/share/x.png']) assert.equal(allowChromiumUrl(p, remote), false, remote);
});
test('the app itself may be started from a network share', () => {
  const p = createOutboundPolicy();
  for (const folder of ['\\\\Server\\Apps\\Peepshow', '\\\\wsl.localhost\\Ubuntu\\peepshow']) {
    const page = 'file://' + folder + '\\dist\\index.html?window=notes';
    assert.equal(allowChromiumUrl(p, page), false);
    assert.equal(allowChromiumUrl(p, page, folder), true, page);
    assert.equal(allowChromiumUrl(p, new URL(page).href, folder), true);
    assert.equal(allowChromiumUrl(p, 'file:' + folder + '\\dist\\index.html', folder), true, 'as Chromium writes it');
    assert.equal(allowChromiumUrl(p, 'file://' + folder + '-evil\\x.png', folder), false);
    assert.equal(allowChromiumUrl(p, 'file://attacker.test/share/x.png', folder), false);
  }
  assert.equal(allowChromiumUrl(p, 'file://attacker.test/share/x.png', '/opt/Peepshow'), false);
});

test('Chromium resolves this machine and the approved hosts, and no other name', () => {
  assert.equal(chromiumResolverRules(createOutboundPolicy('https://api.openai.com https://other.test:444')),
    'MAP * ~NOTFOUND , EXCLUDE localhost , EXCLUDE 127.0.0.1 , EXCLUDE [::1] , EXCLUDE api.openai.com , EXCLUDE other.test');
});

test('ws completes a loopback upgrade', { timeout: 5000 }, async t => {
  const { once } = require('node:events');
  const { WebSocket, WebSocketServer } = require('ws');
  require('./installNodePolicy.cjs');
  const server = new WebSocketServer({ host: '127.0.0.1', port: 0 });
  t.after(() => {
    for (const client of server.clients) client.terminate();
    server.close();
  });
  await once(server, 'listening');
  const client = new WebSocket('ws://127.0.0.1:' + server.address().port + '/stream');
  t.after(() => client.terminate());
  await once(client, 'open');
  assert.equal(client.readyState, WebSocket.OPEN);
  client.close();
  await once(client, 'close');
});
