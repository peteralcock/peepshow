// The Hindsight memory server and the network policy (2027-01-02).
//
// It is a Python program of its own, so the policy does not reach into it.
//   - It got the key of every AI provider, and asked the next one whenever one
//     failed: also providers that the policy refuses.
//   - It asked Google whatever key it had: with an OpenAI key alone, each
//     meeting's summary went to Google, and that key with it.
//   - With a local model selected it still asked a cloud provider.
//   - Any page of the app could save the command that starts it
//     (`node -e "..."`), which then ran at once and at every launch.
//
// The compiled manager and AI client against the real policy, with a stand-in for
// spawn(), the real launcher script with a stand-in for Python, and the real Python
// script with a stand-in for the server's package. No server is started, and no
// network is used.
//
// Platform: shared code. The launcher is a bash script, which Windows runs only
// through Git Bash, so its test is skipped there; the keys are held back before
// it, on both. The Python script is run on both, where Python is installed.
//
// Run: npm run build:electron && node --test electron/services/__tests__/MemoryServerKeepsToThePolicy2027_01_02.test.mjs
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import cp from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { compiled, loadHandlers, ROOT } from './ipcHandlersHarness.mjs';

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
settings.set('hindsightAutoStart', true);
const { LLMHelper } = h.require(compiled('LLMHelper.js'));
// A cloud model is selected, and the app still looks for new models: that takes as
// long as the network does, while the memory server starts.
const ai = new LLMHelper('gemini-key');
ai.getModelVersionManager().initialize = () => new Promise(() => {});
void ai.initModelVersionManager();
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'memory-server-'));
after(() => {
  fs.rmSync(scratch, { recursive: true, force: true });
  h.remove();
  setTimeout(() => process.exit(process.exitCode ?? 0), 50).unref();
});

/** The environment that the app starts the server with, or null when it does not start it. */
async function startedWith(saved) {
  const credentials = h.inside.CredentialsManager.getInstance();
  const readers = { getGeminiApiKey: saved.GEMINI_API_KEY, getOpenaiApiKey: saved.OPENAI_API_KEY, getClaudeApiKey: saved.ANTHROPIC_API_KEY, getDeepseekApiKey: saved.DEEPSEEK_API_KEY, getGroqApiKey: saved.GROQ_API_KEY, getLitellmBaseURL: saved.gateway, getLitellmApiKey: saved.gatewayKey };
  for (const [name, value] of Object.entries(readers)) credentials[name] = () => value;
  const spawn = cp.spawn;
  let env = null;
  cp.spawn = (_file, _args, options) => { env = options.env; return { pid: 0, unref() {}, on() {} }; };
  try { await manager.start(); } finally {
    cp.spawn = spawn;
    manager.serverProcess = null;
    manager.isAppManaged = false;
    clearInterval(manager.pollInterval);
  }
  return env;
}
const keysIn = (env) => Object.keys(KEYS).filter((key) => env[key]);

const PYTHON = process.platform === 'win32' ? 'python' : 'python3';
const needsPython = { skip: cp.spawnSync(PYTHON, ['--version']).status !== 0 && 'no Python here' };
/** What scripts/hindsight-dev-server.py makes its server with, or why it stops. */
function asks(env) {
  const packages = path.join(scratch, 'packages');
  fs.mkdirSync(packages, { recursive: true });
  fs.writeFileSync(path.join(packages, 'hindsight.py'), 'import json, os\nclass HindsightServer:\n    def __init__(self, **made):\n        print("MADE " + json.dumps(made), flush=True)\n        os._exit(0)\n');
  const { PATH, SystemRoot } = process.env;
  const ran = cp.spawnSync(PYTHON, [path.join(ROOT, 'scripts/hindsight-dev-server.py')], {
    encoding: 'utf8', env: { PATH, ...(SystemRoot ? { SystemRoot } : {}), ...env, PYTHONPATH: packages, PYTHONDONTWRITEBYTECODE: '1' },
  });
  const made = /^MADE (.*)$/m.exec(ran.stdout);
  return made ? JSON.parse(made[1]) : { stopped: ran.stderr, code: ran.status };
}

