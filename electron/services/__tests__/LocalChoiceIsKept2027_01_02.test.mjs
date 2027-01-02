// A model on this computer is selected, and something about it changes (2027-01-02).
//
// Switched off, removed, or only picked for now in the overlay while a cloud
// provider is taken out: the app looked for "the next model that works", stored
// it and selected it. That was a cloud model, and the meeting that was meant to
// stay here went there, with no word on the screen. The choice is the user's:
// it stays until they pick another model, and until then the app says what is wrong.
//
// The real handlers with the real AI client and a model server on this computer.
// Names outside it are recorded when they are looked up, and none is found.
//
// Platform: shared code without a platform branch; one run covers macOS and Windows.
//
// Run: npm run build:electron && node --test electron/services/__tests__/LocalChoiceIsKept2027_01_02.test.mjs
import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import dns from 'node:dns';
import http from 'node:http';
import net from 'node:net';
import { loadHandlers, compiled } from './ipcHandlersHarness.mjs';

const connect = net.Socket.prototype.connect;
const realFetch = globalThis.fetch;
const told = [];
let ai;
const h = loadHandlers({
  inside: ['CredentialsManager'],
  fetch: (...args) => realFetch(...args),
  appState: {
    processingHelper: { getLLMHelper: () => ai },
    sendModelChanged: (id) => { told.push(id); },
    modelSelectorWindowHelper: { hideWindow() {} },
  },
});
net.Socket.prototype.connect = connect;   // the model server is real; names outside this computer are stopped below
const asked = [];
const lookup = dns.lookup;
dns.lookup = (host, options, callback) => {
  if (net.isIP(host)) return lookup(host, options, callback);
  asked.push(host);
  process.nextTick(callback ?? options, Object.assign(new Error(`no such name here: ${host}`), { code: 'ENOTFOUND' }));
};

const { LLMHelper } = h.require(compiled('LLMHelper.js'));
const KEY = 'sk-test-0000000000000000000000000000';
const OLLAMA = 'ollama-llama3';
const MINE = '0b7c6f0e-3f0a-4d3f-9a51-5a0c5a3c7d1c';
const THEIRS = '5d1f9c52-9a5e-4c0e-8a0b-2f4d1c7e9b10';
const CLOUD = 'gemini-3.8-flash';
const QUESTION = 'What about the budget?';

