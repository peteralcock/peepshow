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

const TEXT = 'A whiteboard with the plan for May.';
let readsPictures; let whileListing; let whileAnswering; let reading; let running;
let queue = []; // the last screenshots, as ScreenshotHelper keeps them
const readers = []; // who was handed a picture to read it
const asked = []; // who was asked a question, in what words, and with how many pictures
const meta = {};
const press = (pictures) => live('What now?', pictures);
const h = loadHandlers({ appState: {
  processingHelper: { getLLMHelper: () => running }, getScreenshotQueue: () => queue,
  getIntelligenceManager: () => stub({ liveMeetingMetadata: () => meta, runCodeHint: press, runBrainstorm: press }),
} });
const sharp = h.require('sharp');
const { LLMHelper } = h.require(compiled('LLMHelper.js'));
const { IntelligenceEngine } = h.require(compiled('IntelligenceEngine.js'));
const { SessionTracker } = h.require(compiled('SessionTracker.js'));
const { noteScreenshotCopy } = h.require(compiled('context-intelligence/question/conversation-state.js'));
const { transcribeScreenForMemory } = h.require(compiled('services/screen/screenTranscription.js'));
globalThis.__nativelyCredentialsManagerV1__ = stub({
  getDisabledProviders: () => [], getAllCredentials: () => ({}), getNinerouterVisionModels: () => [], getOpenaiApiKey: () => 'key-openai',
  anyVisionProviderConfigured: () => true,
});
globalThis.__nativelyGetLLMHelper = () => running;
h.start();
const overlay = h.windowOf(71);

/** The real client: who is selected, and what was shown to whom. What its models say is the stand-in's. */
async function* answer(who, words, pictures = []) { asked.push({ who, words, pictures: pictures.length }); yield 'The plan for May.'; whileAnswering?.(); }
const client = () => Object.assign(new LLMHelper('key-gemini', false), {
  _streamChatInner(words, pictures) { return answer(this.localSelectionId() ?? 'cloud', words, pictures); },
  streamWithOllama: (words, _context, _system, pictures) => answer('ollama-llava', words, pictures),
  streamWithOpenai: (words) => answer('cloud', words),
  streamWithOpenaiMultimodal: (words, pictures) => answer('cloud', words, pictures),
  runVisionRequest: async (reader) => { readers.push(reader); await reading; return TEXT; },
  resolveOllamaRecordTarget: async () => { whileListing?.(); },
  getOllamaRecordTarget: () => (running.isUsingOllama() && readsPictures ? { model: 'llava', url: 'http://127.0.0.1:11434' } : null),
});
/** By the user, or by the app when the meeting ends: Stop brings the Active Model back. */
const cloudIsPicked = () => running.setModel('gpt-5.5', []);

beforeEach(() => {
  running = client(); running.setModel('ollama-llava', []);
  readsPictures = true; whileListing = whileAnswering = reading = undefined;
  readers.length = asked.length = 0; delete meta.attachedImages;
});
after(() => { delete globalThis.__nativelyGetLLMHelper; h.remove(); setTimeout(() => process.exit(process.exitCode ?? 0), 50).unref(); });

let made = 0;
const folder = path.join(h.userData, 'screenshots');
/** The same folder by another path, as /var is /private/var on a Mac. A junction needs no rights on Windows. */
const otherPath = () => {
  const link = path.join(h.userData, 'screenshots-by-another-path');
  if (!fs.existsSync(link)) fs.symlinkSync(folder, link, 'junction');
  return link;
};
/** A picture never seen before: what was read once is not read again. */
async function picture() {
  fs.mkdirSync(folder, { recursive: true });
  const file = path.join(folder, `shown-${process.pid}-${made += 1}.png`);
  const [r, g, b] = crypto.randomBytes(3);
  await sharp({ create: { width: 320, height: 90, channels: 3, background: { r, g, b } } }).png().toFile(file);
  return file;
}

/** A live button, or a question in the overlay or on the phone. */
const live = async (...call) => { let text = ''; for await (const piece of running.streamChat(...call)) text += piece; return text; };
/** Who was asked, each with the number of pictures that came along. */
const askedWith = () => asked.map(({ who, pictures }) => [who, pictures]);

