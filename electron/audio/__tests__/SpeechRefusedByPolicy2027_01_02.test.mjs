// A speech provider whose server is not approved (2027-01-02).
//
// The network policy refuses it before anything leaves. Nobody was told: the
// overlay said "reconnecting", then blamed the provider. Deepgram's built-in
// WebSocket and the gRPC clients of Google and NVIDIA drop the reason, and
// OpenAI first went through all its models, 17 s, before it said anything.
//
// The compiled classes against the real policy with nothing approved. What is
// refused is refused before a name is looked up, so no network is needed.
//
// Platform: shared code without a platform branch; one run covers macOS and Windows.
//
// Run: npm run build:electron && node --test electron/audio/__tests__/SpeechRefusedByPolicy2027_01_02.test.mjs
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import dns from 'node:dns';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { generateKeyPairSync } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const compiled = (name) => require(path.join(repo, 'dist-electron/electron/audio', `${name}.js`))[name];

const asked = [];
dns.lookup = (host, options, callback) => { asked.push(host); process.nextTick(callback ?? options, Object.assign(new Error('offline'), { code: 'ENOTFOUND' })); };
delete process.env.PEEPSHOW_ALLOWED_ORIGINS;
for (const name of ['HTTPS_PROXY', 'https_proxy', 'HTTP_PROXY', 'http_proxy', 'ALL_PROXY', 'all_proxy']) delete process.env[name];
require(path.join(repo, 'electron/security/installNodePolicy.cjs'));
const { classifySttError } = await import('../sttErrorClassifier.mjs');
const { isTerminalSttError } = require(path.join(repo, 'dist-electron/electron/audio/sttFailover.js'));

/** A service account nobody issued: it signs, and no server knows it. */
function googleCredentials(t) {
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } });
  const file = path.join(fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'peepshow-stt-')), 'account.json');
  fs.writeFileSync(file, JSON.stringify({ type: 'service_account', project_id: 'p', private_key_id: 'k', private_key: privateKey, client_email: 'a@p.iam.gserviceaccount.com', client_id: '1', token_uri: 'https://oauth2.googleapis.com/token' }));
  t.after(() => fs.rmSync(path.dirname(file), { recursive: true, force: true }));
  return file;
}

// [provider, how main makes one, the origin to approve]
const PROVIDERS = [
  ['Deepgram', () => new (compiled('DeepgramStreamingSTT'))('k'), 'https://api.deepgram.com'],
  ['Soniox', () => new (compiled('SonioxStreamingSTT'))('k'), 'https://stt-rt.soniox.com'],
  ['ElevenLabs', () => new (compiled('ElevenLabsStreamingSTT'))('k'), 'https://api.elevenlabs.io'],
  ['OpenAI', () => new (compiled('OpenAIStreamingSTT'))('k'), 'https://api.openai.com'],
  ['Qwen', () => new (compiled('QwenRealtimeSTT'))('k'), 'https://dashscope.aliyuncs.com'],
  ['Groq', () => new (compiled('RestSTT'))('groq', 'k'), 'https://api.groq.com'],
  ['NVIDIA NIM', () => new (compiled('NvidiaNimStreamingSTT'))('k'), 'https://grpc.nvcf.nvidia.com'],
  ['Google', (t) => { const stt = new (compiled('GoogleSTT'))(); stt.setCredentials(googleCredentials(t)); return stt; }, 'https://speech.googleapis.com'],
  ['Natively', () => new (compiled('NativelyProSTT'))('natively_sk_x', 'system'), 'https://api.natively.software'],
];

const speech = Buffer.alloc(3200);
for (let i = 0; i < speech.length; i += 2) speech.writeInt16LE(Math.round(8000 * Math.sin(i / 20)), i);

describe('a speech provider that is not approved', { concurrency: true }, () => {
  for (const [name, make, origin] of PROVIDERS) {
    test(`${name} says so at once, and naming ${origin} is the last thing it does`, { timeout: 20_000 }, async (t) => {
      const stt = make(t);
      const errors = [];
      // What main does with the verdict (main.ts, stt.on('error')).
      stt.on('error', (error) => { errors.push(error); if (classifySttError(error).kind === 'blocked') stt.stop(); });
      stt.setSampleRate?.(16_000);
      const started = Date.now();
      stt.start();
      const talking = setInterval(() => { stt.write(speech); stt.notifySpeechEnded?.(); }, 100);
      t.after(() => { clearInterval(talking); stt.stop(); });
      while (!errors.some((error) => classifySttError(error).kind === 'blocked') && Date.now() - started < 4000) await new Promise((resolve) => setTimeout(resolve, 20));

      const verdict = classifySttError(errors.at(-1));
      assert.equal(verdict.kind, 'blocked', `it said: ${errors.map((error) => error.message).join(' | ') || 'nothing'}`);
      assert.ok(verdict.errorMessage.startsWith(`Peepshow's network policy blocked ${origin}`), verdict.errorMessage);
      assert.doesNotMatch(verdict.errorMessage, /PEEPSHOW_EGRESS_BLOCKED/, 'the code helps nobody who reads it');
      assert.equal(isTerminalSttError(errors.at(-1)), true, 'a stand-in with the same trouble is not tried three times');
      const before = errors.length;
      await new Promise((resolve) => setTimeout(resolve, 3000));
      assert.equal(errors.length, before, 'it goes on trying');
    });
  }
  test('nothing was looked up', { timeout: 20_000 }, async () => {
    await new Promise((resolve) => setTimeout(resolve, 8000));
    assert.deepEqual(asked, []);
  });
});

test('main shows a refusal as final and stops the provider', () => {
  const main = fs.readFileSync(path.join(repo, 'electron/main.ts'), 'utf8');
  const handler = main.slice(main.indexOf("stt.on('error', (raw: unknown) => {"), main.indexOf('// A local model that is merely behind'));
  assert.match(handler, /const isBlocked = verdict\.kind === 'blocked';/);
  assert.match(handler, /if \(isAuthError \|\| isLocalSttUnavailable \|\| isBlocked\) \{[\s\S]*state: 'failed'[\s\S]*if \(isBlocked\) stt\.stop\(\);\s*return;/);
});
