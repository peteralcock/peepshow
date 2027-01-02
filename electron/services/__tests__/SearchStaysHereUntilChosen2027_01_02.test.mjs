// Search by meaning sends the text of every stored meeting to the model that
// turns it into vectors. A key saved for answers used to be enough for that:
// with OpenAI approved for chat, all past meetings went to OpenAI 15 seconds
// after the next start (2027-01-02). A model that is not on this computer is
// used only once it is chosen in Settings.
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { compiled, loadHandlers, sleep, stub } from './ipcHandlersHarness.mjs';

const requests = [];
/** OpenAI's answer, and nothing else anywhere: no Ollama is running. */
const net = async (url, init) => {
  requests.push({ url: String(url), body: String(init?.body ?? '') });
  if (!String(url).startsWith('https://api.openai.com/')) throw Object.assign(new Error('fetch failed'), { cause: { code: 'ECONNREFUSED' } });
  return new Response(JSON.stringify({ data: [{ index: 0, embedding: new Array(1536).fill(0.01) }] }), { status: 200 });
};
/** What the search index was told to use, newest last. */
const told = [];
const search = stub({ initializeEmbeddings: async (config) => { told.push(config); } });
let meetingRuns = false;
const h = loadHandlers({ fetch: net, inside: ['CredentialsManager', 'SettingsManager'], appState: { getRAGManager: () => search, getIsMeetingActive: () => meetingRuns } });
h.start();
const require = createRequire(import.meta.url);
const { EmbeddingProviderResolver } = require(compiled('rag/EmbeddingProviderResolver.js'));
const { resolveEmbeddingCredentials } = require(compiled('rag/embeddingConfigIdentity.js'));
const { readHostedApiKey } = require(compiled('services/reranking/rerankerConfig.js'));
const { createOutboundPolicy } = require('../../security/outboundPolicy.cjs');

const POLICY = Symbol.for('peepshow.outboundPolicy.v1');
const settings = h.inside.SettingsManager.getInstance();
const keys = h.inside.CredentialsManager.getInstance();
const invoke = (channel, ...args) => h.windowOf(1).invoke(channel, ...args);
const quiet = async (run) => {
  const { log, warn } = console;
  console.log = console.warn = () => {};
  try { return await run(); } finally { Object.assign(console, { log, warn }); }
};

after(() => { h.remove(); setTimeout(() => process.exit(process.exitCode ?? 0), 50).unref(); });

/** Every kind of key and address a user can have stored. */
const store = {
  getGeminiApiKey: () => 'gem-key', getOpenaiApiKey: () => 'sk-openai', getNativelyApiKey: () => 'nk_live',
  getOpenrouterApiKey: () => 'sk-or', getVoyageApiKey: () => 'pa-voyage', getNinerouterApiKey: () => '', getNinerouterBaseURL: () => 'http://localhost:20128/v1',
};
const MODELS = {
  voyageEmbeddingModel: 'voyage-4', voyageEmbeddingDims: 1024, openrouterEmbeddingModel: 'openai/text-embedding-3-small', openrouterEmbeddingDims: 1536,
  ninerouterEmbeddingModel: 'gemini/gemini-embedding-001', ninerouterEmbeddingDims: 768,
};
const offered = (settings) => quiet(() => EmbeddingProviderResolver.buildCandidates(resolveEmbeddingCredentials({ ...MODELS, ...settings }, store)).map((p) => p.name));

