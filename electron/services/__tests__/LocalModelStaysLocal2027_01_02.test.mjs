// A model on this computer is selected, and cloud providers have keys too (2027-01-02).
//
// The live answer stayed here, but around it the app still asked a cloud
// provider: for the meeting's notes and title, for the check whether a question
// was asked, for a question about a past meeting, for a screenshot the local
// model cannot read, and for the live answer itself once the local model was
// slow or failed. The network policy does not stop that: the provider is approved.
//
// The compiled AI client with its real libraries and keys for four providers,
// and a model server on this computer. A name has to be looked up before
// anything can be sent, so every name asked for is recorded, and none is found.
//
// Platform: shared code without a platform branch; one run covers macOS and Windows.
//
// Run: npm run build:electron && node --test electron/services/__tests__/LocalModelStaysLocal2027_01_02.test.mjs
import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { AsyncLocalStorage } from 'node:async_hooks';
import dns from 'node:dns';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fakeOllama, isolateSingletons, png, dist, require, CRED_SLOT, LLMHelper } from './fakeOllamaHarness.mjs';

for (const name of ['HTTPS_PROXY', 'https_proxy', 'HTTP_PROXY', 'http_proxy', 'ALL_PROXY', 'all_proxy']) delete process.env[name];

// Each call keeps its own list: a helper that was turned down goes on to the next provider after its test has ended.
const call = new AsyncLocalStorage();
const outsideAnyCall = [];
const lookup = dns.lookup;
/** Other computers of the user's own. Here they all are this one. */
const THEIRS = ['ollama.example', 'gpu-box.lan'];
dns.lookup = (host, options, callback) => {
  if (net.isIP(host) || THEIRS.includes(host)) return lookup(net.isIP(host) ? host : '127.0.0.1', options, callback);
  const { asked, left } = call.getStore() ?? { asked: outsideAnyCall, left() {} };
  asked.push(host);
  left(host);
  process.nextTick(callback ?? options, Object.assign(new Error(`no such name here: ${host}`), { code: 'ENOTFOUND' }));
};

/** What `ask` answers, or the message it failed with. It ends at once when a name outside this computer is asked for. */
async function answerOf(ask) {
  const asked = [];
  let left;
  const leaving = new Promise((_, reject) => { left = (host) => reject(new Error(`it asked ${host}`)); });
  const answered = call.run({ asked, left }, async () => ask()).then((answer) => String(answer), (error) => `failed: ${error.message}`);
  const answer = await Promise.race([answered, leaving]);
  assert.deepEqual(asked, [], 'a name outside this computer was asked for');
  return answer;
}
/** The first name outside this computer that `ask` asks for. */
const firstName = (ask) => new Promise((resolve, reject) => {
  call.run({ asked: [], left: resolve }, async () => ask()).then(() => reject(new Error('nobody was asked')), () => {});
});
const read = async (stream) => { let text = ''; for await (const piece of stream) text += piece; return text; };

/** A server with the OpenAI shape, as LM Studio and llama.cpp have it. */
function modelServer() {
  let status = 200;
  const requests = [];
  const server = http.createServer((request, response) => {
    requests.push(request.url);
    request.resume().on('end', () => {
      response.writeHead(status, { 'content-type': 'application/json' });
      response.end(JSON.stringify(status === 200 ? { choices: [{ message: { role: 'assistant', content: HERE } }] } : { error: { message: 'out of memory' } }));
    });
  });
  return {
    chats: () => requests,
    answerWith: (code) => { status = code; },
    start: () => new Promise((ready) => server.listen(0, '127.0.0.1', () => ready(`http://127.0.0.1:${server.address().port}`))),
    stop: () => new Promise((done) => { server.closeAllConnections(); server.close(done); }),
  };
}

const HERE = 'Answered on this computer.';
const KEY = 'sk-test-0000000000000000000000000000';
const withKeys = () => new LLMHelper(KEY, false, undefined, undefined, KEY, KEY, KEY);   // Gemini, Groq, OpenAI, Claude
const endpoint = (url, body = '{"model":"mine","messages":[{"role":"system","content":"{{SYSTEM_PROMPT}}"},{"role":"user","content":"{{USER_MESSAGE}}"}]}') =>
  ({ id: 'mine', name: 'My server', curlCommand: `curl ${url}/v1/chat/completions -H "Content-Type: application/json" -d '${body}'`, responsePath: 'choices[0].message.content' });

