// electron/services/__tests__/telemetrySinks.test.mjs
//
// Contract tests for buildTelemetrySinks(): Peepshow has no remote telemetry.
// Undetectable or not, and whatever keys the environment holds, it must NOT
// name a sink outside the machine (PostHog / Axiom / Sentry, or the relay to
// Natively's server). Local JSONL always remains (it never leaves the machine).
//
// The module under test is dependency-free (no electron / SettingsManager
// imports), so it loads in bare `node --test`. We import the COMPILED output
// (dist-electron/...), which is why `npm run build:electron` runs first.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../../..');
const { buildTelemetrySinks } = require(
  path.join(repoRoot, 'dist-electron/electron/services/telemetry/telemetrySinks.js'),
);

const names = (sinks) => sinks.map((s) => s.name);

// All three remote credentials present — the "fully configured" case.
const FULL_ENV = {
  POSTHOG_API_KEY: 'phc_test',
  SENTRY_DSN: 'https://pk@o123.ingest.sentry.io/456',
  AXIOM_TOKEN: 'ax_test',
  AXIOM_DATASET: 'desktop',
};

test('undetectable: remote sinks are dropped even when every credential is set', () => {
  const sinks = buildTelemetrySinks(true, { env: { ...FULL_ENV }, getVersion: () => '9.9.9' });
  assert.deepEqual(names(sinks), ['local-jsonl']);
});

test('undetectable: the lone sink is local-jsonl and enabled', () => {
  const sinks = buildTelemetrySinks(true, { env: { ...FULL_ENV } });
  assert.equal(sinks.length, 1);
  assert.equal(sinks[0].name, 'local-jsonl');
  assert.equal(sinks[0].enabled, true);
});

test('normal mode, no credentials: local-jsonl only (unset = silently local-only)', () => {
  const sinks = buildTelemetrySinks(false, { env: {} });
  assert.deepEqual(names(sinks), ['local-jsonl']);
});

test('normal mode, all credentials and the relay: still local-jsonl only', () => {
  const sinks = buildTelemetrySinks(false, { env: { ...FULL_ENV }, getVersion: () => '9.9.9', relay: true });
  assert.deepEqual(sinks, [{ name: 'local-jsonl', enabled: true }]);
});

test('normal mode: no telemetryInstallId is looked for, made or persisted', () => {
  const calls = [];
  buildTelemetrySinks(false, {
    env: { ...FULL_ENV },
    getSetting: (k) => { calls.push(['get', k]); },
    setSetting: (k) => { calls.push(['set', k]); },
  });
  assert.deepEqual(calls, []);
});

test('keys in process.env itself, where main.ts leaves them: still local-jsonl only', () => {
  const before = Object.fromEntries(Object.keys(FULL_ENV).map((key) => [key, process.env[key]]));
  Object.assign(process.env, FULL_ENV);
  try {
    assert.deepEqual(buildTelemetrySinks(false), [{ name: 'local-jsonl', enabled: true }]);
  } finally {
    for (const [key, value] of Object.entries(before)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
  }
});