describe('the chosen local model stays chosen', () => {
  let server; let requests; let cm; let w; let url;
  before(async () => {
    requests = [];
    server = http.createServer((request, response) => {
      request.resume().on('end', () => {
        requests.push(request.url);
        response.writeHead(200, { 'content-type': 'application/json' });
        response.end(JSON.stringify({ choices: [{ message: { content: 'Answered on this computer.' } }] }));
      });
    });
    await new Promise((ready) => server.listen(0, '127.0.0.1', ready));
    url = `http://127.0.0.1:${server.address().port}`;
    h.start();
    cm = h.inside.CredentialsManager.getInstance();
    w = h.windowOf(1);
  });
  after(() => { server.closeAllConnections(); server.close(); h.remove(); setTimeout(() => process.exit(), 200).unref(); });

  const own = (id, base, extra) => ({ id, name: 'My server', responsePath: 'choices[0].message.content', curlCommand: `curl ${base}/v1/chat/completions -H "Content-Type: application/json" -d '{"messages":[{"role":"user","content":"{{TEXT}}"}]}'`, ...extra });
  const selected = () => ai.getDirectAssistSelection();
  const ollama = { provider: 'ollama', model: 'llama3' };
  const answer = async () => { let text = ''; for await (const piece of ai.streamChat(QUESTION, undefined, undefined, 'Answer.', true, true)) text += piece; return text; };
  const restart = () => { ai = new LLMHelper(KEY, false); ai.setModel(cm.getDefaultModel(), cm.getCurlProviders()); };

  beforeEach(async () => {
    ai = new LLMHelper(KEY, false);
    await w.invoke('set-disabled-providers', []);
    cm.setGeminiApiKey(KEY); cm.setOpenaiApiKey(KEY);
    for (const provider of [own(MINE, url), own(THEIRS, 'https://models.example.com')]) await w.invoke('save-custom-provider', provider);
    asked.length = told.length = requests.length = 0;
  });

  test('Ollama, switched off and on again', async () => {
    await w.invoke('set-default-model', OLLAMA);
    for (const off of [['ollama'], []]) {
      assert.deepEqual(await w.invoke('set-disabled-providers', off), { success: true });
      assert.deepEqual([cm.getDefaultModel(), selected()], [OLLAMA, ollama]);
    }
    assert.deepEqual(told, [OLLAMA]);
  });

  test('a server of their own, switched off and on again', async () => {
    await w.invoke('set-default-model', MINE);
    for (const off of [['custom'], []]) {
      await w.invoke('set-disabled-providers', off);
      assert.deepEqual([cm.getDefaultModel(), selected()], [MINE, { provider: 'custom', model: MINE }]);
    }
    assert.equal(await answer(), 'Answered on this computer.');
  });

  test('a server of their own, removed: nobody is asked, now and after a restart, and the app says so', async () => {
    await w.invoke('set-default-model', MINE);
    assert.deepEqual(await w.invoke('delete-custom-provider', MINE), { success: true });
    for (const then of [() => {}, restart]) {
      then();
      assert.equal(cm.getDefaultModel(), MINE);
      assert.equal(ai.selectionStaysOnDevice(), true);
      assert.match(await answer(), /was removed.*pick another model in Settings > AI Providers/i);
    }
    assert.deepEqual([asked, requests], [[], []]);
    await w.invoke('set-default-model', CLOUD);
    assert.deepEqual([cm.getDefaultModel(), selected().model], [CLOUD, CLOUD]);
  });

  test('a server of their own that is changed: the new address is asked', async () => {
    await w.invoke('save-custom-provider', own(MINE, 'http://127.0.0.1:9'));
    await w.invoke('set-default-model', MINE);
    await w.invoke('save-custom-provider', own(MINE, url));
    assert.equal(await answer(), 'Answered on this computer.');
  });

  test('a server somewhere else is replaced as before, switched off or removed', async () => {
    for (const change of [['set-disabled-providers', ['custom']], ['delete-custom-provider', THEIRS]]) {
      await w.invoke('set-disabled-providers', []);
      await w.invoke('set-default-model', THEIRS);
      await w.invoke(...change);
      assert.deepEqual([cm.getDefaultModel(), selected().model], [CLOUD, CLOUD], change[0]);
    }
  });

  test('a server somewhere else, removed with nothing else set up: the next one that is added is used', async () => {
    cm.setGeminiApiKey(''); cm.setOpenaiApiKey('');
    await w.invoke('delete-custom-provider', MINE);
    ai = new LLMHelper(undefined, false);
    await w.invoke('set-default-model', THEIRS);
    told.length = 0;
    await w.invoke('delete-custom-provider', THEIRS);
    assert.deepEqual(told, [cm.getDefaultModel()], 'the windows name the model that is selected now');
    assert.equal(ai.selectionWorksAlone(), false);
    assert.doesNotMatch(await answer().catch((error) => error.message), /local model|was removed/i);
    await w.invoke('save-custom-provider', own(MINE, url));
    assert.deepEqual([cm.getDefaultModel(), selected()], [MINE, { provider: 'custom', model: MINE }]);
    assert.equal(await answer(), 'Answered on this computer.');
  });

  test('the same while another local model is picked in the overlay: that one stays', async () => {
    cm.setGeminiApiKey(''); cm.setOpenaiApiKey('');
    await w.invoke('delete-custom-provider', MINE);
    await w.invoke('set-default-model', THEIRS);
    await w.invoke('set-model', OLLAMA);
    told.length = 0;
    await w.invoke('delete-custom-provider', THEIRS);
    assert.deepEqual([selected(), told], [ollama, []]);
    assert.notEqual(cm.getDefaultModel(), THEIRS);
  });

  test('picked in the overlay: a stored cloud model that is taken out is replaced, the pick is not', async () => {
    await w.invoke('set-default-model', 'gpt-5.5');
    await w.invoke('set-model', OLLAMA);
    told.length = 0;
    await w.invoke('set-disabled-providers', ['openai']);
    assert.deepEqual([cm.getDefaultModel(), selected(), told], [CLOUD, ollama, []]);
  });

  test('picked in the overlay: saving or removing a Natively key does not replace it', async () => {
    await w.invoke('set-default-model', CLOUD);
    await w.invoke('set-model', OLLAMA);
    told.length = 0;
    for (const key of ['natively_sk_test', '']) {
      await w.invoke('set-natively-api-key', key);
      assert.deepEqual([selected(), told], [ollama, []], key);
    }
  });

  test('picked in the overlay: the settings page repairs the stored model only, a pick there replaces both', async () => {
    await w.invoke('set-model', OLLAMA);
    told.length = 0;
    assert.deepEqual(await w.invoke('set-default-model', 'gpt-5.5', { repair: true }), { success: true });
    assert.deepEqual([cm.getDefaultModel(), selected(), told], ['gpt-5.5', ollama, []]);
    await w.invoke('set-default-model', CLOUD);
    assert.deepEqual([cm.getDefaultModel(), selected().model, told], [CLOUD, CLOUD, [CLOUD]]);
  });
});
