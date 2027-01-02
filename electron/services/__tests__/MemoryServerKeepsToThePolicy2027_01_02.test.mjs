// The Hindsight memory server and the network policy (2027-01-02).
//
// It is a Python program of its own, so the policy does not reach into it.
//   - It got the key of every AI provider, and asked the next one whenever one
//     failed: also providers that the policy refuses.
//   - Any page of the app could save the command that starts it
//     (`node -e "..."`), which then ran at once and at every launch.
//
// The compiled manager against the real policy, with a stand-in for spawn(), and
// the real launcher script with a stand-in for Python. Nothing is started, and
// no network is used.
//
// Platform: shared code. The launcher is a bash script, which Windows runs only
// through Git Bash, so its test is skipped there; the keys are held back before
// it, on both.
//
// Run: npm run build:electron && node --test electron/services/__tests__/MemoryServerKeepsToThePolicy2027_01_02.test.mjs
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import cp from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { loadHandlers, ROOT } from './ipcHandlersHarness.mjs';

const require = createRequire(import.meta.url);
const KEYS = { GEMINI_API_KEY: 'gemini-key', OPENAI_API_KEY: 'openai-key', ANTHROPIC_API_KEY: 'claude-key', DEEPSEEK_API_KEY: 'deepseek-key', GROQ_API_KEY: 'groq-key' };
const COMMAND = 'node -e "process.exit(0)" saved-by-a-page';

const h = loadHandlers({ inside: ['HindsightManager', 'SettingsManager', 'CredentialsManager'] });
h.start();
// Only OpenAI is approved. What is set here is read when the policy is made.
Object.assign(process.env, { PEEPSHOW_ALLOWED_ORIGINS: 'https://api.openai.com' });
require(path.join(ROOT, 'electron/security/installNodePolicy.cjs'));

const manager = h.inside.HindsightManager.getInstance();
const settings = h.inside.SettingsManager.getInstance();
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'memory-server-'));
after(() => {
  fs.rmSync(scratch, { recursive: true, force: true });
  h.remove();
  setTimeout(() => process.exit(process.exitCode ?? 0), 50).unref();
});

/** The environment that the server would start with. */
function startedWith(saved) {
  const credentials = h.inside.CredentialsManager.getInstance();
  const readers = { getGeminiApiKey: saved.GEMINI_API_KEY, getOpenaiApiKey: saved.OPENAI_API_KEY, getClaudeApiKey: saved.ANTHROPIC_API_KEY, getDeepseekApiKey: saved.DEEPSEEK_API_KEY, getGroqApiKey: saved.GROQ_API_KEY, getLitellmBaseURL: saved.gateway, getLitellmApiKey: saved.gatewayKey };
  for (const [name, value] of Object.entries(readers)) credentials[name] = () => value;
  const spawn = cp.spawn;
  let env = null;
  cp.spawn = (_file, _args, options) => { env = options.env; return { pid: 0, unref() {}, on() {} }; };
  try { manager.spawnServer('bash launcher.sh'); } finally {
    cp.spawn = spawn;
    manager.serverProcess = null;
    manager.isAppManaged = false;
    clearInterval(manager.pollInterval);
  }
  return env;
}
const keysIn = (env) => Object.keys(KEYS).filter((key) => env[key]);

describe('the memory server gets the keys of approved providers only', () => {
  test('the saved ones, and the ones from the environment', () => {
    Object.assign(process.env, { GEMINI_API_KEY: 'from the environment', GOOGLE_API_KEY: 'from the environment' });
    try {
      const env = startedWith(KEYS);
      assert.deepEqual(keysIn(env), ['OPENAI_API_KEY']);
      assert.equal(env.OPENAI_API_KEY, 'openai-key');
      assert.equal(env.GOOGLE_API_KEY, undefined, 'the server takes this one for Gemini too');
      assert.ok(env.PATH, 'the rest of the environment is kept');
    } finally { delete process.env.GEMINI_API_KEY; delete process.env.GOOGLE_API_KEY; }
  });

  test('with a gateway, its address decides: everything for OpenAI goes there', () => {
    assert.deepEqual(keysIn(startedWith({ OPENAI_API_KEY: 'openai-key', gateway: 'https://gateway.example/v1', gatewayKey: 'gateway-key' })), []);
    const local = startedWith({ gateway: 'http://localhost:4000', gatewayKey: 'gateway-key' });
    assert.equal(local.OPENAI_API_KEY, 'gateway-key');
    assert.equal(local.OPENAI_API_BASE, 'http://localhost:4000');
  });

  test('its launcher does not take a refused one out of .env', { skip: process.platform === 'win32' && 'a bash script' }, () => {
    for (const file of ['hindsight-start.sh', 'hindsight-llm-config.mjs', 'lib/is-entry-script.mjs']) {
      fs.mkdirSync(path.dirname(path.join(scratch, 'scripts', file)), { recursive: true });
      fs.copyFileSync(path.join(ROOT, 'scripts', file), path.join(scratch, 'scripts', file));
    }
    fs.writeFileSync(path.join(scratch, '.env'), Object.entries(KEYS).map(([key, value]) => `${key}="${value}"\n`).join(''));
    const python = path.join(scratch, 'python3');
    fs.writeFileSync(python, '#!/bin/sh\n[ "$1" = "-c" ] || [ "$1" = "--version" ] || env\n', { mode: 0o755 });
    const start = (env) => {
      const out = cp.execFileSync('bash', [path.join(scratch, 'scripts/hindsight-start.sh')], { encoding: 'utf8', env: { ...env, HINDSIGHT_PYTHON: python } });
      return Object.keys(KEYS).filter((key) => out.includes(`\n${key}=`));
    };
    assert.deepEqual(start(startedWith({ OPENAI_API_KEY: 'openai-key' })), ['OPENAI_API_KEY']);
    assert.deepEqual(start({ PATH: process.env.PATH }), Object.keys(KEYS), 'started by hand it reads them all, as before');
  });
});

describe('the command that starts the memory server', () => {
  const launched = () => manager.autoStartCommand() ?? '';

  test('a page of the app cannot set it', async () => {
    const answer = await h.windowOf(1).invoke('hindsight-config:set', { autoStart: true, serverCommand: COMMAND });
    assert.equal(answer.success, true, 'the rest is saved');
    assert.doesNotMatch(launched(), /saved-by-a-page/);
    assert.doesNotMatch(fs.readFileSync(path.join(h.userData, 'settings.json'), 'utf8'), /saved-by-a-page/);
  });

  test('one that a page saved earlier is not run', () => {
    settings.set('hindsightServerCommand', COMMAND);
    settings.set('hindsightAutoStart', true);
    assert.match(launched(), /^bash ".*hindsight-start\.sh"$/);
  });
});
