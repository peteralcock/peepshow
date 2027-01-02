// Client TelemetryService remote sinks (PostHog / Axiom / Sentry): Peepshow has
// none, whatever it is given. Drives the COMPILED service with a fake
// globalThis.fetch (no network). Proves:
//   • a sink with its key gets nothing; the event is in the local JSONL record
//   • a log that cannot be written never breaks track()
//   • secrets never appear in the local JSONL record

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const telemetryPath = path.resolve(process.cwd(), 'dist-electron/electron/services/telemetry/TelemetryService.js');
const { TelemetryService, parseClientSentryDsn } = await import(pathToFileURL(telemetryPath).href);

function tmpLog() {
  return path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'tel-')), 'events.jsonl');
}

test('PostHog, Axiom and Sentry get nothing, each with its key: the events are in the local log only', async () => {
  const calls = [];
  const orig = globalThis.fetch;
  globalThis.fetch = (url) => { calls.push(url); return Promise.resolve({ ok: true }); };
  try {
    const sinks = [
      { name: 'posthog', enabled: true, apiKey: 'phk_test', endpoint: 'https://us.posthog.com/', distinctId: 'nd_abc' },
      { name: 'axiom', enabled: true, apiKey: 'axm_tok', dataset: 'natively-desktop' },
      { name: 'sentry', enabled: true, dsn: 'https://pub@o1.ingest.sentry.io/9', release: 'v2', environment: 'production' },
    ];
    const logFile = tmpLog();
    const config = { enabled: true, localEnabled: true, logFilePath: logFile };
    const given = new TelemetryService({ ...config, sinks });
    const configured = new TelemetryService(config);
    configured.configure({ sinks }); // the way main.ts hands them over
    for (const svc of [given, configured]) {
      svc.track({ name: 'meeting_start', properties: { mode: 'interview' } });
      svc.track({ name: 'provider_error', status: 'error', properties: { provider: 'deepgram' } }); // the kind for Sentry
    }
    await new Promise((r) => setTimeout(r, 20));
    assert.deepEqual(calls, []);
    const names = fs.readFileSync(logFile, 'utf8').trim().split('\n').map((l) => JSON.parse(l).name);
    assert.deepEqual(names, ['meeting_start', 'provider_error', 'meeting_start', 'provider_error']);
    assert.deepEqual(fs.readdirSync(path.dirname(logFile)), ['events.jsonl'], 'nothing is kept for later');
  } finally { globalThis.fetch = orig; }
});

test('a log that cannot be written never breaks track()', () => {
  const plainFile = tmpLog();
  fs.writeFileSync(plainFile, '');
  const logFile = path.join(plainFile, 'events.jsonl'); // a folder that cannot be made
  const svc = new TelemetryService({ enabled: true, localEnabled: true, logFilePath: logFile });
  assert.doesNotThrow(() => svc.track({ name: 'meeting_start' }));
  assert.equal(fs.existsSync(logFile), false, 'precondition: it really could not be written');
});

test('local JSONL record never contains a sink credential', () => {
  const logFile = tmpLog();
  const svc = new TelemetryService({
    enabled: true, localEnabled: true, logFilePath: logFile,
    sinks: [{ name: 'posthog', enabled: true, apiKey: 'phk_super_secret' }, { name: 'sentry', enabled: true, dsn: 'https://secretpub@o1.ingest.sentry.io/9' }],
  });
  svc.track({ name: 'app_start', properties: { platform: 'mac' } });
  const written = fs.readFileSync(logFile, 'utf8');
  assert.ok(!written.includes('phk_super_secret'), 'posthog key never in local record');
  assert.ok(!written.includes('secretpub'), 'sentry dsn never in local record');
});

test('parseClientSentryDsn parses valid DSNs and rejects junk', () => {
  const ok = parseClientSentryDsn('https://abc@o5.ingest.sentry.io/77');
  assert.ok(ok);
  assert.equal(ok.envelopeUrl, 'https://o5.ingest.sentry.io/api/77/envelope/');
  assert.equal(parseClientSentryDsn(''), null);
  assert.equal(parseClientSentryDsn('garbage'), null);
});
