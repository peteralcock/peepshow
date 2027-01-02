// The pages of Natively's maker (Terms, Privacy, Buy, Download) stay closed in
// Peepshow. Their buttons did nothing at all, and said nothing. A Natively key
// pasted in Settings answered "Cannot find module '../premium/...'". And a gateway
// at an address that is not approved was saved, and then had no models.
//
// The real handlers over a stand-in Electron; the policy's refusal is the real
// one. The platform decides nothing here: the same on macOS and Windows.
//
// Requires: npm run build:electron.
import { after, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { compiled, loadHandlers } from './ipcHandlersHarness.mjs';

const { createOutboundPolicy } = createRequire(import.meta.url)('../../security/outboundPolicy.cjs');
const TERMS = 'https://natively.software/termsandconditions';
let hidden = false;
let shown = [];
let copied = [];
let answer = 1;
let failure;
const h = loadHandlers({
  fetch: async (url) => { throw new TypeError('fetch failed', { cause: policy.refusal(String(url)) ?? new Error('offline') }); },
  appState: {
    getUndetectable: () => hidden,
    processingHelper: { getLLMHelper: () => ({ chatWithGemini: async () => { throw failure; }, setLitellmConfig() {}, setNinerouterConfig() {} }) },
    getIntelligenceManager: () => ({ resetEngine() {}, initializeLLMs() {} }),
  },
  electron: {
    dialog: { showMessageBox: async (...args) => { shown.push(args.at(-1)); return { response: answer }; } },
    clipboard: { writeText: (text) => copied.push(text) },
  },
});
h.start();
const launcher = h.windowOf(3);
// What the guard's own shell.openExternal does (electron/security/installOutboundPolicy.cjs).
const policy = globalThis[Symbol.for('peepshow.outboundPolicy.v1')] ??= createOutboundPolicy('');
h.electron.shell.openExternal = async (url) => { const refusal = policy.refusal(url); if (refusal && /natively/.test(url)) throw refusal; };
after(() => { h.remove(); setTimeout(() => process.exit(process.exitCode ?? 0), 50).unref?.(); });
beforeEach(() => { hidden = false; shown = []; copied = []; answer = 1; });

test('a refused page says so, with the address to copy', async () => {
  assert.deepEqual(await launcher.invoke('open-external', TERMS), { ok: false });
  assert.equal(shown.length, 1);
  assert.match(shown[0].message, /Natively's maker/);
  assert.ok(shown[0].detail.includes(TERMS), 'the address itself, to read before copying');
  assert.deepEqual(copied, [], 'nothing is copied unasked');
  answer = shown[0].buttons.indexOf('Copy address');
  await launcher.invoke('open-external', TERMS);
  assert.deepEqual(copied, [TERMS]);
});

test('while Undetectable is on nothing opens: a system dialog would show in a screen share', async () => {
  hidden = true;
  assert.deepEqual(await launcher.invoke('open-external', TERMS), { ok: false });
  assert.deepEqual(shown, []);
});

test('pressing again while it is open does not stack another', async () => {
  let close;
  h.electron.dialog.showMessageBox = (...args) => { shown.push(args.at(-1)); return new Promise((resolve) => { close = () => resolve({ response: 1 }); }); };
  const first = launcher.invoke('open-external', TERMS);
  const second = launcher.invoke('open-external', 'https://heynatively.com');
  assert.deepEqual(await Promise.all([first, second]), [{ ok: false }, { ok: false }], 'and the page is not kept waiting for the answer');
  assert.equal(shown.length, 1);
  close();
  await new Promise((resolve) => setImmediate(resolve));
  await launcher.invoke('open-external', TERMS);
  assert.equal(shown.length, 2, 'once closed, the next one is explained again');
  close();
});

test('a link that failed for another reason is not blamed on the policy, and one that opened says nothing', async () => {
  const open = h.electron.shell.openExternal;
  h.electron.shell.openExternal = async () => { throw new Error('no handler for this URL'); };
  assert.deepEqual(await launcher.invoke('open-external', 'https://example.com/'), { ok: false });
  h.electron.shell.openExternal = open;
  assert.deepEqual(await launcher.invoke('open-external', 'https://example.com/'), { ok: true });
  assert.deepEqual(shown, []);
});

test('what a window asked for and the policy refused fails with the policy\'s sentence', async () => {
  // As the AI libraries throw it: only the message crosses to a window, and theirs does not say why.
  failure = new Error('Connection error.', { cause: policy.refusal('https://api.openai.com') });
  await assert.rejects(launcher.invoke('generate-followup-email', {}), { message: policy.refusal('https://api.openai.com').message });
  failure = new Error('The model is overloaded.');
  await assert.rejects(launcher.invoke('generate-followup-email', {}), failure, 'any other failure crosses as it is');
});

for (const [name, set, refresh] of [['LiteLLM', 'set-litellm-config', 'refresh-litellm-models'], ['9Router', 'set-ninerouter-config', 'refresh-ninerouter-models']]) {
  test(`${name} at an address that is not approved: saving it says what to approve, and so does looking for its models`, async () => {
    const message = policy.refusal('https://gateway.example').message;
    assert.deepEqual(await launcher.invoke(set, { apiKey: '', baseURL: 'https://gateway.example/v1' }), { success: true, message });
    await assert.rejects(launcher.invoke(refresh), { message });
    assert.deepEqual(await launcher.invoke(set, { apiKey: '', baseURL: 'http://localhost:4000/v1' }), { success: true });
    assert.deepEqual(await launcher.invoke(refresh), [], 'one that is not running has no models, as before');
    assert.deepEqual(await launcher.invoke(set, { apiKey: '', baseURL: '' }), { success: true }, 'removed');
  });
}

test('9Router: so does Test Connection', async () => {
  const said = await launcher.invoke('test-ninerouter-connection', { apiKey: '', baseURL: 'https://gateway.example/v1' });
  assert.deepEqual(said, { ok: false, reason: 'unreachable', error: policy.refusal('https://gateway.example').message });
  assert.match((await launcher.invoke('test-ninerouter-connection', { apiKey: '', baseURL: 'http://localhost:20128/v1' })).error, /Check that it is running/);
});

test('a re-ranker of their own: saving its address says what to approve', async () => {
  const saved = (url) => launcher.invoke('reranker:set-custom-endpoint', { url });
  assert.equal((await saved('https://rerank.example/v1')).message, policy.refusal('https://rerank.example').message);
  assert.equal((await saved('http://localhost:1234')).message, undefined);
  assert.equal((await saved('')).message, undefined, 'removed');
});

test('a Natively key answers what is wrong, not the name of a missing file', async () => {
  const { success, error } = await launcher.invoke('set-natively-api-key', `natively_sk_${'a'.repeat(40)}`);
  assert.equal(success, false);
  assert.doesNotMatch(error, /module|require|premium/i);
  assert.match(error, /Natively key/);
  assert.match(error, /your own AI key/);
});

test('speech-to-text can be turned off beside a Natively key the official app stored', () => {
  const { CredentialsManager } = h.require(compiled('services/CredentialsManager.js'));
  const cm = CredentialsManager.getInstance();
  cm.setNativelyApiKey(`natively_sk_${'b'.repeat(40)}`);
  cm.setSttProvider('none');
  // The official app turns this back into "natively", whose server is refused here.
  assert.equal(cm.getSttProvider(), 'none');
});
