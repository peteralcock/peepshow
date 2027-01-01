'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createOutboundPolicy, guardNodeRequests, guardedFetch, allowChromiumUrl } = require('./outboundPolicy.cjs');

test('offline by default: only loopback network destinations', () => {
  const p = createOutboundPolicy();
  for (const u of ['http://127.0.0.1:11434/api/chat','http://localhost:5180','ws://127.0.0.1:10086/ws','http://[::1]:8888']) assert.equal(p.allows(u), true, u);
  for (const u of ['https://api.openai.com/v1/chat/completions','https://127.0.0.1.evil.test','https://10.1.1.1','file:///tmp/test','https://localhost@evil.test','https://bad.test','https://api.natively.software']) assert.equal(p.allows(u), false, u);
});
test('explicit exact HTTPS origin; no wildcard, path, port or deny-list override', () => {
  const p = createOutboundPolicy('https://api.openai.com, wss://other.test:444 https://api.natively.software https://www.googletagmanager.com https://example.test/path http://unsafe.test');
  assert.equal(p.allows('https://api.openai.com/v1/chat/completions'), true);
  assert.equal(p.allows('wss://other.test:444/socket'), true);
  for (const u of ['https://api.openai.com.evil.test','https://api.openai.com:8443','https://other.test','https://api.natively.software','https://api.natively.software.','https://www.googletagmanager.com','https://example.test/path','http://unsafe.test','https://api.openai.com@bad.test']) assert.equal(p.allows(u), false, u);
});
test('fetch policy does not call transport for blocked endpoints and refuses redirect follows', async () => {
  const seen = [];
  const p = createOutboundPolicy('https://api.openai.com');
  const f = guardedFetch(p, async (...args) => { seen.push(args); return { ok: true }; });
  await assert.rejects(f('https://evil.test', {method: 'POST',body:'private'}), {code:'PEEPSHOW_EGRESS_BLOCKED'});
  assert.equal(seen.length, 0);
  await f(new Request('https://api.openai.com/v1/models'), {redirect:'follow'});
  assert.equal(seen[0][1].redirect, 'error');
  await f('https://api.openai.com', {redirect:'manual'});
  assert.equal(seen[1][1].redirect, 'manual');
});
test('Node http/https string, URL, options and overridden destinations are guarded', () => {
  const seen = [];
  const fake = () => ({ request(...a) { seen.push(a); }, get(...a) { seen.push(a); } });
  const http = fake(), https = fake();
  guardNodeRequests(createOutboundPolicy('https://api.openai.com'), http, https);
  https.request('https://api.openai.com/v1/models');
  http.get({hostname:'127.0.0.1',port:11434});
  assert.equal(seen.length, 2);
  for (const call of [
    () => https.get('https://evil.test'),
    () => https.get('https://username:secret@api.openai.com'),
    () => https.request(new URL('https://api.openai.com'), {hostname:'evil.test'}),
    () => http.request({hostname:'localhost',port:8080,path:'https://evil.test'}),
    () => https.request({hostname:'api.openai.com',port:444}),
  ]) assert.throws(call, { code:'PEEPSHOW_EGRESS_BLOCKED' });
  assert.equal(seen.length, 2);
});
test('Chromium loads local assets but protects HTTP and websocket egress', () => {
  const p = createOutboundPolicy('https://api.openai.com');
  assert.equal(allowChromiumUrl(p, 'file:///app/index.html'), true);
  assert.equal(allowChromiumUrl(p, 'data:image/png;base64,AA'), true);
  assert.equal(allowChromiumUrl(p, 'wss://api.openai.com/v1/realtime'), true);
  assert.equal(allowChromiumUrl(p, 'https://remote-image.test/pixel'), false);
  assert.equal(allowChromiumUrl(p, 'https://api.natively.software'), false);
});
