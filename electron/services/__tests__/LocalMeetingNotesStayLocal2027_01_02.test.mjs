// A meeting held with a model on this computer, while the Active Model in Settings is a
// cloud model (2027-01-02). The model is picked in the overlay, for this meeting only.
//
// Stop put the cloud model back before the notes were written, so the whole transcript of
// that meeting went there. The notes, the title and the speaker names now come from the
// model the meeting was held with: after Stop, after a quit or a crash, and on Try again.
//
// The real meeting manager, AI client and database, and a model server on this computer.
// Names outside it are recorded when they are looked up, and none is found.
//
// Platform: shared code without a platform branch; one run covers macOS and Windows.
//
// Run: npm run build:electron && node --test electron/services/__tests__/LocalMeetingNotesStayLocal2027_01_02.test.mjs
import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import cp from 'node:child_process';
import dns from 'node:dns';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fakeOllama, isolateSingletons, dist, require, userData, CRED_SLOT, LLMHelper } from './fakeOllamaHarness.mjs';

for (const name of ['HTTPS_PROXY', 'https_proxy', 'HTTP_PROXY', 'http_proxy', 'ALL_PROXY', 'all_proxy']) delete process.env[name];
process.env.NATIVELY_TEST_USERDATA = userData;
require.cache[require.resolve('electron')].exports.BrowserWindow = { getAllWindows: () => [] };
const { IntelligenceManager } = require(dist('IntelligenceManager.js'));
const { DatabaseManager } = require(dist('db/DatabaseManager.js'));

const asked = [];
const lookup = dns.lookup;
dns.lookup = (host, options, callback) => {
  if (net.isIP(host)) return lookup(host, options, callback);
  asked.push(host);
  process.nextTick(callback ?? options, Object.assign(new Error(`no such name here: ${host}`), { code: 'ENOTFOUND' }));
};

const KEY = 'sk-test-0000000000000000000000000000';
const CLOUD = 'gemini-3.8-flash';
const MINE = '0b7c6f0e-3f0a-4d3f-9a51-5a0c5a3c7d1c';
const TALK = [
  'Can we hold the launch until the GIRAFFE billing fix is in and the support team has seen it?',
  'Yes, we move it to the 18th, and the billing fix goes out first with the migration.',
  'Then I will draft the release notes this week and send them to you before Thursday.',
  'Agreed, and the demo video comes after that, once the new screens are final.',
];
const NOTES = JSON.stringify({ title: 'Launch moves to the 18th', brief: 'The launch moves to the 18th.', overview: 'The launch moves to the 18th.', keyPoints: ['The launch moves to the 18th.'], actionItems: ['Draft the release notes'] });
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

/** A server with the OpenAI shape, which keeps its port when it is stopped and started again. */
function modelServer() {
  let port = 0; let server; let answered = 0;
  return {
    answers: () => answered,
    start: async () => {
      server = http.createServer((request, response) => {
        request.resume().on('end', () => {
          answered += 1;
          response.writeHead(200, { 'content-type': 'application/json' });
          response.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: NOTES } }] }));
        });
      });
      await new Promise((ready) => server.listen(port, '127.0.0.1', ready));
      port = server.address().port;
      return `http://127.0.0.1:${port}`;
    },
    stop: () => new Promise((done) => { server.closeAllConnections(); server.close(done); }),
  };
}
function ollama() {
  const server = fakeOllama({ llama3: false }, { reply: NOTES });
  return { ...server, answers: () => server.chats().length };
}
const own = (url) => ({ id: MINE, name: 'My server', responsePath: 'choices[0].message.content', curlCommand: `curl ${url}/v1/chat/completions -H "Content-Type: application/json" -d '{"messages":[{"role":"system","content":"{{SYSTEM_PROMPT}}"},{"role":"user","content":"{{USER_MESSAGE}}"}]}'` });

isolateSingletons();
let background = null;
beforeEach(() => {
  asked.length = 0; background = null;
  globalThis[CRED_SLOT] = { getDisabledProviders: () => [], anyVisionProviderConfigured: () => true, getFastModel: () => background, getCloudEnabledModels: () => [], getPreferredModel: () => null };
});
after(() => setTimeout(() => process.exit(), 200).unref());

/** The app as it starts: the Active Model of Settings is selected, and `servers` are saved. */
function startApp(servers, ollamaUrl) {
  const ai = new LLMHelper(KEY, false, undefined, undefined, KEY, KEY, KEY);   // Gemini, Groq, OpenAI, Claude
  if (ollamaUrl) ai.ollamaUrl = ollamaUrl;
  ai.setModel(CLOUD, servers);
  return { ai, servers, meetings: new IntelligenceManager(ai) };
}
/** A meeting of ten minutes; `pick` is chosen in the overlay after it began. */
function hold({ ai, servers, meetings }, pick) {
  const start = Date.now() - 600_000;
  const id = meetings.beginLiveMeeting(start, { surface: 'overlay' });
  ai.setModel(pick, servers);
  TALK.forEach((text, i) => meetings.addTranscript({ speaker: i % 2 ? 'interviewer' : 'user', text, timestamp: start + 60_000 * (i + 1), final: true, origin: 'stt' }, true));
  return id;
}
/** How the notes ended, and who outside this computer was asked until then. */
async function outcome(id) {
  for (const until = Date.now() + 40_000; Date.now() < until && !asked.length; await sleep(50)) {
    const status = DatabaseManager.getInstance().getMeetingDetails(id)?.summaryStatus;
    if (!['completed', 'failed'].includes(status)) continue;
    await sleep(400);   // the speaker names are asked for after the notes are saved
    return { status, asked: [...asked] };
  }
  return { status: 'not written', asked: [...asked] };
}
const WRITTEN = { status: 'completed', asked: [] };

