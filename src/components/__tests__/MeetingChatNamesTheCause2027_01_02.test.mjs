// A question about past meetings that could not be answered (2027-01-02).
//
// Main sends the reason: the network policy did not allow the provider, with the address
// to approve, or the local model is not running. The two chat sheets and the notepad (its
// Ask, its live helpers and its recipes) put "Couldn't get a response. Please try again."
// in its place, which cannot help.
//
// The real pages on a stand-in DOM. No platform input: one run covers macOS and Windows.
import { test, describe, before } from 'node:test';
import assert from 'node:assert/strict';
import { bundle, start } from './mountInFakeDom.mjs';
import { loadReal } from './mountRealFixture.mjs';
import { FakeEvent } from './fakeDomFixture.mjs';

const REASONS = [
  "Peepshow's network policy blocked https://api.openai.com. To use it, add it to PEEPSHOW_ALLOWED_ORIGINS in .env and restart Peepshow.",
  'The selected local model did not answer: Ollama is switched off in Settings > AI Providers. Switch it on again, or pick another model there.',
  'Failed to connect to Ollama: fetch failed. Make sure Ollama is running on http://localhost:11434',
  'Ollama answered with an error (HTTP 500): model requires more system memory (8.4 GiB) than is available (5.1 GiB)',
];
const OTHER = 'Cannot read properties of undefined';

let code;
before(async () => {
  code = await bundle(`
    export { default as GlobalChat } from './src/components/GlobalChatOverlay';
    export { default as MeetingPage } from './src/components/MeetingDetails';`);
});

const meeting = {
  id: 'm1', title: 'Weekly', date: '2026-12-20T10:00:00.000Z', duration: '10:00', summary: '',
  detailedSummary: { overview: 'Overview', keyPoints: ['Point'], actionItems: [] }, transcript: [{ speaker: 'user', text: 'hello', timestamp: 1 }],
};
const QUESTION = 'What about the budget?';
const last = (app) => app.all('.custom-scrollbar').at(-1).children.map((c) => c.textContent).filter(Boolean).at(-1);

/** Asks on a page whose search, or else whose normal chat, fails with `error`, and reads the last line of the chat. */
const PAGES = {
  'all meetings': async (error, searchReady) => {
    let app;
    app = start(code, { api: searchReady
      ? { ragQueryGlobal: async () => { app.send('onRAGStreamError', { global: true, error }); return { success: false, error }; } }
      : { ragQueryGlobal: async () => ({ fallback: true }), streamGeminiChat: async () => { app.send('onGeminiStreamError', error, { streamId: 7 }); } } });
    await app.show('GlobalChat', { isOpen: true, initialQuery: QUESTION, onClose() {} });
    await app.pass(1500);
    const line = last(app);
    await app.close();
    return line;
  },
  'one meeting': async (error, searchReady) => {
    let app;
    app = start(code, { api: searchReady
      ? { ragQueryMeeting: async () => { app.send('onRAGStreamError', { meetingId: 'm1', error }); return { success: false, error }; } }
      : { ragQueryMeeting: async () => ({ fallback: true }), streamGeminiChat: async () => { app.send('onGeminiStreamError', error, { streamId: 7 }); } } });
    await app.show('MeetingPage', { meeting, onBack() {}, onOpenSettings() {} });
    const bar = app.find('input[placeholder="Ask about this meeting..."]');
    await app.type(bar, QUESTION);
    await app.press(bar, 'Enter');
    await app.pass(1500);
    const line = last(app);
    await app.close();
    return line;
  },
};

/**
 * The notepad's Ask, or one of its chips. A question about a finished meeting goes through the
 * search, one about a running meeting through the normal chat. A live helper answers with the
 * reason; a recipe's call is rejected with it, which Electron words in its own way.
 */
const notepad = async (error, phase, chip) => {
  let app;
  app = await loadReal(`export { default as Notepad } from './src/components/NotesWindow';`, {
    stub: { 'NotesEditor$': `import React from 'react'; export const NotesEditor = React.forwardRef(() => null); export default NotesEditor;` },
    api: {
      liveNotesGetState: async () => ({ phase, text: '', meetingId: 'm1' }), getMeetingDetails: async () => meeting, modesGetAll: async () => [],
      ragQueryMeeting: async () => { await app.emit('onRAGStreamError', { meetingId: 'm1', error }); return { success: false, error }; },
      streamGeminiChat: async () => { await app.emit('onGeminiStreamError', error, {}); },
      generateLiveHelper: async () => ({ text: null, error }),
      runNoteRecipe: async () => { throw new Error(`Error invoking remote method 'note-recipe:run': Error: ${error}`); },
    },
  });
  const page = await app.mount(app.Notepad, {});
  await app.settle(200);
  const box = app.find('input', 'Ask anything');
  await app.act(async () => { box.dispatchEvent(new FakeEvent('focusin')); });
  if (chip) await app.click(app.find('button', chip));
  else {
    await app.type(box, QUESTION);
    await app.act(async () => { box.closest('form').dispatchEvent(new FakeEvent('submit')); });
  }
  await app.settle(200);
  const line = app.find('button', 'Retry').parentNode.querySelector('p').textContent;
  await page.unmount();
  return line;
};
for (const [what, phase, chip] of [
  ['Ask, in a meeting that is running', 'live'], ['Ask, in a meeting that is over', 'ended'],
  ['live helper', 'live', 'What did I miss'], ['recipe', 'ended', 'List my todos'],
]) {
  describe(`the notepad's ${what}`, () => {
    for (const reason of REASONS) test(reason.slice(0, 48), async () => assert.equal(await notepad(reason, phase, chip), reason));
    test('anything else: one plain sentence, as before', async () => assert.match(await notepad(OTHER, phase, chip), /^Couldn.t get an answer\. Check your AI provider in Settings, then ask again\.$/));
  });
}

for (const [page, ask] of Object.entries(PAGES)) {
  for (const searchReady of [true, false]) {
    describe(`${page}, search ${searchReady ? '' : 'not '}ready`, () => {
      for (const reason of REASONS) test(reason.slice(0, 48), async () => assert.equal(await ask(reason, searchReady), reason));
      test('anything else: one plain sentence, as before', async () => assert.match(await ask(OTHER, searchReady), /^Couldn't get a response\. Please (?:try again|check your settings)\.$/));
    });
  }
}
