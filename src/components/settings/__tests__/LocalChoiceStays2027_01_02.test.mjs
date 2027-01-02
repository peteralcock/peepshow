// A model on the user's own computer or network is the saved default, and it is switched
// off, not in Ollama or removed (2027-01-02). The page took the first model it could list
// instead, a cloud model, and saved it: what was meant to stay here went there from then
// on. The choice stays, and the picker says what is wrong with it. The main process keeps
// it too (electron/services/__tests__/LocalChoiceIsKept2027_01_02.test.mjs).
//
// The real page on a stand-in DOM. No platform input: one run covers macOS and Windows.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { loadReal } from '../../__tests__/mountRealFixture.mjs';

const MINE = '0b7c6f0e-3f0a-4d3f-9a51-5a0c5a3c7d1c';

async function openPage({ model, creds = {}, ollama = [], servers = [], slow = 0 }) {
  const saved = [];
  const app = await loadReal(`export { AIProvidersSettings } from './src/components/settings/AIProvidersSettings';`, { api: {
    getStoredCredentials: async () => ({ hasNativelyKey: true, disabledProviders: [], cloudEnabledModels: {}, ...creds }),
    getDefaultModel: async () => ({ model }),
    setDefaultModel: async (...args) => { saved.push(args); return { success: true }; },
    getCodexCliConfig: async () => ({ enabled: false, path: 'codex', model: 'gpt-5.6-luna', timeoutMs: 60000 }),
    getGroqFastTextMode: async () => ({ enabled: false }),
    codexLoginStatus: async () => ({ signedIn: false }),
    antigravityStatus: async () => ({ signedIn: false, inProgress: false }),
    getCustomProviders: async () => { await new Promise((ready) => setTimeout(ready, slow)); return servers; },
    getCloudFetchedModels: async () => ({ models: {}, fetchedAt: {} }),
    getProviderDataScopes: async () => ({}),
    ensureOllamaRunning: async () => ({ success: false }),
    getAvailableOllamaModels: async () => ollama,
  } });
  const page = await app.mount(app.AIProvidersSettings, {
    aiResponseLanguage: 'auto', availableAiLanguages: [], isAiLangDropdownOpen: false, onToggleAiLangDropdown() {}, onSelectAiLanguage() {}, aiLangDropdownRef: { current: null },
  });
  await app.settle(150);
  const picked = () => app.find('.aip-select-trigger').textContent; // Active Model is the first one
  return { page, saved, picker: picked(), settled: async () => { await app.settle(600); return picked(); } };
}

describe('a local model that cannot answer now stays the default, and the picker says why', () => {
  const server = { id: MINE, name: 'My server', curlCommand: 'curl http://127.0.0.1:8080/v1/chat/completions -d "{{TEXT}}"' };
  const cases = [
    ['Ollama is switched off', { model: 'ollama-llama3:latest', creds: { disabledProviders: ['ollama'] } }, /^llama3:latest \(switched off\)/],
    ['Ollama lists other models only', { model: 'ollama-llama3:latest', ollama: ['qwen3:4b'] }, /^llama3:latest \(not available\)/],
    ['a server of their own is switched off', { model: MINE, servers: [server], creds: { disabledProviders: ['custom'] } }, /^My server \(switched off\)/],
    ['a server of their own was removed', { model: MINE }, /^Removed server/],
  ];
  for (const [what, state, shown] of cases) {
    test(what, async () => {
      const { page, saved, picker } = await openPage(state);
      assert.deepEqual(saved, []);
      assert.match(picker, shown);
      await page.unmount();
    });
  }
});

test('a server of their own that is there is not called removed while the page is still loading', async () => {
  const { page, picker, settled } = await openPage({ model: MINE, servers: [{ id: MINE, name: 'My server', curlCommand: 'curl http://127.0.0.1:8080/v1/chat/completions -d "{{TEXT}}"' }], slow: 400 });
  assert.doesNotMatch(picker, /Removed server/);
  assert.match(await settled(), /^My server/);
  await page.unmount();
});

test('a cloud model that is gone is replaced, and the main process is told that nobody picked the new one', async () => {
  const { page, saved } = await openPage({ model: 'gemini-3.8-flash' });
  assert.deepEqual(saved, [['natively', { repair: true }]]);
  await page.unmount();
});