const KINDS = {
  Ollama: { server: ollama, pick: 'ollama-llama3' },
  'a server of their own': { server: modelServer, pick: MINE },
};
for (const [name, { server, pick }] of Object.entries(KINDS)) {
  describe(`the meeting is held with ${name}`, { timeout: 120_000 }, () => {
    let local; let url;
    const app = () => (name === 'Ollama' ? startApp([], url) : startApp([own(url)]));
    before(async () => { local = server(); url = await local.start(); });
    after(() => local.stop());

    test('Stop: it writes the notes, though the cloud model is selected again by then', async () => {
      const running = app();
      const id = hold(running, pick);
      await running.meetings.stopMeeting();
      running.ai.setModel(CLOUD, running.servers);
      assert.deepEqual(await outcome(id), WRITTEN);
      assert.ok(local.answers() > 1, 'one call for the notes and one for the title and the overview');
    });

    test('Fast Response is on, with a Background Model in the cloud: that one answers questions, and writes no notes', async () => {
      background = 'gpt-5.4-mini';
      const running = app();
      running.ai.setGroqFastTextMode(true);
      const id = hold(running, pick);
      await running.meetings.stopMeeting();
      assert.deepEqual(await outcome(id), WRITTEN);
      assert.equal(await running.ai.generateMeetingSummary('Shorten this line of the notes.', TALK[0]), NOTES);
      assert.deepEqual(asked, []);
    });

    test('the app is closed in the meeting: it writes the notes at the next start', async () => {
      const running = app();
      const id = hold(running, pick);
      assert.equal(running.meetings.flushLiveMeeting('quit'), true);
      const before = local.answers();
      void app().meetings.recoverUnprocessedMeetings();
      assert.deepEqual(await outcome(id), WRITTEN);
      assert.ok(local.answers() > before);
    });
  });
}

test('a cloud model is picked after Stop, while the last words are awaited: the model of the meeting writes the notes', { timeout: 60_000 }, async () => {
  const local = modelServer();
  const running = startApp([own(await local.start())]);
  const metadata = { title: 'Budget' };
  const id = hold(running, MINE);
  running.meetings.setMeetingMetadata(metadata);
  running.meetings.keepMeetingModel(running.ai.localSelectionId());   // main.ts, at the click on Stop
  assert.equal(running.meetings.liveMeetingMetadata(), metadata, 'the same object: the last shared screen is still written into it');
  running.ai.setModel(CLOUD, running.servers);
  await running.meetings.stopMeeting();
  assert.equal(DatabaseManager.getInstance().getMeetingRecoveryMeta(id).localModel, MINE, 'for the next start, should the app crash now');
  assert.deepEqual(await outcome(id), WRITTEN);
  assert.ok(local.answers() > 1);
  await local.stop();
});

describe('the model of the meeting is not running', { timeout: 120_000 }, () => {
  test('the notes fail and nobody else is asked; Try again asks it again', async () => {
    const local = modelServer();
    const servers = [own(await local.start())];
    await local.stop();
    const running = startApp(servers);
    const id = hold(running, MINE);
    await running.meetings.stopMeeting();
    running.ai.setModel(CLOUD, servers);
    assert.deepEqual(await outcome(id), { status: 'failed', asked: [] });
    await local.start();
    assert.equal(await running.meetings.regenerateMeetingSummary(id), true);
    assert.deepEqual(await outcome(id), WRITTEN);
    await local.stop();
  });

  test('another local model is selected by the next start: that one writes them', async () => {
    const gone = modelServer();
    const servers = [own(await gone.start())];
    await gone.stop();
    const running = startApp(servers);
    const id = hold(running, MINE);
    running.meetings.flushLiveMeeting('quit');
    const local = ollama();
    const next = startApp(servers, await local.start());
    next.ai.setModel('ollama-llama3', servers);
    void next.meetings.recoverUnprocessedMeetings();
    assert.deepEqual(await outcome(id), WRITTEN);
    assert.ok(local.answers() > 0);
    await local.stop();
  });

  test('its server was given a public address since: Try again asks that one, and nobody else', async () => {
    const running = startApp([own('http://127.0.0.1:9')]);
    const id = hold(running, MINE);
    await running.meetings.stopMeeting();
    running.ai.setModel(CLOUD, running.servers);
    assert.deepEqual(await outcome(id), { status: 'failed', asked: [] });
    running.ai.setOwnServers([own('https://models.example.com')]);
    assert.equal(await running.meetings.regenerateMeetingSummary(id), false);
    assert.deepEqual([...new Set(asked)], ['models.example.com']);
  });

  test('its server was removed from Settings: the notes fail, and nobody else is asked', async () => {
    const running = startApp([own('http://127.0.0.1:9')]);
    const id = hold(running, MINE);
    await running.meetings.stopMeeting();
    running.ai.setModel(CLOUD, []);
    assert.deepEqual(await outcome(id), { status: 'failed', asked: [] });
  });
});