describe('which models may read the meetings', () => {
  test('keys alone offer none that is elsewhere', async () => {
    assert.deepEqual(await offered({}), ['ollama']);
  });

  test('nor does Automatic, or a choice that names nobody', async () => {
    assert.deepEqual(await offered({ embeddingMode: 'auto' }), ['ollama']);
    assert.deepEqual(await offered({ embeddingMode: 'auto', embeddingProvider: 'openai' }), ['ollama'], 'a name left over from an earlier choice');
    assert.deepEqual(await offered({ embeddingMode: 'manual' }), ['ollama']);
  });

  test('one chosen in Settings is offered, alone', async () => {
    for (const embeddingProvider of ['openai', 'gemini', 'voyage', 'openrouter', 'ninerouter']) {
      assert.deepEqual(await offered({ embeddingMode: 'manual', embeddingProvider }), [embeddingProvider]);
    }
  });

  test('a server of your own needs no choice on this computer, and one anywhere else', async () => {
    const own = (customEmbeddingUrl, more) => offered({ customEmbeddingUrl, customEmbeddingModel: 'bge-m3', customEmbeddingDims: 1024, ...more });
    assert.deepEqual(await own('http://localhost:1234/v1'), ['custom', 'ollama']);
    assert.deepEqual(await own('https://embed.example.com/v1'), ['ollama']);
    assert.deepEqual(await own('https://embed.example.com/v1', { embeddingMode: 'manual', embeddingProvider: 'custom' }), ['custom']);
  });

  test('nor is an Ollama on another computer used without being chosen', async () => {
    const ollamaUrl = 'https://ollama.example.com';
    assert.deepEqual(await offered({ ollamaUrl }), []);
    assert.deepEqual(await offered({ ollamaUrl, embeddingMode: 'manual', embeddingProvider: 'ollama' }), ['ollama']);
  });
});

describe('the app with an OpenAI key and nothing chosen', () => {
  test('asks nobody but this computer, and uses its own model', async () => {
    assert.equal(keys.setOpenaiApiKey('sk-openai'), true);
    requests.length = 0;
    // Models picked earlier, whose vector length was never measured.
    const models = { voyageEmbeddingModel: 'voyage-4', openrouterEmbeddingModel: 'openai/text-embedding-3-small', customEmbeddingUrl: 'https://embed.example.com/v1', customEmbeddingModel: 'bge-m3' };
    const config = resolveEmbeddingCredentials(models, { ...store, getGeminiApiKey: () => undefined, getNativelyApiKey: () => undefined });
    const { provider, demotedPinned } = await quiet(() => EmbeddingProviderResolver.resolveWithDemotion(config));
    assert.equal(provider.name, 'local');
    assert.equal(demotedPinned, null, 'and waits for nobody');
    assert.deepEqual(requests.map((r) => new URL(r.url).hostname).filter((host) => host !== 'localhost'), []);
  });

  test('can still test OpenAI before choosing it: one sentence of its own', async () => {
    requests.length = 0;
    const answer = await quiet(() => invoke('embedding:test', { provider: 'openai', model: 'text-embedding-3-small' }));
    assert.equal(answer.ok, true, answer.message);
    assert.equal(answer.provider, 'openai');
    const sent = requests.filter((r) => r.url.includes('api.openai.com'));
    assert.deepEqual(sent.map((r) => JSON.parse(r.body).input), ['Natively embedding test']);
  });
});

// The choice was read when the search index started, and the switch only stored:
// everything said after it was turned off still went out, until a restart.
describe('the switch "Cloud embeddings"', () => {
  const turn = async (scopes) => {
    told.length = 0;
    assert.deepEqual(await quiet(() => invoke('set-provider-data-scopes', scopes)), { success: true });
    await sleep(0);
    return quiet(() => told.map((config) => EmbeddingProviderResolver.buildCandidates(config).map((p) => p.name)));
  };

  test('counts at once, off and on again, and the other switches leave search alone', async () => {
    assert.equal((await quiet(() => invoke('embedding:set-config', { mode: 'manual', provider: 'openai', model: 'text-embedding-3-small', dimensions: 1536 }))).success, true);
    try {
      assert.deepEqual(await turn({ embeddings: false }), [[]], 'no model elsewhere');
      assert.deepEqual(await turn({ transcript: false }), []);
      assert.deepEqual(await turn({ transcript: true }), []);
      assert.deepEqual(await turn({ embeddings: true }), [['openai']]);
    } finally { for (const name of ['embedding', 'providerDataScopes']) settings.set(name, undefined); }
  });
});

