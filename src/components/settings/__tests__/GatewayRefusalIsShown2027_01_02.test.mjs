// Settings > AI Providers, the LiteLLM and 9Router cards, when the network policy refuses
// the address (2027-01-02). It was saved, the list of models stayed empty, and nothing on
// the page said why. A re-ranker of the user's own (Settings > Retrieval) was said to have
// no models. The main process says it, electron/services/__tests__/RefusedLinkExplained2027_01_02.test.mjs.
//
// The real page on a stand-in DOM. No platform input: one run covers macOS and Windows.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadReal } from '../../__tests__/mountRealFixture.mjs';

const REFUSAL = "Peepshow's network policy blocked https://gateway.example. To allow it, add that origin to PEEPSHOW_ALLOWED_ORIGINS and restart Peepshow.";

for (const { name, field, has, placeholder, save, refresh } of [
  { name: 'LiteLLM', field: 'litellmBaseURL', has: 'hasLitellmBaseURL', placeholder: 'http://localhost:4000/v1', save: 'setLitellmConfig', refresh: 'refreshLiteLLMModels' },
  { name: '9Router', field: 'ninerouterBaseURL', has: 'hasNinerouterBaseURL', placeholder: 'http://localhost:20128/v1', save: 'setNinerouterConfig', refresh: 'refreshNinerouterModels' },
]) {
  /** The card with `url` stored; `main` plays the main process. */
  async function openCard(url) {
    const main = { url, approved: false };
    const refused = () => main.url.startsWith('https:') && !main.approved;
    const app = await loadReal(`export { AIProvidersSettings } from './src/components/settings/AIProvidersSettings';`, { api: {
      getStoredCredentials: async () => ({ hasNativelyKey: true, disabledProviders: [], cloudEnabledModels: {}, [field]: main.url, [has]: !!main.url }),
      getDefaultModel: async () => ({ model: 'natively' }),
      getAvailableOllamaModels: async () => [],
      getCustomProviders: async () => [],
      getProviderDataScopes: async () => ({}),
      [save]: async (config) => { main.url = config.baseURL; return refused() ? { success: true, message: REFUSAL } : { success: true }; },
      [refresh]: async () => { if (refused()) throw new Error(`Error invoking remote method 'x': Error: ${REFUSAL}`); return ['m']; },
    } });
    const page = await app.mount(app.AIProvidersSettings, {
      aiResponseLanguage: 'auto', availableAiLanguages: [], isAiLangDropdownOpen: false, onToggleAiLangDropdown() {}, onSelectAiLanguage() {}, aiLangDropdownRef: { current: null },
    });
    await app.settle(150);
    await app.click(app.find('[role="tab"]', 'Local & Gateways'));
    const address = () => app.body.querySelectorAll('input').find((el) => el.getAttribute('placeholder') === placeholder);
    const card = () => address().closest('.aip-card');
    return {
      app, page, card, main,
      said: () => card().querySelectorAll('[role="alert"]').map((el) => el.textContent.trim()).filter(Boolean),
      async saveAs(next) {
        await app.type(address(), next);
        await app.click(card().querySelectorAll('button').find((el) => el.getAttribute('data-variant') === 'accent'));
        await app.settle(150);
      },
    };
  }

  test(`${name}: saving an address says what to approve`, async () => {
    const { page, saveAs, said } = await openCard('');
    await saveAs('https://gateway.example/v1');
    assert.deepEqual(said(), [REFUSAL]);
    await saveAs('http://localhost:4000/v1');
    assert.deepEqual(said(), [], 'an address on this computer needs no approval');
    await page.unmount();
  });

  test(`${name}: an address saved earlier says it once its list of models is opened, and after Fetch all models`, async () => {
    const { app, page, card, said, main } = await openCard('https://gateway.example/v1');
    assert.deepEqual(said(), []);
    await app.click(card().querySelector('.aip-models-summary'));
    await app.settle(150);
    assert.deepEqual(said(), [REFUSAL]);

    main.approved = true; // approved, and Peepshow restarted
    await app.click(card().querySelectorAll('button').find((el) => el.textContent.trim() === 'Fetch all models'));
    await app.settle(150);
    assert.deepEqual(said(), []);
    await page.unmount();
  });
}

test('a re-ranker of their own: saving an address says what to approve, not that the server has no models', async () => {
  const app = await loadReal(`export { RerankerSettings } from './src/components/settings/RerankerSettings';`, { api: {
    listExtensions: async () => ({ available: true, extensions: [] }),
    listLocalRerankerModels: async () => ({ models: [], selectedId: 'built-in', builtInSelected: true }),
    setRerankerCustomEndpoint: async ({ url }) => ({ success: true, models: [], reachable: false, message: url.startsWith('https:') ? REFUSAL : undefined }),
  } });
  const page = await app.mount(app.RerankerSettings, {});
  await app.settle(150);
  const address = () => app.find('input', 'Custom reranker endpoint URL');
  const save = async (url) => {
    await app.type(address(), url);
    await app.click(address().closest('.aip-field').querySelector('button'));
    await app.settle(150);
  };
  await save('https://gateway.example/v1');
  assert.ok(app.body.textContent.includes(REFUSAL));
  assert.doesNotMatch(app.body.textContent, /no reranking models were found/);
  await save('http://localhost:8080');
  assert.match(app.body.textContent, /no reranking models were found there/, 'as before for a server that does not answer');
  await page.unmount();
});
