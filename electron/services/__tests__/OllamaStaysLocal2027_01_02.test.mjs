// Ollama's cloud models do not pass for local ones (2027-01-02).
//
// Ollama lists its cloud models ("gpt-oss:120b-cloud") with the installed ones,
// newest first, and answers for them on this computer's address. The network
// policy allows that address, so it cannot see that Ollama sends the question
// on to its own servers. The app took the first model in the list when none was
// chosen, or when the chosen one was gone: also for text that the user does not
// let out of the computer.
//
// The compiled AI client against a fake Ollama; what is asked is read on the wire.
//
// Platform: shared code without a platform branch; one run covers macOS and Windows.
//
// Run: npm run build:electron && node --test electron/services/__tests__/OllamaStaysLocal2027_01_02.test.mjs
import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { fakeOllama, helper, ask, setMode, setScopes, fakeCredentials, isolateSingletons, dist, require } from './fakeOllamaHarness.mjs';

const { policyRefusal } = await import('../../../src/lib/policyRefusal.mjs');
isolateSingletons();

const CLOUD = 'gpt-oss:120b-cloud';
const COPY = 'fast';
const HERE = 'qwen2.5:4b';

describe('Ollama means the models on this computer', () => {
  let ollama; let url;
  const boot = async (models) => { ollama = fakeOllama(models, { cloud: [CLOUD, COPY] }); url = await ollama.start(); };
  const asked = () => ollama.chats().map((chat) => chat.body.model);
  beforeEach(() => { fakeCredentials(); setScopes({}); setMode('vision_first'); });
  afterEach(async () => { await ollama?.stop(); ollama = null; });

  test('its cloud models are not in the list, also under another name', async () => {
    await boot({ [CLOUD]: false, [COPY]: false, [HERE]: false });
    assert.deepEqual(await helper(url, HERE).getOllamaModels(), [HERE]);
  });

  test('none chosen: an installed one is picked, although the cloud model is newer', async () => {
    await boot({ [CLOUD]: false, [HERE]: false });
    const h = helper(url, '');
    await h.switchToOllama();
    assert.equal(h.ollamaModel, HERE);
  });

  test('text that may not leave the computer goes to an installed model', async () => {
    await boot({ [CLOUD]: false, [HERE]: false });
    setScopes({ transcript: false });
    const h = helper(url, CLOUD);
    assert.equal(await h.ensureOllamaModelSelected(), true);
    assert.equal(h.ollamaModel, HERE);
  });

  for (const [what, name] of [['one that was chosen earlier', CLOUD], ['a copy of one under another name', COPY]]) {
    test(`${what} is not asked, and the reason is given`, async () => {
      await boot({ [name]: false });
      const h = helper(url, name);
      await h.getOllamaModels();
      const why = `Peepshow's network policy blocked the model ${name}: Ollama runs it on its own servers. Choose a model that is installed on this computer.`;
      await assert.rejects(h.callOllama('what was said?'), (error) => policyRefusal(error) === why);
      let answer = '';
      for await (const piece of h.streamWithOllama('what was said?')) answer += piece;
      assert.equal(policyRefusal(answer), why, 'a stream says it in place of the answer, as with every failure of Ollama');
      assert.deepEqual(asked(), [], 'no question reached Ollama');
    });
  }

  test('an installed model is asked as before', async () => {
    await boot({ [CLOUD]: false, [HERE]: false });
    assert.equal(await helper(url, HERE).callOllama('hello'), 'local model reply');
    assert.deepEqual(asked(), [HERE]);
  });
});
