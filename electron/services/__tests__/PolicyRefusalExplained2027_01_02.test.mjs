// What a person reads when the network policy refused a request (2027-01-02).
//
// The policy's sentence names the origin and the setting that approves it. The
// AI libraries answer "Connection error." and keep the sentence in `cause`,
// and the app then blamed the provider, the key or the connection. With only a
// Groq key it said that no AI provider was set up. A question about a picture
// blamed the keys, and one to a server of the user's own said nothing at all.
//
// The compiled AI client with its real libraries, and the compiled calendar,
// against the real policy, with none of it approved. What is refused is refused
// before a name is looked up, so no network is needed.
//
// Platform: shared code without a platform branch; one run covers macOS and Windows.
//
// Run: npm run build:electron && node --test electron/services/__tests__/PolicyRefusalExplained2027_01_02.test.mjs
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import dns from 'node:dns';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const compiled = (file) => require(path.join(repo, 'dist-electron/electron', file));

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'peepshow-refusal-'));
process.on('exit', () => fs.rmSync(home, { recursive: true, force: true }));
const opened = [];
const electron = require.resolve('electron');
require.cache[electron] = {
  id: electron, filename: electron, loaded: true,
  exports: {
    app: { isReady: () => true, isPackaged: false, getPath: () => home, getVersion: () => '0.0.0-test', on() {} },
    safeStorage: { isEncryptionAvailable: () => false },
    BrowserWindow: { getAllWindows: () => [] },
    shell: { openExternal: async (url) => { opened.push(url); } },
    Notification: class { on() {} show() {} },
  },
};

const asked = [];
const lookup = dns.lookup;
dns.lookup = (host, options, callback) => {
  if (net.isIP(host)) return lookup(host, options, callback);
  asked.push(host);
  process.nextTick(callback ?? options, Object.assign(new Error('offline'), { code: 'ENOTFOUND' }));
};
for (const name of ['HTTPS_PROXY', 'https_proxy', 'HTTP_PROXY', 'http_proxy', 'ALL_PROXY', 'all_proxy']) delete process.env[name];
// One of the two addresses each calendar needs; nothing else.
process.env.PEEPSHOW_ALLOWED_ORIGINS = 'https://www.googleapis.com,https://login.microsoftonline.com';
const { policy } = require(path.join(repo, 'electron/security/installNodePolicy.cjs'));
const sentence = (origin) => policy.refusal(origin).message;

const { LLMHelper } = compiled('LLMHelper.js');
const { errorBehind, providerFailureUserMessage } = compiled('llm/providerErrorClassifier.js');
const { describeDirectAssistFailure, normalizeDirectAssistError } = compiled('direct-assist/errors.js');
const { policyRefusal } = await import('../../../src/lib/policyRefusal.mjs');