describe('the text of a picture, kept for later questions', () => {
  test('the selected model reads it', async () => {
    assert.match(await transcribeScreenForMemory([await picture()]), /plan for May/);
    cloudIsPicked();
    assert.match(await transcribeScreenForMemory([await picture()]), /plan for May/);
    assert.deepEqual(readers, ['ollama', 'openai']);
  });

  test('the Active Model is back before Ollama has listed its models: nobody reads it', async () => {
    whileListing = cloudIsPicked;
    assert.equal(await transcribeScreenForMemory([await picture()]), '');
    assert.deepEqual(readers, []);
  });

  test('of two pictures, the one still to be read when the Active Model is back is not read', async () => {
    reading = { then: (done) => { cloudIsPicked(); done(); } };
    assert.match(await transcribeScreenForMemory([await picture(), await picture()]), /plan for May/);
    assert.deepEqual(readers, ['ollama']);
  });
});

describe('a live button, or a question in the overlay or on the phone, with a screenshot', () => {
  const question = (shown) => live('What is the plan?', [shown]);

  for (const [what, handedOver] of [['the screenshot itself', (shown) => shown], ['a smaller copy of it (Code hint, Brainstorm)', (shown) => { noteScreenshotCopy(`${shown}.copy.jpg`, shown); return `${shown}.copy.jpg`; }]]) {
    test(`${what}: a cloud model is picked while the local one answers, and does not read it afterwards`, async () => {
      const shown = await picture();
      whileAnswering = cloudIsPicked;
      assert.equal(await question(handedOver(shown)), 'The plan for May.');
      assert.equal(await transcribeScreenForMemory([shown]), '');
      assert.deepEqual(readers, []);
    });
  }

  for (const [what, again] of [
    ['the correction of an answer', (turn) => running.replayAnswerCall(turn, 'The code failed a test. Correct it.')],
    ['a second try at an answer that did not come in time', (turn) => running.retryAnswerCall(turn, new AbortController().signal)],
  ]) {
    test(`${what}: made by the local model that was asked, also when a cloud model is picked by then`, async () => {
      const shown = await picture();
      const turn = new AbortController().signal;
      const call = ['What is the plan?', [shown], undefined, undefined, true, true, [], turn];
      running.rememberAnswerCall(turn, call);
      whileAnswering = cloudIsPicked;
      await live(...call);
      await live(...again(turn));
      assert.deepEqual(askedWith(), [['ollama-llava', 1], ['ollama-llava', 1]]);
      assert.equal(await transcribeScreenForMemory([shown]), '');
      assert.deepEqual(readers, []);
    });
  }

  test('the same screenshot, then shown to the cloud model by the user: that one reads it', async () => {
    const shown = await picture();
    await question(shown);
    cloudIsPicked();
    await question(shown);
    assert.deepEqual(askedWith(), [['ollama-llava', 1], ['cloud', 1]]);
    assert.match(await transcribeScreenForMemory([shown]), /plan for May/);
    assert.deepEqual(readers, ['openai']);
  });
});

describe('a button pressed with no screenshot attached: the last ones go along', () => {
  for (const button of ['generate-code-hint', 'generate-brainstorm']) {
    test(`${button}: a cloud model picked by then gets only what the local one was not shown`, async () => {
      queue = [await picture(), await picture()];
      await overlay.invoke(button);
      cloudIsPicked();
      await overlay.invoke(button);
      queue = [...queue, await picture()];
      await overlay.invoke(button);
      assert.deepEqual(askedWith(), [['ollama-llava', 2], ['cloud', 0], ['cloud', 1]]);
    });
  }
});