/** Everything the app asks an AI for, apart from the live answer. */
const WORK = {
  'the notes and the title': (ai) => ai.generateMeetingSummary('Write the notes.', 'We spoke about the budget.'),
  'a call that wants JSON': (ai) => ai.generateContentStructured('Name the speakers of: we spoke about the budget.'),
  'the check whether a question was asked': (ai) => ai.generateJudgeVerdict('Is this a question: how do you test?'),
  'a question about a past meeting': (ai) => read(ai.streamChatWithGemini('What about the budget?', undefined, 'We spoke about the budget.')),
  'a follow-up mail': (ai) => ai.chatWithGemini('Write the mail.', undefined, 'We spoke about the budget.'),
  'a picture described': async (ai) => (await ai.analyzeImageFiles([png])).text,
  'dictation': (ai) => ai.chat('we spoke about the budget', undefined, undefined, 'Clean up the dictation.', true, true),
};

let background = null;
let switchedOff = [];
isolateSingletons();
beforeEach(() => {
  background = null;
  switchedOff = [];
  globalThis[CRED_SLOT] = { getDisabledProviders: () => switchedOff, anyVisionProviderConfigured: () => true, getFastModel: () => background };
});

const SELECTIONS = {
  Ollama: {
    server: () => fakeOllama({ llama3: false }, { reply: HERE }),
    select: (ai, url) => ai.switchToOllama('llama3', url),
  },
  'a server of their own': {
    server: modelServer,
    select: (ai, url) => ai.setModel('mine', [endpoint(url)]),
  },
  'Ollama on another computer': {
    server: () => fakeOllama({ llama3: false }, { reply: HERE }),
    select: (ai, url) => ai.switchToOllama('llama3', url.replace('127.0.0.1', 'ollama.example')),
    elsewhere: true,
  },
  'a server of their own with a name of their network': {
    server: modelServer,
    select: (ai, url) => ai.setModel('mine', [endpoint(url.replace('127.0.0.1', 'gpu-box.lan'))]),
  },
};

for (const [name, { server, select, elsewhere = false }] of Object.entries(SELECTIONS)) {
  describe(`${name} is selected`, () => {
    let local; let ai;
    const selected = async () => { ai = withKeys(); await select(ai, local.url); return ai; };
    before(async () => { local = server(); local.url = await local.start(); });
    after(() => local.stop());

    for (const [what, ask] of Object.entries(WORK)) {
      test(`${what}: written here`, { timeout: 30_000 }, async () => {
        const helper = await selected();
        assert.equal(await answerOf(() => ask(helper)), HERE);
      });
    }

    test('the reworded search question is left out, as it is without a fast model', async () => {
      const helper = await selected();
      assert.equal(await answerOf(() => helper.generateQueryRewrite('What about the budget?')), '');
    });

    test('the live answer comes from here, and a direct ask has nobody else to go to', async () => {
      const helper = await selected();
      assert.equal(await answerOf(() => read(helper.streamChat('What about the budget?', undefined, undefined, 'Answer.', true, true))), HERE);
      const rungs = helper.listDirectAssistRungs({ requestId: '1', selection: helper.getDirectAssistSelection(), systemPrompt: 'Answer.', userPrompt: 'What about the budget?', imagePaths: [] });
      assert.deepEqual(rungs.map((rung) => rung.provider), [helper.getDirectAssistSelection().provider]);
    });

    test('the app knows whether the notes stay here, and cuts them to the size a local model takes', async () => {
      const helper = await selected();
      assert.equal(helper.notesStayOnDevice(), !elsewhere);
      assert.equal(helper.notesChunkTargetTokens(), undefined);
    });
  });

  describe(`${name} is selected, and is not running`, () => {
    let url;
    before(async () => { const local = server(); url = await local.start(); await local.stop(); });

    for (const [what, ask] of Object.entries(WORK)) {
      test(`${what}: not written`, { timeout: 30_000 }, async () => {
        const ai = withKeys();
        await select(ai, url);
        assert.notEqual(await answerOf(() => ask(ai)), HERE);
      });
    }
  });
}