const KEY = 'sk-test-0000000000000000000000000000';
// [provider, the selected model, its key's place among LLMHelper's arguments, the origin to approve]
const PROVIDERS = [
  ['Gemini', 'gemini-3.6-flash', 0, 'https://generativelanguage.googleapis.com'],
  ['Groq', 'llama-3.3-70b-versatile', 4, 'https://api.groq.com'],
  ['OpenAI', 'gpt-5', 5, 'https://api.openai.com'],
  ['Claude', 'claude-sonnet-4-6', 6, 'https://api.anthropic.com'],
  ['DeepSeek', 'deepseek-flash', 7, 'https://api.deepseek.com'],
  ['NVIDIA NIM', 'nvidia_nim/meta/llama-3.3-70b-instruct', 8, 'https://integrate.api.nvidia.com'],
  ['a server of their own', 'mine', null, 'https://models.example'],
  ['one on their own network', 'mine', null, 'http://192.168.1.20:1234'],
];
const server = (id, origin) => ({ id, name: 'Mine', multimodal: true, curlCommand: `curl ${origin}/v1/chat/completions -H "Content-Type: application/json" -d '{"model":"m","messages":[{"role":"user","content":[{"type":"text","text":"{{TEXT}}"},{"type":"image_url","image_url":{"url":"data:image/png;base64,{{IMAGE_BASE64}}"}}]}]}'` });
/** The AI client with one key, or with one server of the user's own. */
function clientFor(model, place, origin) {
  const keys = []; keys[0] = undefined; keys[1] = false;
  if (place !== null) keys[place] = KEY;
  const ai = new LLMHelper(...keys);
  ai.setModel(model, place !== null ? [] : [server(model, origin)]);
  return ai;
}
const picture = path.join(home, 'picture.png');
fs.writeFileSync(picture, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'));

describe('an AI provider that is not approved', { concurrency: true }, () => {
  for (const [name, model, place, origin] of PROVIDERS) {
    test(`${name}: the answer says to approve ${origin}`, { timeout: 30_000 }, async () => {
      const ai = clientFor(model, place, origin);
      const error = await (async () => { for await (const token of ai.streamChat('Say hello')) assert.fail(`it answered: ${token}`); })().then(() => assert.fail('it ended without an error'), (thrown) => thrown);
      assert.equal(providerFailureUserMessage(error), sentence(origin));
      // The direct-ask notice: who could not be reached, and why.
      assert.deepEqual(describeDirectAssistFailure(error), { unreachable: true, detail: sentence(origin) });
      assert.equal(normalizeDirectAssistError(error).retryable, false, 'asking again cannot help');
    });
    test(`${name}: so does the answer to a question about a past meeting`, { timeout: 30_000 }, async () => {
      const ai = clientFor(model, place, origin);
      let answer = '';
      for await (const token of ai.streamChatWithGemini('What about the budget?', undefined, 'We spoke about the budget.')) answer += token;
      assert.equal(answer, sentence(origin));
    });
    test(`${name}: and the answer to a question about a picture, which is not asked twice`, { timeout: 30_000 }, async () => {
      const ai = clientFor(model, place, origin);
      const tried = [];
      const note = ai.noteAnsweringAi;
      ai.noteAnsweringAi = function (signal, rung, ...rest) { tried.push(`${rung} ${rest[0]}`); return note.call(this, signal, rung, ...rest); };
      let answer = '';
      for await (const token of ai.streamChat('What is on the screen?', [picture])) answer += token;
      assert.equal(answer, sentence(origin));
      assert.deepEqual(tried, [...new Set(tried)]);
    });
  }
});

// Once another provider's address is approved, the user's words go to a company
// they did not select. So that address is never the one to name.
describe('with more providers set up, it is the address of the selected model', { concurrency: true }, () => {
  const GIVE = {
    Natively: (ai) => ai.setNativelyKey('natively_sk_made_up'),
    OpenRouter: (ai) => ai.setOpenrouterApiKey(KEY),
    OpenCode: (ai) => ai.setOpencodeConfig(KEY, { 'gpt-5': { api: 'chat-completions', baseUrl: 'https://opencode.ai/inference/openai/v1', vision: true } }),
  };
  function clientWith(providers, model, servers = []) {
    const keys = []; keys[1] = false;
    for (const [name, , place] of PROVIDERS) if (place !== null && providers.includes(name)) keys[place] = KEY;
    const ai = new LLMHelper(...keys);
    for (const [name, give] of Object.entries(GIVE)) if (providers.includes(name)) give(ai);
    ai.setModel(model, servers);
    return ai;
  }
  const all = async (stream) => { let answer = ''; for await (const token of stream) answer += token; return answer; };
  /** What the user reads in each place. */
  const PLACES = {
    'a live question or button': (ai) => all(ai.streamChat('Say hello')).catch(providerFailureUserMessage),
    'a question about a past meeting': (ai) => all(ai.streamChatWithGemini('What about the budget?', undefined, 'We spoke about the budget.')),
    'a question about a picture': (ai) => all(ai.streamChat('What is on the screen?', [picture])),
    'the notes of a meeting': (ai) => ai.generateMeetingSummary('Write notes.', 'Ann: hello. Ben: we ship on Friday.').catch(policyRefusal),
  };
  const mine = [server('mine', 'https://models.example')];
  const SETUPS = [
    // [selected, its model, its origin, the keys, servers of the user's own]
    ['Gemini', 'gemini-3.8-flash', 'https://generativelanguage.googleapis.com', ['Gemini', 'Natively', 'OpenAI'], mine],
    ['Groq', 'qwen/qwen3.8-27b', 'https://api.groq.com', ['Groq', 'Gemini', 'Natively'], mine],
    ['OpenAI', 'gpt-5', 'https://api.openai.com', ['OpenAI', 'Natively', 'Gemini', 'Claude']],
    ['Claude', 'claude-sonnet-4-6', 'https://api.anthropic.com', ['OpenAI', 'Claude', 'Gemini']],
    ['OpenRouter', 'openrouter/qwen/qwen3.5-9b', 'https://openrouter.ai', ['OpenRouter', 'Gemini', 'OpenAI']],
    ['OpenCode', 'opencode/gpt-5', 'https://opencode.ai', ['OpenCode', 'Gemini', 'OpenAI']],
    ['Natively', 'natively', 'https://natively-disabled.invalid', ['Natively', 'Gemini', 'Groq']],
    ['a server of their own', 'mine', 'https://models.example', ['OpenAI', 'Gemini', 'Natively'], mine],
  ];
  for (const [name, model, origin, keys, servers] of SETUPS) for (const [place, read] of Object.entries(PLACES)) {
    test(`${name}: ${place}, three times in a row`, { timeout: 60_000 }, async () => {
      const ai = clientWith(keys, model, servers);
      for (let time = 1; time <= 3; time++) assert.equal(await read(ai), sentence(origin), `time ${time}`);
    });
  }

  test('a picture that the selected model cannot read: it is the one that was asked for it', { timeout: 60_000 }, async () => {
    const ai = clientWith(['DeepSeek', 'Gemini'], 'deepseek-v4-pro');
    for (let time = 1; time <= 2; time++) assert.equal(await PLACES['a question about a picture'](ai), sentence('https://generativelanguage.googleapis.com'), `time ${time}`);
  });

  for (const [place, read] of Object.entries(PLACES)) {
    test(`the selected model has no key: ${place} names the one that was asked first`, { timeout: 60_000 }, async () => {
      const ai = clientWith(['Gemini'], 'gpt-5', mine);
      for (let time = 1; time <= 2; time++) assert.equal(await read(ai), sentence('https://generativelanguage.googleapis.com'), `time ${time}`);
    });
  }

  // A stand-in that is not approved, or that cannot answer either, is not the reason.
  for (const [name, model, variable, keys, standIn] of [
    ['OpenAI', 'gpt-5.5', 'OPENAI_BASE_URL', ['OpenAI', 'Gemini'], 'Gemini, which is not approved'],
    ['Groq', 'qwen/qwen3.8-27b', 'GROQ_BASE_URL', ['Groq'], 'a server of their own that has no such model'],
  ]) {
    test(`${name} rejects the key, and after it comes ${standIn}: a live question or button says what ${name} said`, { timeout: 60_000 }, async () => {
      const answering = async (status, message, code) => {
        const local = http.createServer((request, response) => request.resume().on('end', () => response.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify({ error: { message, code } }))));
        await new Promise((ready) => local.listen(0, '127.0.0.1', ready));
        return Object.assign(local, { url: `http://127.0.0.1:${local.address().port}` });
      };
      const rejects = await answering(401, 'Incorrect API key provided', 'invalid_api_key');
      const without = await answering(404, 'model "m" not found, try pulling it first');
      try {
        process.env[variable] = `${rejects.url}/v1`;
        const ai = clientWith(keys, model, [server('mine', without.url)]);
        delete process.env[variable];
        const error = await all(ai.streamChat('Say hello')).then((answer) => assert.fail(`it answered: ${answer}`), (thrown) => thrown);
        assert.match(errorBehind(error).message, /Incorrect API key provided/);
        assert.match(providerFailureUserMessage(error), /looks like an API key or permission issue/);
      } finally { for (const local of [rejects, without]) { local.closeAllConnections(); local.close(); } }
    });
  }

  // Approved here, and then not reached: there is no network.
  const APPROVED = 'https://www.googleapis.com';
  for (const [name, model, variable, keys, servers] of [
    ['Gemini', 'gemini-3.8-flash', 'GOOGLE_GEMINI_BASE_URL', ['Gemini', 'Natively', 'OpenAI'], mine],
    ['Groq', 'qwen/qwen3.8-27b', 'GROQ_BASE_URL', ['Groq', 'Gemini', 'Natively'], mine],
    ['a server of their own', 'mine', null, ['OpenAI', 'Gemini', 'Natively'], [server('mine', APPROVED)]],
  ]) for (const [place, read] of Object.entries(PLACES)) {
    if (name === 'Gemini' && place === 'the notes of a meeting') continue; // it waits for half a minute between its tries
    test(`${name}, approved but not reached: ${place} names none`, { timeout: 60_000 }, async () => {
      if (variable) process.env[variable] = APPROVED;
      const ai = clientWith(keys, model, servers);
      if (variable) delete process.env[variable];
      for (let time = 1; time <= 2; time++) assert.equal(policyRefusal(await read(ai)), null, `time ${time}`);
    });
  }
});

