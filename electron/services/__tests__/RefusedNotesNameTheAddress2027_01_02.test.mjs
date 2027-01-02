// Notes that nobody wrote because the network policy refuses the AI's address (2027-01-02).
//
// A key is saved and the address is not approved: that is how this app starts. Each meeting
// then ended with "Your notes couldn't be written" and no word of why, and a refused Gemini
// address was asked eleven times, with pauses, before the page said even that.
//
// What the page is given: the real handlers, meeting manager, AI client, database and policy.
// Nothing is approved. The pages: src/components/__tests__/RefusedNotesSayWhy2027_01_02.test.mjs
//
// Platform: shared code without a platform branch; one run covers macOS and Windows.
//
// Run: npm run build:electron && node --test electron/services/__tests__/RefusedNotesNameTheAddress2027_01_02.test.mjs
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createRequire } from 'node:module';
import net from 'node:net';
import { loadHandlers, compiled, sleep } from './ipcHandlersHarness.mjs';

for (const name of ['HTTPS_PROXY', 'https_proxy', 'HTTP_PROXY', 'http_proxy', 'ALL_PROXY', 'all_proxy']) delete process.env[name];
process.env.PEEPSHOW_ALLOWED_ORIGINS = '';
createRequire(import.meta.url)('../../security/installNodePolicy.cjs');
const { connect } = net.Socket.prototype;
const { fetch } = globalThis;
let ai; let meetings;
const h = loadHandlers({ fetch: (...args) => fetch(...args), appState: { processingHelper: { getLLMHelper: () => ai }, getIntelligenceManager: () => meetings } });
net.Socket.prototype.connect = connect;   // the policy's own, and not the stand-in of the harness
const { LLMHelper } = h.require(compiled('LLMHelper.js'));
const { IntelligenceManager } = h.require(compiled('IntelligenceManager.js'));

const KEY = 'sk-test-0000000000000000000000000000';
const MINE = '0b7c6f0e-3f0a-4d3f-9a51-5a0c5a3c7d1c';
const TALK = [
  'Can we hold the launch until the billing fix is in and the support team has seen it?',
  'Yes, we move it to the 18th, and the billing fix goes out first with the migration.',
  'Then I will draft the release notes this week and send them to you before Thursday.',
  'Agreed, and the demo video comes after that, once the new screens are final.',
];
const NOTES = JSON.stringify({ title: 'Launch moves to the 18th', brief: 'The launch moves to the 18th.', overview: 'The launch moves to the 18th.', keyPoints: ['The launch moves to the 18th.'], actionItems: ['Draft the release notes'] });
const server = http.createServer((request, response) => {
  request.resume().on('end', () => { response.writeHead(200, { 'content-type': 'application/json' }); response.end(JSON.stringify({ choices: [{ message: { content: NOTES } }] })); });
});
let w;
before(async () => { await new Promise((ready) => server.listen(0, '127.0.0.1', ready)); h.start(); w = h.windowOf(1); });
after(() => { server.closeAllConnections(); server.close(); h.remove(); setTimeout(() => process.exit(), 200).unref(); });

/** What the page shows a meeting from. */
const page = (id) => w.invoke('get-meeting-details', id);
/** A meeting with a key for Gemini alone, or for more providers; returns once its notes are settled. */
async function meeting(model, ...otherKeys) {
  ai = new LLMHelper(KEY, false, undefined, undefined, ...otherKeys);
  ai.setModel(model, []);
  meetings = new IntelligenceManager(ai);
  const start = Date.now() - 600_000;
  const id = meetings.beginLiveMeeting(start, { surface: 'overlay' });
  TALK.forEach((text, i) => meetings.addTranscript({ speaker: i % 2 ? 'interviewer' : 'user', text, timestamp: start + 60_000 * (i + 1), final: true, origin: 'stt' }, true));
  await meetings.stopMeeting();
  const stopped = Date.now();
  while (!['completed', 'failed'].includes((await page(id))?.summaryStatus) && Date.now() - stopped < 90_000) await sleep(50);
  return { id, took: Date.now() - stopped };
}
const refused = (origin) => `Peepshow's network policy blocked ${origin}. To allow it, add that origin to PEEPSHOW_ALLOWED_ORIGINS and restart Peepshow.`;
const GEMINI = refused('https://generativelanguage.googleapis.com');

test('the notes fail at once, and the page is told which address to approve', { timeout: 120_000 }, async () => {
  const { id, took } = await meeting('gemini-3.8-flash');
  const { summaryStatus, notesRefusal } = await page(id);
  assert.deepEqual({ summaryStatus, notesRefusal }, { summaryStatus: 'failed', notesRefusal: GEMINI });
  assert.ok(took < 10_000, `${took} ms`);
});

// gpt-4.1 writes no long notes, so the app asks it after Gemini and Claude.
for (const [model, said] of [['gemini-3.8-flash', GEMINI], ['gpt-4.1', refused('https://api.openai.com')]]) {
  test(`with keys for four providers, it is the one that is selected: ${model}`, { timeout: 120_000 }, async () => {
    const { id } = await meeting(model, KEY, KEY, KEY);   // Groq, OpenAI, Claude
    assert.equal((await page(id)).notesRefusal, said);
  });
}

test('Try again is answered the same way, and nothing is said any more once the notes are written', { timeout: 120_000 }, async () => {
  const { id } = await meeting('gemini-3.8-flash');
  assert.deepEqual(await w.invoke('regenerate-meeting-summary', { id }), { success: false, error: GEMINI });
  ai.setModel(MINE, [{ id: MINE, name: 'My server', responsePath: 'choices[0].message.content', curlCommand: `curl http://127.0.0.1:${server.address().port}/v1/chat/completions -H "Content-Type: application/json" -d '{"messages":[{"role":"system","content":"{{SYSTEM_PROMPT}}"},{"role":"user","content":"{{USER_MESSAGE}}"}]}'` }]);
  assert.deepEqual(await w.invoke('regenerate-meeting-summary', { id }), { success: true });
  const { summaryStatus, notesRefusal } = await page(id);
  assert.deepEqual({ summaryStatus, notesRefusal }, { summaryStatus: 'completed', notesRefusal: undefined });
});