// The app remembers the last cloud model behind a local one. It must not look at it then.
describe('a ChatGPT model was selected before', () => {
  const codexHome = fs.mkdtempSync(path.join(os.tmpdir(), 'codex-home-'));
  const login = path.join(codexHome, 'auth.json');
  const part = (data) => Buffer.from(JSON.stringify(data)).toString('base64url');
  before(() => { process.env.CODEX_HOME = codexHome; });
  after(() => { delete process.env.CODEX_HOME; fs.rmSync(codexHome, { recursive: true, force: true }); });
  const withChatGpt = () => {
    const ai = withKeys();
    ai.setCodexCliConfig({ enabled: true, model: 'gpt-5.4' });
    ai.setModel('codex-cli:gpt-5.4', []);
    return ai;
  };

  for (const [name, { server, select }] of Object.entries(SELECTIONS)) {
    test(`${name} writes the live answer and everything else`, { timeout: 60_000 }, async () => {
      fs.writeFileSync(login, JSON.stringify({ auth_mode: 'chatgpt', tokens: { access_token: `${part({ alg: 'none' })}.${part({ exp: 4_000_000_000 })}.x`, account_id: 'made-up' } }));
      const local = server();
      const url = await local.start();
      for (const [what, ask] of Object.entries({ ...WORK, 'the live answer': (ai) => read(ai.streamChat('What about the budget?', undefined, undefined, 'Answer.', true, true)) })) {
        const ai = withChatGpt();
        await select(ai, url);
        assert.equal(await answerOf(() => ask(ai)), HERE, what);
      }
      await local.stop();
    });

    test(`${name} is asked although that ChatGPT session has ended`, async () => {
      fs.rmSync(login, { force: true });
      const local = server();
      const ai = withChatGpt();
      assert.match(ai.getCodexSelectionAuthError(), /Not signed in to ChatGPT/);
      await select(ai, await local.start());
      assert.equal(ai.getCodexSelectionAuthError(), null);
      await local.stop();
    });
  }
});

describe('which addresses are this computer or the network of the user', () => {
  const { customProviderIsLocal } = require(dist('llm/visionCapability.js'));
  const counts = (host) => customProviderIsLocal({ curlCommand: `curl https://${host}/v1/chat/completions -d "{{TEXT}}"` });
  for (const host of ['localhost', 'ai.localhost', '127.0.0.1', '[::1]', '10.0.0.5', '172.20.0.5', '192.168.1.20', '169.254.1.1', '[fd00::20]', '[fe80::20]',
    'gpu-box', 'gpu-box.local', 'gpu-box.lan', 'GPU-BOX.LAN', 'gpu-box.lan.', 'gpu-box.internal', 'ai.home.arpa']) {
    test(`${host}: yes`, () => assert.equal(counts(host), true));
  }
  for (const host of ['api.openai.com', '8.8.8.8', '172.32.0.1', '[2001:db8::1]', '10.example.com', 'fd00.example.com', 'lan.example.com', 'gpu-box.lan.example.com', 'gpu-box.tail1234.ts.net']) {
    test(`${host}: no`, () => assert.equal(counts(host), false));
  }
});

describe('the selected local model fails or cannot do it', () => {
  test('a server of their own that answers with an error: the live answer ends there', { timeout: 30_000 }, async () => {
    const local = modelServer();
    local.answerWith(500);
    const ai = withKeys();
    ai.setModel('mine', [endpoint(await local.start())]);
    assert.equal(await answerOf(() => read(ai.streamChat('What about the budget?', undefined, undefined, 'Answer.', true, true))), 'Error: Custom Provider returned HTTP 500');
    await local.stop();
  });

  const cannot = /local model .*can't read screenshots.*not sent/is;
  for (const [name, start, select, plainChat] of [
    ['Ollama with a model that reads only text', () => fakeOllama({ llama3: false }, { reply: HERE }), (ai, url) => ai.switchToOllama('llama3', url), cannot],
    // The plain chat asks that server about the text alone.
    ['a server of their own that takes only text', modelServer, (ai, url) => ai.setModel('mine', [endpoint(url, '{"prompt":"{{TEXT}}"}')]), new RegExp(HERE)],
  ]) {
    test(`${name}: a screenshot is sent nowhere, and the live answer says so`, { timeout: 30_000 }, async () => {
      const local = start();
      const ai = withKeys();
      await select(ai, await local.start());
      assert.match(await answerOf(() => read(ai.streamChat('What is on my screen?', [png], undefined, 'Answer.', true, true))), cannot);
      assert.match(await answerOf(() => ai.chatWithGemini('What is on my screen?', [png])), plainChat);
      await local.stop();
    });
  }
});