test('once the address of a server is corrected, the new one is asked at once', { timeout: 60_000 }, async () => {
  const local = http.createServer((request, response) => {
    let body = ''; request.on('data', (part) => { body += part; }).on('end', () => {
      if (!body) response.end('{"data":[]}'); // its list of models
      else if (JSON.parse(body).stream) response.end('data: {"choices":[{"delta":{"content":"Hello."}}]}\n\ndata: [DONE]\n\n');
      else response.end('{"choices":[{"message":{"content":"Hello."}}]}');
    });
  });
  await new Promise((ready) => local.listen(0, '127.0.0.1', ready));
  const [wrong, right] = ['http://192.168.1.20:1234', `http://127.0.0.1:${local.address().port}`];
  const ask = async (ai) => { let answer = ''; for await (const token of ai.streamChat('Say hello')) answer += token; return answer; };
  try {
    for (const [name, model, save] of [
      ['a server of their own', 'mine', (ai, origin) => ai.setOwnServers([server('mine', origin)])],
      ['9Router', 'ninerouter/openai/gpt-5', (ai, origin) => ai.setNinerouterConfig('', `${origin}/v1`)],
    ]) {
      const ai = new LLMHelper();
      save(ai, wrong);
      ai.setModel(model, [server('mine', wrong)]);
      for (let time = 1; time <= 2; time++) assert.equal(await ask(ai).catch(providerFailureUserMessage), sentence(wrong), name);
      save(ai, right);
      assert.equal(await ask(ai).catch(providerFailureUserMessage), 'Hello.', name);
    }
  } finally { local.closeAllConnections(); local.close(); }
});

