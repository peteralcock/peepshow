// A picture shown to a local model is read by no cloud model (2027-01-02).
//
// Its text is kept for later questions and for the notes, and it is read only after the
// answer, once Ollama has said what it has installed. Stop brings the Active Model back,
// so a picture shown just before it was read by that one. And a picture attached to the
// notes that the local model cannot read was said to be added, when only its name was.
//
// The real handlers and the real reader; the models behind them are stand-ins.
// Platform: shared code without a platform branch; one run covers macOS and Windows.
//
// Run: npm run build:electron && node --test electron/services/__tests__/LocalPicturesStayLocal2027_01_02.test.mjs
import { test, describe, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { loadHandlers, compiled, sleep, stub } from './ipcHandlersHarness.mjs';

const CLOUD = { provider: 'openai', model: 'gpt-5.5' };
const LOCAL = { provider: 'ollama', model: 'llava' };
const TEXT = 'A whiteboard with the plan for May.';
let selection; let readsPictures; let whileListing; let whileAnswering; let reading;
const readers = []; // who was handed a picture
const meta = {};
const llm = stub({
  getDirectAssistSelection: () => selection,
  selectionWorksAlone: () => selection === LOCAL,
  selectionStaysOnDevice: () => selection === LOCAL,
  isUsingOllama: () => selection === LOCAL,
  resolveOllamaRecordTarget: async () => { whileListing?.(); },
  getOllamaRecordTarget: () => (selection === LOCAL && readsPictures ? { model: 'llava', url: 'http://127.0.0.1:11434' } : null),
  streamDirectAssist: async function* answer() { yield 'The plan for May.'; whileAnswering?.(); },
  runVisionRequest: async (reader) => { readers.push(reader); await reading; return TEXT; },
});
const h = loadHandlers({ appState: {
  processingHelper: { getLLMHelper: () => llm }, getIntelligenceManager: () => stub({ liveMeetingMetadata: () => meta }),
} });
const sharp = h.require('sharp');
const { transcribeScreenForMemory } = h.require(compiled('services/screen/screenTranscription.js'));
globalThis.__nativelyCredentialsManagerV1__ = stub({
  getDisabledProviders: () => [], getAllCredentials: () => ({}), getNinerouterVisionModels: () => [], getOpenaiApiKey: () => 'key-openai',
  anyVisionProviderConfigured: () => true,
});
globalThis.__nativelyGetLLMHelper = () => llm;
h.start();
const overlay = h.windowOf(71);
beforeEach(() => {
  selection = LOCAL; readsPictures = true; whileListing = whileAnswering = reading = undefined;
  readers.length = 0; delete meta.attachedImages;
});
after(() => { delete globalThis.__nativelyGetLLMHelper; h.remove(); setTimeout(() => process.exit(process.exitCode ?? 0), 50).unref(); });

let made = 0;
/** A picture never seen before: what was read once is not read again. */
async function picture() {
  const folder = path.join(h.userData, 'screenshots');
  fs.mkdirSync(folder, { recursive: true });
  const file = path.join(folder, `shown-${process.pid}-${made += 1}.png`);
  const [r, g, b] = crypto.randomBytes(3);
  await sharp({ create: { width: 320, height: 90, channels: 3, background: { r, g, b } } }).png().toFile(file);
  return file;
}
const activeModelIsBack = () => { selection = CLOUD; };

describe('the text of a picture, kept for later questions', () => {
  test('the selected model reads it', async () => {
    assert.match(await transcribeScreenForMemory([await picture()]), /plan for May/);
    selection = CLOUD;
    assert.match(await transcribeScreenForMemory([await picture()]), /plan for May/);
    assert.deepEqual(readers, ['ollama', 'openai']);
  });

  test('the Active Model is back before Ollama has listed its models: nobody reads it', async () => {
    whileListing = activeModelIsBack;
    assert.equal(await transcribeScreenForMemory([await picture()]), '');
    assert.deepEqual(readers, []);
  });

  test('of two pictures, the one still to be read when the Active Model is back is not read', async () => {
    reading = { then: (done) => { activeModelIsBack(); done(); } };
    assert.match(await transcribeScreenForMemory([await picture(), await picture()]), /plan for May/);
    assert.deepEqual(readers, ['ollama']);
  });
});

describe('a question to Direct Assist with a screenshot', () => {
  let asked = 0;
  const ask = async () => {
    const requestId = `shown-${asked += 1}`;
    assert.equal((await overlay.invoke('set-direct-assist-enabled', true)).success, true);
    const reply = await overlay.invoke('direct-assist-stream', { requestId, source: 'typed', currentRequest: 'What is the plan?', history: [], imagePaths: [await picture()] });
    assert.equal(reply.accepted, true, reply.error?.message);
    for (let i = 0; i < 400 && !overlay.sent.some(({ data }) => data?.requestId === requestId && data.type === 'done'); i += 1) await sleep(5);
    for (let i = 0; i < 60 && !readers.length; i += 1) await sleep(5); // the picture is read after the answer
  };

  test('the local model that answered reads the picture', async () => {
    await ask();
    assert.deepEqual(readers, ['ollama']);
  });

  test('the Active Model is back before the answer has ended: nobody reads it', async () => {
    whileAnswering = activeModelIsBack;
    await ask();
    assert.deepEqual(readers, []);
  });
});

describe('a picture attached to the notes', () => {
  const attach = async () => {
    const picked = await picture();
    h.electron.dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [picked] });
    return overlay.invoke('live-notes:attach-image');
  };

  test('the local model reads it: the notes have its text', async () => {
    assert.deepEqual(await attach(), { count: 1 });
    assert.match(meta.attachedImages[0].description, /plan for May/);
  });

  test('the local model reads no pictures: the button says that only the name was added', async () => {
    readsPictures = false;
    assert.deepEqual(await attach(), { count: 1, message: 'Only the name of the picture was added: no AI could read it.' });
    assert.deepEqual(readers, []);
  });

  test('a slow model: nothing is said, and the text follows', { timeout: 20_000 }, async (t) => {
    let finish;
    reading = new Promise((done) => { finish = done; });
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const attaching = attach();
    const turns = async (until) => { for (let i = 0; i < 20_000 && !until(); i += 1) await new Promise((next) => setImmediate(next)); };
    await turns(() => readers.length);
    t.mock.timers.tick(6_000);
    assert.deepEqual(await attaching, { count: 1 });
    finish();
    await turns(() => /plan for May/.test(meta.attachedImages[0].description));
    assert.match(meta.attachedImages[0].description, /plan for May/);
  });
});
