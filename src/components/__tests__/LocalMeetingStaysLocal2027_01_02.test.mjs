// A meeting held with a model on the user's own computer, while the Active Model is a cloud
// model (2027-01-02).
//
// - The overlay selected the Active Model each time its window was built, so a window built
//   anew in mid-meeting took the cloud model for a meeting that had gone on without it.
// - When the local model could not write the notes, Try again asked the cloud model. It asks the
//   local one again. The Active Model is asked only with a button that says so.
//
// The real pages on a stand-in DOM. No platform input: one run covers macOS and Windows.
import { test, describe, before } from 'node:test';
import assert from 'node:assert/strict';
import { bundle, start } from './mountInFakeDom.mjs';
import { loadReal } from './mountRealFixture.mjs';
import { NOTES_PAGES, failedMeeting } from './notesPagesFixture.mjs';

let code;
before(async () => {
  code = await bundle(`export { default as Overlay } from './src/components/NativelyInterface';`);
});

describe('the overlay window is built', () => {
  const open = async (localModel) => {
    const app = start(code, { search: '?window=overlay', api: {
      getDefaultModel: async () => ({ model: 'gemini-3.8-flash' }),
      getCurrentLlmConfig: async () => ({ provider: 'ollama', model: 'llama3', modelId: 'llama3', displayName: 'llama3', isOllama: true, localModel }),
    } });
    await app.show('Overlay');
    await app.pass(500);
    const selected = app.callsTo('setModel').map(([model]) => model);
    await app.close();
    return selected;
  };
  test('a local model that is running stays', async () => assert.deepEqual(await open('ollama-llama3'), []));
  test('else the Active Model is selected, as before', async () => assert.deepEqual(await open(null), ['gemini-3.8-flash']));
});

const WHY = 'You held this meeting with a local model, so only a local model is asked for its notes. Start it, then try again. Your Active Model can write them too. If it is a cloud model, it gets the transcript.';
for (const [name, open] of Object.entries(NOTES_PAGES)) {
  describe(`${name}: the notes of a meeting failed`, () => {
    const shown = async (localModel) => {
      const page = await open(failedMeeting({}, localModel ? { localModel } : {}), { regenerateMeetingSummary: async () => ({ success: false }) });
      return { ...page, press: async (text) => { await page.press(text); return page.callsTo('regenerateMeetingSummary').at(-1)[1] ?? {}; } };
    };

    test('it was held with a local model: the page says so, and the Active Model needs its own button', async () => {
      const { press, says, close } = await shown('ollama-llama3');
      assert.equal(says(WHY), 1);
      assert.deepEqual(await press('Try again'), {});
      assert.deepEqual(await press('Use the Active Model'), { activeModel: true });
      await close();
    });

    test('it was held with a cloud model: as before', async () => {
      const { button, press, says, close } = await shown();
      assert.equal(says('local model'), 0);
      assert.equal(button('Use the Active Model'), undefined);
      assert.deepEqual(await press('Try again'), {});
      await close();
    });
  });
}

test('the notepad says when of an attached picture only the name was added', async () => {
  const message = 'Only the name of the picture was added: no AI could read it.';
  let read = false;
  const app = await loadReal(`export { default as Notepad } from './src/components/NotesWindow';`, {
    stub: { 'NotesEditor$': `import React from 'react'; export const NotesEditor = React.forwardRef(() => null); export default NotesEditor;` },
    api: { liveNotesGetState: async () => ({ phase: 'live', text: '', meetingId: null }), modesGetAll: async () => [], liveNotesAttachImage: async () => (read ? { count: 1 } : { count: 1, message }) },
  });
  const page = await app.mount(app.Notepad, {});
  await app.settle(200);
  const attach = async () => {
    await app.click(app.find('button', 'More'));
    await app.click(app.body.querySelectorAll('[role=menuitem]').find((item) => /image/i.test(item.textContent)), 60);
    return app.body.querySelector('[role=status]')?.textContent;
  };
  read = true;
  assert.equal(await attach(), undefined);
  read = false;
  assert.equal(await attach(), message);
  await page.unmount();
});