describe('the memory server gets the keys of approved providers only', () => {
  test('the saved ones, and the ones from the environment', async () => {
    Object.assign(process.env, { GEMINI_API_KEY: 'from the environment', GOOGLE_API_KEY: 'from the environment' });
    try {
      const env = await startedWith(KEYS);
      assert.deepEqual(keysIn(env), ['OPENAI_API_KEY']);
      assert.equal(env.OPENAI_API_KEY, 'openai-key');
      assert.equal(env.GOOGLE_API_KEY, undefined, 'the server takes this one for Gemini too');
      assert.ok(env.PATH, 'the rest of the environment is kept');
    } finally { delete process.env.GEMINI_API_KEY; delete process.env.GOOGLE_API_KEY; }
  });

  test('also when Windows names one in other letters', async () => {
    process.env.Gemini_Api_Key = 'from the environment';
    try {
      assert.deepEqual(Object.keys(await startedWith({})).filter((name) => /gemini_api_key/i.test(name)), []);
    } finally { delete process.env.Gemini_Api_Key; }
  });

  test('with a gateway, its address decides: everything for OpenAI goes there', async () => {
    assert.deepEqual(keysIn(await startedWith({ OPENAI_API_KEY: 'openai-key', gateway: 'https://gateway.example/v1', gatewayKey: 'gateway-key' })), []);
    const local = await startedWith({ gateway: 'http://localhost:4000', gatewayKey: 'gateway-key' });
    assert.equal(local.OPENAI_API_KEY, 'gateway-key');
    assert.equal(local.OPENAI_API_BASE, 'http://localhost:4000');
  });

  test('its launcher does not take a refused one out of .env', { skip: process.platform === 'win32' && 'a bash script' }, async () => {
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
    assert.deepEqual(start(await startedWith({ OPENAI_API_KEY: 'openai-key' })), ['OPENAI_API_KEY']);
    ai.setModel('ollama-llama3.2', []);
    try { assert.deepEqual(start(await startedWith({})), [], 'a local model is selected'); } finally { ai.setModel('gemini-3.8-flash', []); }
    assert.deepEqual(start({ PATH: process.env.PATH }), Object.keys(KEYS), 'started by hand it reads them all, as before');
  });
});

describe('the memory server asks the provider whose key it has', needsPython, () => {
  for (const [name, env, provider, key, address] of [
    ['Gemini', { GEMINI_API_KEY: 'g' }, 'gemini', 'g'],
    ['Gemini, under its other name', { GOOGLE_API_KEY: 'g' }, 'gemini', 'g'],
    ['OpenAI', { OPENAI_API_KEY: 'o' }, 'openai', 'o'],
    ['a gateway', { OPENAI_API_KEY: 'o', OPENAI_API_BASE: 'http://localhost:4000' }, 'openai', 'o', 'http://localhost:4000'],
    ['a gateway, under its other name', { OPENAI_API_KEY: 'o', LITELLM_BASE_URL: 'http://localhost:4000' }, 'openai', 'o', 'http://localhost:4000'],
    ['Claude', { ANTHROPIC_API_KEY: 'a' }, 'anthropic', 'a'],
    ['DeepSeek', { DEEPSEEK_API_KEY: 'd' }, 'deepseek', 'd'],
    ['Groq', { GROQ_API_KEY: 'q' }, 'groq', 'q'],
  ]) {
    test(name, () => {
      const made = asks(env);
      assert.deepEqual([made.llm_provider, made.llm_api_key, made.llm_base_url ?? undefined], [provider, key, address]);
      assert.equal(/gemini/.test(made.llm_model), provider === 'gemini', made.llm_model);
    });
  }

  test('Ollama, when the app says so: that model, at that address', () => {
    const made = asks({ HINDSIGHT_LLM_PROVIDER: 'ollama', HINDSIGHT_LLM_MODEL: 'llama3.2', HINDSIGHT_LLM_OLLAMA_BASE: 'http://127.0.0.1:11434' });
    assert.deepEqual([made.llm_provider, made.llm_model, made.llm_base_url], ['ollama', 'llama3.2', 'http://127.0.0.1:11434']);
  });

  test('a provider that was named, without its key: it stops, and nobody gets the other key', () => {
    const made = asks({ HINDSIGHT_LLM_PROVIDER: 'gemini', OPENAI_API_KEY: 'o' });
    assert.deepEqual([made.code, made.llm_api_key], [1, undefined]);
    assert.match(made.stopped, /no key for gemini/);
  });

  test('no key at all: it stops', () => assert.match(asks({}).stopped, /no LLM API key found/));

  test('a provider and a key of the user\'s own for this server', () => {
    const made = asks({ HINDSIGHT_LLM_PROVIDER: 'openrouter', HINDSIGHT_LLM_MODEL: 'qwen/qwen3.5-9b', HINDSIGHT_API_LLM_API_KEY: 'mine', GEMINI_API_KEY: 'g' });
    assert.deepEqual([made.llm_provider, made.llm_model, made.llm_api_key], ['openrouter', 'qwen/qwen3.5-9b', 'mine']);
  });
});

