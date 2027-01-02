// What a person reads when the network policy refused a request (2027-01-02).
//
// The policy's sentence names the origin and the setting that approves it. The
// AI libraries answer "Connection error." and keep the sentence in `cause`,
// and the app then blamed the provider, the key or the connection. With only a
// Groq key it said that no AI provider was set up.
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
const { providerFailureUserMessage } = compiled('llm/providerErrorClassifier.js');
const { describeDirectAssistFailure, normalizeDirectAssistError } = compiled('direct-assist/errors.js');

const KEY = 'sk-test-0000000000000000000000000000';
// [provider, the selected model, its key's place among LLMHelper's arguments, the origin to approve]
const PROVIDERS = [
  ['Gemini', 'gemini-3.6-flash', 0, 'https://generativelanguage.googleapis.com'],
  ['Groq', 'llama-3.3-70b-versatile', 4, 'https://api.groq.com'],
  ['OpenAI', 'gpt-5', 5, 'https://api.openai.com'],
  ['Claude', 'claude-sonnet-4-6', 6, 'https://api.anthropic.com'],
  ['DeepSeek', 'deepseek-flash', 7, 'https://api.deepseek.com'],
  ['NVIDIA NIM', 'nvidia_nim/meta/llama-3.3-70b-instruct', 8, 'https://integrate.api.nvidia.com'],
];

describe('an AI provider that is not approved', { concurrency: true }, () => {
  for (const [name, model, place, origin] of PROVIDERS) {
    test(`${name}: the answer says to approve ${origin}`, { timeout: 30_000 }, async () => {
      const keys = []; keys[0] = undefined; keys[1] = false; keys[place] = KEY;
      const ai = new LLMHelper(...keys);
      ai.setModel(model, []);
      const error = await (async () => { for await (const token of ai.streamChat('Say hello')) assert.fail(`it answered: ${token}`); })().then(() => assert.fail('it ended without an error'), (thrown) => thrown);
      assert.equal(providerFailureUserMessage(error), sentence(origin));
      // The direct-ask notice: who could not be reached, and why.
      assert.deepEqual(describeDirectAssistFailure(error), { unreachable: true, detail: sentence(origin) });
      assert.equal(normalizeDirectAssistError(error).retryable, false, 'asking again cannot help');
    });
  }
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

test('nothing was looked up', () => assert.deepEqual(asked, []));
