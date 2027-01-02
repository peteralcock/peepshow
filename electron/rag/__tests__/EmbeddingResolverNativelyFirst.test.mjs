// electron/rag/__tests__/EmbeddingResolverNativelyFirst.test.mjs
//
// When the Natively key makes its provider a candidate. In the official app that
// key goes first without being chosen; here no hosted provider is used before it
// is chosen in Settings (2027-01-02, SearchStaysHereUntilChosen).
//
// Asserted against buildCandidates() rather than resolve(), so the test makes no
// network calls and cannot pass for the wrong reason.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const modPath = path.resolve(__dirname, '../../../dist-electron/electron/rag/EmbeddingProviderResolver.js');
const { EmbeddingProviderResolver } = await import(pathToFileURL(modPath).href);

const names = (config) => EmbeddingProviderResolver.buildCandidates(config).map(p => p.name);

const chosen = { embeddingMode: 'manual', embeddingProvider: 'natively' };

describe('the Natively candidate', () => {
  test('a Natively key does not put it in front of anything by itself', () => {
    assert.deepEqual(names({ nativelyApiKey: 'nk_live', openaiKey: 'sk-openai', geminiKey: 'gem-key', ollamaUrl: 'http://localhost:11434' }), ['ollama']);
  });

  test('chosen, with a key, it is the one candidate', () => {
    assert.deepEqual(names({ ...chosen, nativelyApiKey: 'nk_live', openaiKey: 'sk-openai' }), ['natively']);
  });

  test('a trial sentinel WITHOUT a trial token is not offered as a candidate', () => {
    // The sentinel is not a credential; without the token the provider cannot
    // authenticate, and offering it would just burn a probe before every index.
    assert.deepEqual(names({ ...chosen, nativelyApiKey: '__trial__' }), []);
  });

  test('a trial sentinel WITH a trial token is offered', () => {
    assert.deepEqual(names({ ...chosen, nativelyApiKey: '__trial__', nativelyTrialToken: 'natively_trial_abc' }), ['natively']);
  });

  test('an empty Natively key is ignored rather than probed', () => {
    assert.deepEqual(names({ ...chosen, nativelyApiKey: '   ' }), []);
  });
});

describe('space identity', () => {
  test('the Natively candidate carries its own space, distinct from direct Voyage', () => {
    // Same model as the direct-Voyage provider now, but a different transport
    // with its own caps and formatting — so still its own space key, and still
    // not one any other provider can produce.
    const [natively] = EmbeddingProviderResolver.buildCandidates({ ...chosen, nativelyApiKey: 'nk_live' });
    assert.equal(natively.space, 'natively:voyage-4:2048');
    assert.equal(natively.dimensions, 2048);
    assert.notEqual(natively.space, 'voyage:voyage-4:2048');
  });
});

describe('privacy scope policy', () => {
  test('a policy denying cloud embeddings excludes Natively too, even when it was chosen', () => {
    // Natively is a CLOUD provider. Being the "managed" tier is not an exemption
    // from the user's own privacy policy: if OpenAI and Gemini are excluded for
    // sending content off-device, so is Natively.
    const keys = { nativelyApiKey: 'nk_live', openaiKey: 'sk-openai', geminiKey: 'gem-key', providerDataScopes: { embeddings: false } };
    for (const embeddingProvider of ['natively', 'openai', 'gemini']) {
      assert.deepEqual(names({ ...keys, embeddingMode: 'manual', embeddingProvider }), [], embeddingProvider);
    }
    assert.deepEqual(names(keys), ['ollama'], 'only the local-capable provider may remain');
  });

  test('a permissive policy leaves the chosen one', () => {
    assert.deepEqual(names({ ...chosen, nativelyApiKey: 'nk_live', providerDataScopes: { embeddings: true } }), ['natively']);
  });
});