test('"Do not save meetings", switched on during a meeting, takes what was said out of the index at once, and off again starts it again', async () => {
  const asked = [];
  search.forgetUnsavedMeeting = async () => { asked.push(settings.get('meetingRetention')); };
  search.resumeLiveIndexing = () => { asked.push(`${settings.get('meetingRetention')}: index again`); };
  const choose = async (...choices) => { for (const choice of choices) assert.deepEqual(await quiet(() => invoke('set-meeting-retention', choice)), { success: true }); };
  try {
    await choose('never', 'forever');
    assert.deepEqual(asked, ['never'], 'once that is stored; there is nothing to index while no meeting runs');
    meetingRuns = true;
    await choose('never', 'forever');
    assert.deepEqual(asked.slice(1), ['never', 'forever: index again']);
  } finally { meetingRuns = false; settings.set('meetingRetention', undefined); }
});

describe('a provider whose address is not approved', () => {
  const withPolicy = async (run) => {
    globalThis[POLICY] = createOutboundPolicy('');
    try { return await quiet(run); } finally { delete globalThis[POLICY]; }
  };
  const ADDRESS = /Peepshow's network policy blocked https:\/\/api\.openai\.com\. To allow it, add that origin to PEEPSHOW_ALLOWED_ORIGINS/;

  test('is not stored as the choice: the app names the address instead', async () => {
    const answer = await withPolicy(() => invoke('embedding:set-config', { mode: 'manual', provider: 'openai', model: 'text-embedding-3-small', dimensions: 1536 }));
    assert.equal(answer.success, false);
    assert.match(answer.message, ADDRESS);
    assert.equal(settings.get('embedding'), undefined);
  });

  test('a test of it names the address too', async () => {
    const fetchBefore = globalThis.fetch;
    globalThis.fetch = async (url) => { throw Object.assign(new TypeError('fetch failed'), { cause: globalThis[POLICY].refusal(String(url)) }); };
    try {
      const answer = await withPolicy(() => invoke('embedding:test', { provider: 'openai', model: 'text-embedding-3-small' }));
      assert.equal(answer.ok, false);
      assert.match(answer.message, ADDRESS);
    } finally { globalThis.fetch = fetchBefore; }
  });

  test('a server of your own is stored, with the reason why it lists no models', async () => {
    const answer = await withPolicy(() => invoke('embedding:set-custom-endpoint', { url: 'http://192.168.1.20:1234' }));
    assert.equal(answer.success, true);
    assert.equal(answer.reachable, false);
    assert.match(answer.message, /Peepshow's network policy blocked http:\/\/192\.168\.1\.20:1234: only https origins can be approved/);
  });
});

// Settings can neither show nor remove a key from the environment. Answers have
// followed that rule since CredentialsManager.storedOrEnv; search did not.
describe('a key that only the environment has', () => {
  const names = ['OPENAI_API_KEY', 'GEMINI_API_KEY', 'GEMINI_API_KEY_2', 'GOOGLE_API_KEY', 'OPENROUTER_API_KEY', 'JINA_API_KEY', 'NATIVELY_API_KEY'];
  const nothingStored = { getGeminiApiKey: () => undefined, getOpenaiApiKey: () => undefined, getNativelyApiKey: () => undefined };
  const seen = async (isPackaged) => {
    const before = Object.fromEntries(names.map((name) => [name, process.env[name]]));
    for (const name of names) process.env[name] = `from-env-${name}`;
    h.electron.app.isPackaged = isPackaged;
    try {
      const config = resolveEmbeddingCredentials({}, nothingStored);
      return [config.openaiKey, config.geminiKey, ...config.geminiKeys, ...EmbeddingProviderResolver.buildGeminiKeyPool({}), ...['openrouter', 'jina', 'natively'].map(readHostedApiKey)].filter(Boolean);
    } finally {
      h.electron.app.isPackaged = false;
      for (const name of names) { if (before[name] === undefined) delete process.env[name]; else process.env[name] = before[name]; }
    }
  };

  test('is not used by an installed app', async () => {
    assert.deepEqual(await seen(true), []);
  });

  test('is used when the app is run from the project folder', async () => {
    assert.ok((await seen(false)).length >= 7);
  });
});