describe('long-term memory: the server that keeps a summary lets an AI read it', { timeout: 120_000 }, () => {
  const kept = [];
  let up = true;
  const memoryServer = http.createServer((request, response) => {
    let body = '';
    request.on('data', (chunk) => { body += chunk; }).on('end', () => {
      if (request.url.endsWith('/memories')) kept.push(body);
      response.writeHead(up ? 200 : 503, { 'content-type': 'application/json' });
      response.end('{"success":true}');
    });
  });
  const { HindsightManager } = require(dist('services/HindsightManager.js'));
  const memory = HindsightManager.getInstance();
  const local = ollama();
  let url;
  before(async () => {
    url = await local.start();
    await new Promise((ready) => memoryServer.listen(0, '127.0.0.1', ready));
    Object.assign(process.env, { NATIVELY_HINDSIGHT_MEMORY: '1', NATIVELY_HINDSIGHT_POST_MEETING_RETAIN: '1', HINDSIGHT_BASE_URL: `http://127.0.0.1:${memoryServer.address().port}`, HINDSIGHT_SERVER_COMMAND: 'node stand-in' });
  });
  after(async () => {
    memory.serverProcess = null;   // its pid is made up
    memoryServer.closeAllConnections();
    memoryServer.close();
    await local.stop();
  });

  /** The app, its AI client known to the rest of it. Without the look for new models, which asks each provider. */
  function startWholeApp() {
    const running = startApp([], url);
    running.ai.getModelVersionManager().initialize = async () => {};
    void running.ai.initModelVersionManager();
    return running;
  }
  /** The app starts the server while the cloud model is selected: it gets that provider's key. */
  async function appStartsIt() {
    const spawn = cp.spawn;
    up = false;
    cp.spawn = () => ({ pid: 0, unref() {}, on() {} });
    try { await memory.start(); } finally { cp.spawn = spawn; up = true; }
    assert.ok(memory.serverProcess, 'started');
  }
  /** Was the summary of a meeting held with Ollama sent there? */
  async function sent() {
    kept.length = 0;
    assert.equal(await memory.healthCheck(), true);
    const running = startWholeApp();
    const id = hold(running, 'ollama-llama3');
    await running.meetings.stopMeeting();
    running.ai.setModel(CLOUD, running.servers);
    assert.deepEqual(await outcome(id), WRITTEN);
    for (const until = Date.now() + 2_000; Date.now() < until && !kept.length;) await sleep(50);
    return kept.length > 0;
  }

  test('to a server that the user runs: yes, as it is their choice', async () => {
    assert.equal(await sent(), true);
  });

  test('to one that this app started with the key of a cloud provider: no', async () => {
    startWholeApp();
    await appStartsIt();
    assert.equal(await sent(), false);
  });

  test('to one that the user runs after the app stopped its own: yes', async () => {
    startWholeApp();
    await appStartsIt();
    memory.serverProcess = { pid: 2 ** 30 };   // no computer gives a program this number
    memory.stopSync();
    assert.equal(await sent(), true);
  });
});

test('the notes failed: the Active Model is asked once the user says so', { timeout: 60_000 }, async () => {
  const servers = [own('http://127.0.0.1:9')];
  const running = startApp(servers);
  const id = hold(running, MINE);
  await running.meetings.stopMeeting();
  running.ai.setModel(CLOUD, servers);
  assert.deepEqual(await outcome(id), { status: 'failed', asked: [] });
  void running.meetings.regenerateMeetingSummary(id, { activeModel: true });
  for (const until = Date.now() + 20_000; Date.now() < until && !asked.length;) await sleep(50);
  assert.match(asked[0], /googleapis\.com$/);
});

test('held with a cloud model: that one is asked, as before', { timeout: 60_000 }, async () => {
  const running = startApp([]);
  const id = hold(running, CLOUD);
  await running.meetings.stopMeeting();
  assert.match((await outcome(id)).asked[0], /googleapis\.com$/);
});

test('main.ts: the Active Model comes back at once, but after a meeting held locally only when it is saved', () => {
  const main = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '../../main.ts'), 'utf8');
  const end = main.slice(main.indexOf('const heldWith = llmHelper.localSelectionId();'), main.indexOf('private async processCompletedMeetingForRAG'));
  const steps = ['this.intelligenceManager.keepMeetingModel(heldWith);', 'this._pendingTeardown = (async () => {', 'if (!heldWith) selectActiveModel();', 'await this.intelligenceManager.stopMeeting();', 'selectActiveModel();', '} finally {', 'selectActiveModel();'];
  let at = 0;
  for (const step of steps) { const found = end.indexOf(step, at); assert.ok(found >= 0, step); at = found + step.length; }
});
