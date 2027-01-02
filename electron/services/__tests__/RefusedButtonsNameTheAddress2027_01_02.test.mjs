// A live button whose AI the network policy refuses (2027-01-02).
//
// "What to answer" named the address to approve. Every other button said "All configured AI
// providers failed to answer." or, after a few presses, "OpenAI failed repeatedly (503
// unavailable)": the policy's sentence was in the error's cause, and only its message goes
// to the overlay and to the phone. The notepad was told nothing at all.
//
// The real handlers, meeting manager, engine, AI client and policy. Nothing is approved.
// The notepad's side: src/components/__tests__/MeetingChatNamesTheCause2027_01_02.test.mjs
//
// Platform: shared code without a platform branch; one run covers macOS and Windows.
//
// Run: npm run build:electron && node --test electron/services/__tests__/RefusedButtonsNameTheAddress2027_01_02.test.mjs
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import net from 'node:net';
import { loadHandlers, compiled } from './ipcHandlersHarness.mjs';

for (const name of ['HTTPS_PROXY', 'https_proxy', 'HTTP_PROXY', 'http_proxy', 'ALL_PROXY', 'all_proxy']) delete process.env[name];
process.env.PEEPSHOW_ALLOWED_ORIGINS = '';
createRequire(import.meta.url)('../../security/installNodePolicy.cjs');
const { connect } = net.Socket.prototype;
const { fetch } = globalThis;
let ai; let meetings;
const h = loadHandlers({ fetch: (...args) => fetch(...args), appState: { processingHelper: { getLLMHelper: () => ai }, getIntelligenceManager: () => meetings, getScreenshotQueue: () => [] } });
net.Socket.prototype.connect = connect;   // the policy's own, and not the stand-in of the harness
const { LLMHelper } = h.require(compiled('LLMHelper.js'));
const { IntelligenceManager } = h.require(compiled('IntelligenceManager.js'));

const KEY = 'sk-test-0000000000000000000000000000';
const TALK = ['Can we hold the launch until the billing fix is in?', 'Yes, we move it to the 18th.', 'How would you design a rate limiter for this API?', 'And what would it cost us?'];
let w;
before(() => { h.start(); w = h.windowOf(1); });
after(() => { h.remove(); setTimeout(() => process.exit(), 200).unref(); });

/** A running meeting that `helper` answers in. What main tells the overlay and the phone is the message of each error. */
function meeting(helper, model) {
  ai = helper;
  if (model) ai.setModel(model, []);
  meetings = new IntelligenceManager(ai);
  const said = [];
  meetings.on('error', (error) => said.push(error.message));
  meetings.beginLiveMeeting(Date.now() - 600_000, { surface: 'overlay' });
  TALK.forEach((text, i) => meetings.addTranscript({ speaker: 'interviewer', text, timestamp: Date.now() - 4000 * (10 - i), final: true, origin: 'stt' }, true));
  meetings.addAssistantMessage('A token bucket per client, kept in Redis, so that every server counts the same requests.');   // for Follow-up
  return said;
}
const refused = (origin) => `Peepshow's network policy blocked ${origin}. To allow it, add that origin to PEEPSHOW_ALLOWED_ORIGINS and restart Peepshow.`;
const BUTTONS = [
  ['generate-clarify'], ['generate-code-hint'], ['generate-brainstorm'], ['generate-follow-up', 'shorten'], ['generate-recap'], ['generate-follow-up-questions'],
  ['generate-live-helper', 'catch_me_up'], ['generate-live-helper', 'define'], ['generate-live-helper', 'sound_smart'],
  ['generate-custom-button', { name: 'Short', instruction: 'Say it in one line.', description: 'One line.' }],
];

// Pressed one after the other: from the third on, the app no longer asks the provider but says what it last said.
for (const [model, origin] of [['gpt-5.4', 'https://api.openai.com'], ['gemini-3.8-flash', 'https://generativelanguage.googleapis.com']]) {
  describe(`with ${model}, whose address is not approved`, () => {
    let said;
    before(() => { said = meeting(new LLMHelper(KEY, false, undefined, undefined, KEY, KEY, KEY), model); });   // keys for Gemini, Groq, OpenAI, Claude
    for (const press of BUTTONS) {
      test(press.map((part) => part.name ?? part).join(' '), { timeout: 60_000 }, async () => {
        said.length = 0;
        await w.invoke(...press);
        assert.deepEqual(said, [refused(origin)]);
      });
    }
    test('the notepad is told as well: a live helper, and a recipe', { timeout: 60_000 }, async () => {
      assert.deepEqual(await w.invoke('generate-live-helper', 'define'), { text: null, error: refused(origin) });
      await assert.rejects(() => w.invoke('note-recipe:run', { recipeId: 'todos', phase: 'live', notes: '' }), { message: refused(origin) });
    });
  });
}

test('any other failure keeps its own words', async () => {
  const said = meeting(new LLMHelper(undefined, false));
  const NO_KEY = 'No AI provider configured. Please add at least one API key in Settings.';
  assert.deepEqual(await w.invoke('generate-live-helper', 'define'), { text: null, error: NO_KEY });
  await w.invoke('generate-clarify');
  assert.deepEqual(said, [NO_KEY, NO_KEY]);
  assert.match((await w.invoke('generate-code-hint')).hint, /^I couldn't analyze the screenshot\./);
});