describe('what the app says when the selected local model did not answer', () => {
  const question = (ai, pictures) => answerOf(() => read(ai.streamChat('What is on my screen?', pictures, undefined, 'Answer.', true, true)));
  const picked = async (kind, url) => { const ai = withKeys(); await SELECTIONS[kind].select(ai, url); return ai; };
  const reader = (options) => fakeOllama({ llama3: true }, { reply: HERE, ...options });
  const why = (reason) => `The selected local model did not answer: ${reason}`;
  const down = (name) => why(`${name} could not be reached or returned an error. Check that it is running, then ask again.`);

  for (const [kind, family, name] of [['Ollama', 'ollama', 'Ollama'], ['a server of their own', 'custom', 'My server']]) {
    test(`${kind}, switched off in Settings: nothing asks it, and the app names the switch`, { timeout: 60_000 }, async () => {
      const local = kind === 'Ollama' ? reader() : modelServer();
      const url = await local.start();
      switchedOff = [family];
      const off = why(`${name} is switched off in Settings > AI Providers. Switch it on again, or pick another model there.`);
      assert.equal(await question(await picked(kind, url)), off);
      assert.equal(await question(await picked(kind, url), [png]), off);
      for (const [what, ask] of Object.entries(WORK)) {
        const ai = await picked(kind, url);
        const answer = await answerOf(() => ask(ai));
        if (/past meeting|mail/.test(what)) assert.equal(answer.replace(/^failed: /, ''), off, what);
      }
      assert.equal(local.chats().length, 0);
      await local.stop();
    });
  }

  test('a screenshot, and Ollama is not running', async () => {
    const local = reader();
    const url = await local.start();
    await local.stop();
    for (const ask of [(ai) => question(ai, [png]), (ai) => answerOf(() => ai.chatWithGemini('What is on my screen?', [png]))]) {
      assert.equal((await ask(await picked('Ollama', url))).replace(/^failed: /, ''), down('Ollama'));
    }
  });

  test('a screenshot, and Ollama is slow to say what its models can do: a little later it is answered', { timeout: 30_000 }, async () => {
    const local = reader({ checkMs: 1000 });
    const ai = await picked('Ollama', await local.start());
    assert.equal(await question(ai, [png]), why('Ollama did not answer in time. Ask again in a moment.'));
    await new Promise((later) => setTimeout(later, 1500));
    assert.equal(await question(ai, [png]), HERE);
    await local.stop();
  });

  test('a question about a past meeting, and Ollama itself says why it cannot answer it', async () => {
    const memory = 'model requires more system memory (8.4 GiB) than is available (5.1 GiB)';
    const local = reader({ chatError: memory });
    const ai = await picked('Ollama', await local.start());
    assert.equal(await answerOf(() => read(ai.streamChatWithGemini('What about the budget?', undefined, 'We spoke about the budget.'))), `failed: Ollama answered with an error (HTTP 500): ${memory}`);
    await local.stop();
  });

  for (const [kind, start, name, before] of [
    ['Ollama', reader, 'Ollama', (ai) => ai.refreshOllamaVisionModel()],
    ['a server of their own', modelServer, 'My server', () => {}],
  ]) {
    test(`a screenshot, and ${kind} fails on it`, { timeout: 30_000 }, async () => {
      const local = start();
      const ai = await picked(kind, await local.start());
      await before(ai);
      await local.stop();
      assert.equal(await question(ai, [png]), down(name));
    });
  }
});

test('nothing was asked outside these calls', () => assert.deepEqual(outsideAnyCall, []));

// Last, because these do ask outside, and go on asking after the test has seen it.
describe('what the user chose is still asked', () => {
  after(() => { setTimeout(() => process.exit(process.exitCode ?? 0), 50).unref(); });

  test('a Background Model beside a local model', async () => {
    const local = fakeOllama({ llama3: false }, { reply: HERE });
    const ai = withKeys();
    await ai.switchToOllama('llama3', await local.start());
    background = 'gpt-5.5';
    assert.equal(await firstName(() => ai.generateJudgeVerdict('Is this a question: how do you test?')), 'api.openai.com');
    await local.stop();
  });

  test('a cloud model that is selected: it writes the notes', async () => {
    const ai = withKeys();
    ai.setModel('claude-sonnet-4-6', []);
    assert.equal(await firstName(() => ai.generateMeetingSummary('Write the notes.', 'We spoke about the budget.')), 'api.anthropic.com');
  });
});