describe('What to answer with a screenshot: the app asks again by itself, and a cloud model is picked by then', () => {
  const START = 'So what is the plan for';
  /** The interviewer is still speaking at the press. */
  function meeting() {
    const engine = new IntelligenceEngine(running, new SessionTracker());
    engine.recordLiveTurn = () => {}; // it has the screenshot read: here the test does
    const says = (text, final) => engine.handleTranscript({ speaker: 'interviewer', text, timestamp: Date.now(), final, confidence: 0.9 });
    says('We talk about the whiteboard now.', true);
    says(START, false);
    return { engine, finish: () => says(`${START} May and June?`, true) };
  }
  const press = (engine, pictures, more) => engine.runWhatShouldISay(undefined, 0.8, pictures, { skipCooldown: true, forceFresh: true, ...more });
  const askedTwice = async () => { for (let i = 0; i < 400 && asked.length < 2; i += 1) await sleep(5); };
  const ONLY_LOCAL = [['ollama-llava', 1], ['ollama-llava', 1]];

  for (const [when, event] of [['while the answer is written', 'suggested_answer_token'], ['after the answer', 'suggested_answer']]) {
    test(`the question is finished ${when}`, async () => {
      const { engine, finish } = meeting();
      const shown = await picture();
      whileAnswering = () => { whileAnswering = undefined; cloudIsPicked(); if (event === 'suggested_answer_token') finish(); };
      if (event === 'suggested_answer') engine.once(event, finish);
      await press(engine, [shown]);
      await askedTwice();
      assert.deepEqual(askedWith(), ONLY_LOCAL);
      assert.equal(await transcribeScreenForMemory([shown]), '');
    });
  }

  test('the answer was a refusal, and the part of the screen without the tabs is shown', async () => {
    const { engine } = meeting();
    const answerRef = {};
    whileAnswering = cloudIsPicked;
    await press(engine, [await picture()], { answerRef });
    const part = await picture();
    await press(engine, [part], { answerRef });
    assert.deepEqual(askedWith(), ONLY_LOCAL);
    assert.equal(await transcribeScreenForMemory([part]), '');
  });

  test('pressed again by the user: the cloud model answers', async () => {
    const { engine } = meeting();
    const shown = await picture();
    await press(engine, [shown]);
    cloudIsPicked();
    await press(engine, [shown]);
    assert.deepEqual(askedWith(), [['ollama-llava', 1], ['cloud', 1]]);
  });
});

describe('a question to Direct Assist', () => {
  let count = 0;
  /** `read`: how many pictures have been read once the question is done. They are read after the answer. */
  const ask = async ({ shown, before, read = 0 } = {}) => {
    const requestId = `shown-${count += 1}`;
    assert.equal((await overlay.invoke('set-direct-assist-enabled', true)).success, true);
    const history = before ? [{ role: 'user', content: 'What is the plan?', imagePaths: [before] }, { role: 'assistant', content: 'The plan for May.' }] : [];
    const reply = await overlay.invoke('direct-assist-stream', { requestId, source: 'typed', currentRequest: 'And June?', history, ...(shown && { imagePaths: [shown] }) });
    assert.equal(reply.accepted, true, reply.error?.message);
    for (let i = 0; i < 400 && !overlay.sent.some(({ data }) => data?.requestId === requestId && data.type === 'done'); i += 1) await sleep(5);
    for (let i = 0; i < 60 && (read === 0 || readers.length < read); i += 1) await sleep(5);
  };

  test('with a screenshot: the local model that answered reads it', async () => {
    await ask({ shown: await picture(), read: 1 });
    assert.deepEqual(readers, ['ollama']);
  });

  test('a cloud model is picked before the answer has ended: nobody reads the screenshot', async () => {
    whileAnswering = cloudIsPicked;
    await ask({ shown: await picture() });
    assert.deepEqual(readers, []);
  });

  for (const [what, seenAs] of [['', (shown) => shown], [', which the window knows by another path', (shown) => path.join(otherPath(), path.basename(shown))]]) {
    test(`after one with a screenshot${what}: a cloud model picked by then does not get the screenshot, and is told so`, async () => {
      const shown = seenAs(await picture());
      whileAnswering = cloudIsPicked;
      await ask({ shown });
      await ask({ before: shown });
      assert.deepEqual(askedWith(), [['ollama-llava', 1], ['cloud', 0]]);
      assert.match(asked[1].words, /was kept on this device/);
    });
  }

  test('after one with a screenshot that nobody has read yet: the local model gets it again', async () => {
    readsPictures = false;
    const shown = await picture();
    await ask({ shown });
    await ask({ before: shown });
    assert.deepEqual(askedWith(), [['ollama-llava', 1], ['ollama-llava', 1]]);
  });

  test('with a screenshot that the local model was shown before: the user shows it to the cloud model, and that one reads it', async () => {
    const shown = await picture();
    await live('What is the plan?', [shown]);
    cloudIsPicked();
    await ask({ shown, read: 1 });
    assert.deepEqual(askedWith(), [['ollama-llava', 1], ['cloud', 1]]);
    assert.deepEqual(readers, ['openai']);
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
