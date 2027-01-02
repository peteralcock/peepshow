// What was said stayed on the disk of this computer without anyone asking:
// - the Nemotron local model wrote 80 characters of every utterance to the log,
//   which people send along with a report (the worker beside it already kept
//   them out, NATIVELY_STT_LOG_TEXT=1);
// - a run from source (`npm start`) wrote the whole audio sent to ElevenLabs
//   to elevenlabs_debug.raw in the home folder (Google's asks first,
//   NATIVELY_STT_DUMP=1). Peepshow is always run from source.
//
// The real classes, in a home folder of the test's own. No platform branch.
// Requires: npm run build:electron.
import './_noNetwork.mjs'; // nothing here leaves the computer
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Module, { createRequire } from 'node:module';
import { EventEmitter } from 'node:events';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'speech-off-disk-'));
Object.assign(process.env, { HOME: home, USERPROFILE: home });
const origLoad = Module._load;
Module._load = function patched(request, ...rest) {
  if (request === 'electron') return { app: { isPackaged: false, getPath: () => home, getAppPath: () => ROOT, getVersion: () => '0', isReady: () => false, on() {} } };
  return origLoad.call(this, request, ...rest);
};
const load = (name) => require(path.join(ROOT, 'dist-electron/electron/audio', `${name}.js`))[name];

test('the Nemotron log lines say how much was heard, not what', (t) => {
  const lines = [];
  for (const level of ['log', 'warn', 'error']) t.mock.method(console, level, (...args) => lines.push(args.join(' ')));
  const LocalWhisperSTT = load('LocalWhisperSTT');
  const stt = new LocalWhisperSTT('onnx-community/nemotron-speech-streaming-en-0.6b');
  const heard = [];
  stt.on('transcript', ({ text, isFinal }) => heard.push(`${isFinal ? 'final' : 'partial'}: ${text}`));
  const worker = Object.assign(new EventEmitter(), { postMessage() {}, terminate() {} });
  Object.assign(stt, { worker, workerReady: true, isActive: true, streamingTaskId: 's1' });
  stt.attachWorkerListeners();
  worker.emit('message', { type: 'partial', taskId: 's1', text: 'My password is swordfish.' });
  worker.emit('message', { type: 'result', taskId: 't1', text: 'My password is swordfish.' });
  assert.ok(heard.includes('final: My password is swordfish.'), `the words arrive: ${heard}`);
  assert.equal(lines.filter((l) => l.includes('raw=25ch')).length, 2, lines.join('\n'));
  assert.doesNotMatch(lines.join('\n'), /swordfish/);
});

test('a run from source leaves no recording in the home folder', async (t) => {
  t.mock.method(console, 'log', () => {});
  const ElevenLabsStreamingSTT = load('ElevenLabsStreamingSTT');
  for (const [asked, files] of [[undefined, []], ['1', ['elevenlabs_debug.raw']]]) {
    process.env.NODE_ENV = 'development';
    if (asked) process.env.NATIVELY_STT_DUMP = asked; else delete process.env.NATIVELY_STT_DUMP;
    const stt = new ElevenLabsStreamingSTT('a-key');
    await new Promise((resolve) => setTimeout(resolve, 50)); // the file opens a little later
    stt.stop();
    assert.deepEqual(fs.readdirSync(home).filter((f) => f.endsWith('.raw')), files, `NATIVELY_STT_DUMP=${asked}`);
  }
});