test('a picture that only a server of their own may read says so too', { timeout: 30_000 }, async () => {
  const settings = compiled('services/SettingsManager.js').SettingsManager.getInstance();
  settings.setScreenUnderstandingMode('private_vision');
  try {
    let answer = '';
    for await (const token of clientFor('mine', null, 'http://192.168.1.20:1234').streamChat('What is on the screen?', [picture])) answer += token;
    assert.equal(answer, sentence('http://192.168.1.20:1234'));
  } finally { settings.setScreenUnderstandingMode('vision_first'); }
});

test('a model that may not be downloaded says so', () => {
  const { describeModelTransferFailure } = compiled('services/extensions/modelTransferFailure.js');
  const { describeLocalModelLoadFailure, isCorruptModelFailure } = compiled('audio/whisper/loadFailure.js');
  const blocked = sentence('https://huggingface.co');
  assert.equal(describeModelTransferFailure('Qwen', blocked, 'download').message, `Qwen could not be downloaded. ${blocked}`);
  assert.equal(describeModelTransferFailure('Qwen', blocked, 'repair').message, `Some of Qwen's files are damaged and could not be downloaded again. ${blocked}`);
  assert.equal(describeLocalModelLoadFailure(`Failed to load model: ${blocked}`), `The local model could not be downloaded. ${blocked}`);
  assert.equal(isCorruptModelFailure(`Failed to load model: ${blocked}`), false, 'a refusal never deletes a model');
});

test('a calendar says so before the browser opens', async () => {
  process.env.GOOGLE_CALENDAR_CLIENT_ID = 'id.apps.googleusercontent.com';
  process.env.GOOGLE_CALENDAR_CLIENT_SECRET = 'secret';
  const { CalendarManager } = compiled('services/CalendarManager.js');
  const { MicrosoftCalendarProvider } = compiled('services/calendar/providers/MicrosoftCalendarProvider.js');
  const { IcsCalendarProvider } = compiled('services/calendar/providers/IcsCalendarProvider.js');
  const deps = { fetch: globalThis.fetch, now: Date.now, openExternal: (url) => opened.push(url), userDataDir: home, safeStorage: { isEncryptionAvailable: () => false }, knownSelfEmails: () => [], onConnectionChanged() {} };
  process.env.MICROSOFT_CALENDAR_CLIENT_ID = '00000000-0000-0000-0000-000000000000';

  // Each ends at once, or as soon as it opened a browser it should not have.
  const reason = async (connecting) => {
    const browser = new Promise((_, no) => { const poll = setInterval(() => { if (opened.length) { clearInterval(poll); no(new Error(`opened ${new URL(opened.pop()).origin}`)); } }, 20); connecting.finally(() => clearInterval(poll)).catch(() => {}); });
    return Promise.race([connecting, browser]).then(() => 'connected', (error) => error.message);
  };
  assert.equal(await reason(CalendarManager.getInstance().startAuthFlow()), sentence('https://oauth2.googleapis.com'));
  // The sign-in is approved here, the events are not: signing in would lead nowhere.
  assert.equal(await reason(new MicrosoftCalendarProvider(deps).connect()), sentence('https://graph.microsoft.com'));
  assert.equal(await reason(new IcsCalendarProvider(deps).connect('https://calendar.example.com/private.ics')), sentence('https://calendar.example.com'));
});

