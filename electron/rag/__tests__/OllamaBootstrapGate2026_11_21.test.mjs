// electron/rag/__tests__/OllamaBootstrapGate2026_11_21.test.mjs
//
// Startup's Ollama embeddings bootstrap spawns `ollama serve` and has it pull
// nomic-embed-text (274 MB) when it is missing. Ollama is another process, so
// the outbound policy does not see that download. On a first launch with
// nothing set up it ran whenever Ollama was installed (2027-01-02); now only
// a user who chose Ollama embeddings in Settings gets it.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const dist = (f) => pathToFileURL(path.resolve(__dirname, '../../../dist-electron/electron/rag', f)).href;
const { ollamaBootstrapSkipReason } = await import(dist('ollamaBootstrapGate.js'));

const OLLAMA = 'http://localhost:11434';
const skip = (config) => ollamaBootstrapSkipReason({ ollamaUrl: OLLAMA, ...config });

describe('Ollama is started, and its model fetched, only for someone who chose it', () => {
  test('chosen in Settings, whatever else is set up', () => {
    assert.equal(skip({ embeddingMode: 'manual', embeddingProvider: 'ollama' }), undefined);
    assert.equal(skip({ embeddingMode: 'manual', embeddingProvider: 'ollama', openaiKey: 'sk-test' }), undefined);
  });
  for (const [name, config] of Object.entries({
    'nothing set up (a first launch)': {},
    'automatic, with Ollama picked earlier': { embeddingMode: 'auto', embeddingProvider: 'ollama' },
    'an OpenAI key': { openaiKey: 'sk-test' },
    'embeddings kept on the device': { providerDataScopes: { embeddings: false } },
    'the built-in model chosen': { embeddingMode: 'manual', embeddingProvider: 'local' },
  })) test(`${name}: left alone`, () => assert.match(skip(config), /not chosen in Settings/));
});

describe('main.ts wiring', () => {
  const src = readFileSync(path.resolve(__dirname, '../../main.ts'), 'utf8');
  const start = src.indexOf('private async bootstrapOllamaEmbeddings()');
  const body = src.slice(start, src.indexOf('private initializeRAGManager', start));

  test('the gate runs first, and when it cannot tell, nothing is started', () => {
    const gate = body.indexOf('ollamaBootstrapSkipReason(buildEmbeddingConfig())');
    assert.ok(start > 0 && gate > 0);
    assert.ok(gate < body.indexOf('new OllamaBootstrap()'), 'gate runs before the spawn');
    assert.doesNotMatch(body.slice(0, gate), /\n {8}try \{/, 'no inner try: an error ends the whole bootstrap');
  });

  test('after the model pull the pipeline is re-resolved, not skipped as unchanged', () => {
    assert.match(body, /getEmbeddingPipeline\(\)\.markConfigStale\(\);\s*this\.ragManager\.initializeEmbeddings\(buildEmbeddingConfig\(\)\)/);
  });
});

describe('EmbeddingPipeline: re-init after Ollama comes up, and the waitForReady timer', async () => {
  const { EmbeddingPipeline } = await import(dist('EmbeddingPipeline.js'));
  const stubDb = { prepare: () => ({ run: () => {}, get: () => undefined, all: () => [] }) };
  const makePipe = () => {
    const pipe = new EmbeddingPipeline(stubDb, {});
    let runs = 0;
    pipe._doInitialize = async () => { runs++; };
    return { pipe, runs: () => runs };
  };
  const CONFIG = { ollamaUrl: OLLAMA };

  test('an unchanged config is skipped; after markConfigStale it re-resolves (Ollama just came up)', async () => {
    const { pipe, runs } = makePipe();
    await pipe.initialize(CONFIG);
    await pipe.initialize(CONFIG);
    assert.equal(runs(), 1);
    pipe.markConfigStale();
    await pipe.initialize(CONFIG);
    assert.equal(runs(), 2);
    await pipe.initialize(CONFIG);
    assert.equal(runs(), 2, 'only the next call');
  });

  test('a waitForReady that resolves early clears its timeout', async (t) => {
    const { pipe } = makePipe();
    await pipe.initialize(CONFIG);
    const cleared = t.mock.method(globalThis, 'clearTimeout');
    await pipe.waitForReady(60_000);
    assert.equal(cleared.mock.callCount(), 1);
  });
});