describe('a local model is selected: no cloud provider reads the meetings there either', () => {
  after(() => ai.setModel('gemini-3.8-flash', []));
  const why = () => manager.getLastStatus()?.reason;
  const settingsSay = async () => (await h.windowOf(1).invoke('hindsight-config:get')).problem;

  test('Ollama: the server asks that model, and gets no key at all', async () => {
    ai.setModel('ollama-llama3.2', []);
    process.env.OPENAI_API_KEY = 'from the environment';
    try {
      const env = await startedWith(KEYS);
      assert.deepEqual(keysIn(env), []);
      if (needsPython.skip) return;
      const made = asks(env);
      assert.deepEqual([made.llm_provider, made.llm_model, made.llm_base_url, made.llm_api_key], ['ollama', 'llama3.2', 'http://127.0.0.1:11434', '']);
    } finally { delete process.env.OPENAI_API_KEY; }
  });

  test('an Ollama model that runs on Ollama\'s own servers: not started, and the notice says why', async () => {
    ai.setModel('ollama-gpt-oss:120b-cloud', []);
    assert.ok(!await startedWith(KEYS), 'it was started');
    assert.match(why(), /gpt-oss:120b-cloud: Ollama runs it on its own servers/);
    assert.equal(await settingsSay(), why(), 'so does the page in Settings');
    ai.setModel('ollama-llama3.2', []);
    assert.ok(await startedWith(KEYS), 'started');
    assert.equal(await settingsSay(), undefined, 'no longer');
  });

  test('Ollama at an address that the policy refuses: not started, and the notice says why', async () => {
    ai.setModel('ollama-llama3.2', []);
    process.env.OLLAMA_URL = 'http://192.168.1.20:11434';
    try {
      assert.ok(!await startedWith(KEYS), 'it was started');
      assert.match(why(), /network policy blocked http:\/\/192\.168\.1\.20:11434/);
    } finally { delete process.env.OLLAMA_URL; }
  });

  test('a server of the user\'s own cannot be its AI: not started, and the notice says why', async () => {
    ai.setModel('mine', [{ id: 'mine', name: 'LM Studio', curlCommand: 'curl http://127.0.0.1:1234/v1/chat/completions -d \'{"q":"{{TEXT}}"}\'' }]);
    assert.ok(!await startedWith(KEYS), 'it was started');
    assert.match(why(), /LM Studio/);
  });

  test('unless the user named the AI for this server: that one, and still no key of the app', async () => {
    process.env.HINDSIGHT_LLM_PROVIDER = 'lmstudio';
    try {
      const env = await startedWith(KEYS);
      assert.deepEqual([env.HINDSIGHT_LLM_PROVIDER, ...keysIn(env)], ['lmstudio']);
    } finally { delete process.env.HINDSIGHT_LLM_PROVIDER; }
  });

  test('a cloud provider that the user named for this server gets the key they set for it there', async () => {
    Object.assign(process.env, { HINDSIGHT_LLM_PROVIDER: 'openai', OPENAI_API_KEY: 'from the environment', GEMINI_API_KEY: 'from the environment' });
    try {
      const env = await startedWith(KEYS);
      assert.deepEqual(keysIn(env), ['OPENAI_API_KEY'], 'the policy still refuses the other');
      assert.equal(env.OPENAI_API_KEY, 'from the environment');
    } finally { for (const name of ['HINDSIGHT_LLM_PROVIDER', 'OPENAI_API_KEY', 'GEMINI_API_KEY']) delete process.env[name]; }
  });
});

test('Hindsight Cloud at an address that is not approved: Settings say what to approve', async () => {
  const page = h.windowOf(1);
  await page.invoke('hindsight-config:set', { baseUrl: 'https://memory.example' });
  assert.match((await page.invoke('hindsight-config:get')).problem, /blocked https:\/\/memory\.example.*PEEPSHOW_ALLOWED_ORIGINS/);
  await page.invoke('hindsight-config:set', { baseUrl: 'http://localhost:8888' });
  assert.equal((await page.invoke('hindsight-config:get')).problem, undefined);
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
