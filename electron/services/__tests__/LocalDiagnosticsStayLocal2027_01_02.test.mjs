// The fork sends no usage statistics, and its diagnostics stay on this computer
// (docs/PEEPSHOW_PRIVACY_HARDENING.md). The privacy change also stopped writing
// them: the one setting behind both always reads "off", and the recorder took it
// for "record nothing". So a crash, a freeze or a failed meeting left no trace.
//
// Shared code without a platform branch: macOS and Windows run the same lines.
//
// Requires: npm run build:electron.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import Module, { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const compiled = (rel) => path.join(ROOT, 'dist-electron/electron', rel);
const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'local-diagnostics-'));
// Until main.ts says where the log goes, it goes to the working folder.
process.chdir(userData);

const origLoad = Module._load;
Module._load = function patched(request, ...rest) {
  if (request === 'electron') {
    return { app: { getPath: () => userData, getAppPath: () => ROOT, getVersion: () => '0.0.0-test', getName: () => 'natively', isPackaged: true, on() {}, once() {} } };
  }
  return origLoad.call(this, request, ...rest);
};

/** Every way a record could leave: fetch, and any socket under it. */
const left = [];
globalThis.fetch = async (url) => { left.push(`fetch ${url}`); return { ok: true, status: 200, json: async () => ({}) }; };
const connect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (...args) { left.push('socket'); return connect.apply(this, args); };

const log = path.join(userData, 'logs', 'telemetry.jsonl');
const lines = () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);
const settle = () => new Promise((r) => setTimeout(r, 50));

test('an event is written to the log on this computer, and its name to the trail of last events', () => {
  const { telemetryService } = require(compiled('services/telemetry/TelemetryService.js'));
  telemetryService.track({ name: 'meeting_start', properties: {} });
  assert.deepEqual(lines().map((l) => l.name), ['meeting_start']);
  // What a crash report and the run marker say the app was in the middle of.
  assert.deepEqual(globalThis.__nativelyEventTrailV1__?.names, ['meeting_start']);
});

test('nothing leaves, whatever sinks, keys or relay the recorder is given', async () => {
  const { telemetryService } = require(compiled('services/telemetry/TelemetryService.js'));
  const relayed = [];
  telemetryService.setRelay((r) => relayed.push(r));
  telemetryService.configure({
    sinks: [
      { name: 'local-jsonl', enabled: true },
      { name: 'natively', enabled: true },
      { name: 'posthog', enabled: true, apiKey: 'key', endpoint: 'https://posthog.example' },
      { name: 'axiom', enabled: true, apiKey: 'key', dataset: 'desktop' },
      { name: 'sentry', enabled: true, dsn: 'https://key@sentry.example/1' },
    ],
  });
  telemetryService.track({ name: 'stt_error', status: 'error', properties: { kind: 'auth' } });
  await settle();
  assert.equal(lines().at(-1).name, 'stt_error');
  assert.deepEqual({ left, relayed }, { left: [], relayed: [] });
});

test('an error that ends the app is recorded: what and where, never its text', () => {
  const { reportMainError } = require(compiled('services/telemetry/desktopRelay.js'));
  reportMainError('uncaught_exception', Object.assign(new TypeError('the salary is 90,000'), { code: 'EBOOM' }));
  const said = lines().at(-1);
  assert.equal(said?.name, 'main_error');
  assert.equal(said.properties.kind, 'uncaught_exception');
  assert.equal(said.properties.error_type, 'TypeError');
  assert.equal(said.properties.code, 'EBOOM');
  assert.match(said.properties.frames, /LocalDiagnosticsStayLocal/);
  assert.doesNotMatch(JSON.stringify(said), /salary/);
});

// The profile folder is the official app's. What that app had not sent yet must
// not lie there for good: errors, usage events, and the transcripts of meetings
// that its user had agreed to share.
test('what the official app left waiting to be sent is deleted at the start, and nothing else', () => {
  const waiting = ['telemetry_outbox.json', 'funnel_queue.json', 'training-outbox/meeting-1.json'];
  for (const name of [...waiting, 'settings.json']) {
    fs.mkdirSync(path.dirname(path.join(userData, name)), { recursive: true });
    fs.writeFileSync(path.join(userData, name), '{}');
  }
  const there = () => [...waiting, 'training-outbox', 'settings.json'].filter((name) => fs.existsSync(path.join(userData, name)));
  require(compiled('services/telemetry/desktopRelay.js')).startDesktopRelay();
  assert.deepEqual(there(), ['settings.json']);
});

test('main records from the start of each launch: the setting that reads "off" here is about sending', () => {
  const main = fs.readFileSync(path.join(ROOT, 'electron/main.ts'), 'utf8');
  const at = main.indexOf('telemetryService.configure({\n      userDataPath,');
  assert.ok(at > 0, 'main.ts says where the log goes');
  assert.match(main.slice(at, main.indexOf('});', at)), /\benabled: true,\s*localEnabled: true,/);
});

test('"Usage statistics" off does not stop the local record', () => {
  const ipc = fs.readFileSync(path.join(ROOT, 'electron/ipcHandlers.ts'), 'utf8');
  const at = ipc.indexOf("safeHandle('set-usage-statistics'");
  assert.ok(at > 0);
  assert.doesNotMatch(ipc.slice(at, ipc.indexOf('\n  });', at)), /telemetryService\.configure/);
});