/** Antigravity with these tokens stored. */
function antigravity(tokens) {
  const service = compiled('services/AntigravityService.js').AntigravityService.getInstance();
  service.getCredentialsManager = () => ({ getAntigravityOAuthTokens: () => tokens, setAntigravityOAuthTokens: () => true, clearAntigravityOAuthTokens: () => true });
  service.initialize();
  return service;
}
test('the Antigravity sign-in says so before the browser opens', async () => {
  const service = antigravity(null);
  // Ends the sign-in if it opened a browser it should not have.
  const poll = setInterval(() => { if (opened.length) { opened.pop(); service.cancelLogin(); } }, 20);
  try {
    await assert.rejects(service.startLogin(), { message: sentence('https://oauth2.googleapis.com') });
    assert.equal(service.getStatus().error, sentence('https://oauth2.googleapis.com'), 'the card in Settings');
  } finally { clearInterval(poll); service.dispose(); }
});
test('and so does a request to Antigravity once signed in', async () => {
  const service = antigravity({ accessToken: 'made-up', refreshToken: 'made-up', expiresAt: Date.now() + 3_600_000, projectId: 'made-up' });
  try {
    await assert.rejects(service.getModels(true), { message: sentence('https://daily-cloudcode-pa.googleapis.com') });
  } finally { service.dispose(); }
});

test('a re-ranker says so, and is not asked again in vain', async () => {
  const { OpenRouterReranker } = compiled('services/reranking/OpenRouterReranker.js');
  const { HOSTED_RERANK_PROVIDERS } = compiled('rag/hostedRerankProviders.js');
  for (const { id, baseUrl } of [...Object.values(HOSTED_RERANK_PROVIDERS).filter((p) => p.id !== 'natively'), { id: 'custom', baseUrl: 'http://192.168.1.20:1234' }]) {
    let asks = 0;
    const reranker = new OpenRouterReranker({
      providerId: id, baseUrl, getApiKey: () => 'made-up', getModel: () => 'm', fetchImpl: (...args) => { asks++; return fetch(...args); },
    });
    await assert.rejects(reranker.rerankOrThrow('budget', ['a', 'b']), { kind: 'network', message: sentence(new URL(baseUrl).origin) }, id);
    assert.equal(asks, 1, id);
  }
});

test('the test of an NVIDIA speech key says so, and opens no connection', async () => {
  const { probeNvidiaNimStt } = compiled('audio/nvidiaNimSttProbe.js');
  let opens = 0;
  const open = () => { opens++; throw new Error('Name resolution failed for target dns:grpc.nvcf.nvidia.com:443'); };
  assert.deepEqual(await probeNvidiaNimStt('made-up', undefined, open), { success: false, error: sentence('https://grpc.nvcf.nvidia.com') });
  assert.equal(opens, 0);
});

test('sharing notes by link says so: the link is made on a server this build never asks', async () => {
  const { createShareLink, revokeShareLink } = compiled('services/outputs/shareLink.js');
  const { nativelyApiBase } = compiled('services/nativelyApiBase.js');
  const server = { apiBase: nativelyApiBase({}) };
  const blocked = sentence('https://natively-disabled.invalid');
  assert.deepEqual(await createShareLink({ title: 'Notes' }, server), { ok: false, kind: 'network', message: blocked });
  assert.deepEqual(await revokeShareLink('AbCdEfGhIjKl', 'token', server), { ok: false, kind: 'network', message: blocked });
});

// What a handler throws is in RefusedLinkExplained2027_01_02.test.mjs, which drives the real ones.
test('main puts it into the errors it sends to a window', () => {
  const ipc = fs.readFileSync(path.join(repo, 'electron/ipcHandlers.ts'), 'utf8');
  assert.match(ipc, /const said = errorText\(streamError\)/, 'the chat');
  assert.equal(ipc.match(/send\('rag:stream-error', \{[^}]*error: errorText\(error\) \}\)/g)?.length, 2, 'both meeting searches');
  assert.match(ipc, /send\('gemini-stream-error', errorText\(err\)/, 'the phone');
});

test('nobody was looked up but the approved one', () => assert.deepEqual([...new Set(asked)], ['www.googleapis.com']));
