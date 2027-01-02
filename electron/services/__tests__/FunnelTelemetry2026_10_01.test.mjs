// electron/services/FunnelTelemetry.ts, EXECUTED out of the compiled bundle:
// the app still calls it everywhere, and in Peepshow it is off for good.
//
// No build, setting or environment variable turns it on: no event is recorded
// or sent, no install is registered, and what an official build left waiting
// is never sent. A checkout link leaves as it is, with no install id on it and
// no detour by the vendor's website.
//
// Each case loads a FRESH copy of the bundle against its own user-data
// directory, so the singletons inside (settings, install id, queue) start
// clean. Nothing reaches a network: fetch is a stub.
//
// Run via: npm run build:electron && node --test electron/services/__tests__/FunnelTelemetry2026_10_01.test.mjs
import { test, describe, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import Module, { createRequire } from 'node:module';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const COMPILED = path.join(ROOT, 'dist-electron/electron/services/FunnelTelemetry.js');
const HAVE_BUILD = fs.existsSync(COMPILED);
const PRO_LINK = 'https://checkout.dodopayments.com/buy/pdt_0NcM6Aw0IWdspbsgUeCLA';
const ENV_KEYS = ['NATIVELY_FUNNEL_ENDPOINT', 'NATIVELY_FUNNEL_ENABLED', 'NATIVELY_API_URL'];

const origLoad = Module._load;
const savedEnv = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));
const origFetch = globalThis.fetch;

/** Load a fresh FunnelTelemetry against a fresh user-data directory. */
function load({ packaged = true, settings, env = {}, state } = {}) {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'funnel-telemetry-'));
  // A folder of that name: there, and not readable, on every system.
  if (settings === 'unreadable') fs.mkdirSync(path.join(userData, 'settings.json'));
  else if (settings) fs.writeFileSync(path.join(userData, 'settings.json'), JSON.stringify(settings));
  if (state) fs.writeFileSync(path.join(userData, 'funnel_state.json'), JSON.stringify(state));
  for (const k of ENV_KEYS) delete process.env[k];
  Object.assign(process.env, env);
  const noop = () => {};
  const fakeElectron = {
    app: {
      getPath: () => userData, getAppPath: () => ROOT, isPackaged: packaged,
      getVersion: () => '9.9.9-test', getName: () => 'natively',
      on: noop, once: noop, off: noop, removeAllListeners: noop,
      whenReady: () => Promise.resolve(), isReady: () => true,
    },
    safeStorage: { isEncryptionAvailable: () => false },
    BrowserWindow: { getAllWindows: () => [] }, ipcMain: { handle: noop, on: noop },
    shell: {}, dialog: {}, nativeTheme: { on: noop }, screen: { on: noop },
  };
  Module._load = function patched(request, ...rest) {
    if (request === 'electron') return fakeElectron;
    return origLoad.call(this, request, ...rest);
  };
  delete require.cache[COMPILED];
  // SettingsManager anchors its instance on globalThis so every bundle in a
  // process shares one. A fresh case needs a fresh one, read from ITS settings file.
  delete globalThis.__nativelySettingsManagerV1__;
  const { FunnelTelemetry } = require(COMPILED);
  const ft = FunnelTelemetry.getInstance();
  const posts = [];
  // The registration a real server would do: a challenge (easy here), then a
  // token for a solved one.
  const registrations = [];
  let tokens = 0;
  const requests = []; // every one, whatever it carries
  globalThis.fetch = async (url, init) => {
    const u = String(url);
    requests.push(u);
    const body = JSON.parse(init.body);
    if (u.endsWith('/challenge')) {
      registrations.push({ url: u, body, headers: init.headers });
      return { ok: true, status: 200, json: async () => ({ ok: true, challenge: `fic1.test${registrations.length}.sig`, difficulty: 6 }) };
    }
    if (u.endsWith('/register')) {
      registrations.push({ url: u, body, headers: init.headers });
      tokens++;
      return { ok: true, status: 200, json: async () => ({ ok: true, install_token: `fit1.token${tokens}.sig` }) };
    }
    posts.push({ url: u, headers: init.headers, events: body.events });
    return { ok: true, status: 200, json: async () => ({ ok: true, rejected_ids: [] }) };
  };
  const read = (name) => { try { return JSON.parse(fs.readFileSync(path.join(userData, name), 'utf8')); } catch { return null; } };
  return {
    ft, userData, requests, posts, registrations,
    queue: () => read('funnel_queue.json')?.events ?? [],
    state: () => read('funnel_state.json'),
    installId: () => { try { return fs.readFileSync(path.join(userData, 'install_id.txt'), 'utf8').trim(); } catch { return null; } },
  };
}

const SNAPSHOT = { entitlement: 'byok', hasOwnAi: true, hasApiKey: false, hasPro: false, meetingAi: 'own' };
const INSTALL_ID = '0b5c1f0e-6a55-4c0c-9d0e-2f1f5a7f3c11';

describe('FunnelTelemetry', { skip: HAVE_BUILD ? false : 'run `npm run build:electron` first' }, () => {
  afterEach(() => {
    Module._load = origLoad;
    globalThis.fetch = origFetch;
    for (const k of ENV_KEYS) { if (savedEnv[k] === undefined) delete process.env[k]; else process.env[k] = savedEnv[k]; }
  });

  // ── The switches ───────────────────────────────────────────────────────────

  test('an unpackaged build records nothing and sends nothing, and its checkout link leaves as it is', async () => {
    const h = load({ packaged: false });
    assert.equal(h.ft.isEnabled(), false);
    assert.equal(h.ft.track('app_first_run'), 'disabled');
    assert.equal(h.ft.tagOutgoingUrl(PRO_LINK, 'trial_card').url, PRO_LINK);
    h.ft.setSnapshotResolver(() => SNAPSHOT);
    h.ft.meetingStarted();
    h.ft.meetingEnded();
    await h.ft.tick();
    assert.equal(h.posts.length, 0);
    assert.deepEqual(h.queue(), []);
    assert.equal(h.state(), null, 'not even the local state file is written');
  });

  test('a packaged build is off too: nothing the app reports is sent, queued or written', async (t) => {
    const h = load({ packaged: true });
    const looked = [];
    h.ft.setSnapshotResolver(() => { looked.push('plan and keys'); return SNAPSHOT; });
    h.ft.setIdentityResolver(() => { looked.push('identity'); return { deviceId: HWID, trialToken: TOKEN, apiKey: KEY }; });
    t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
    h.ft.start();
    h.ft.meetingStarted(0, 'notepad', true);
    h.ft.transcriptFinal();
    h.ft.answerPressStarted()('answered');
    const said = [
      h.ft.track('trial_expired'), h.ft.track('checkout_opened', { product: 'api_pro', surface: 'other', opened: true }),
      h.ft.featureUsed('answer'), h.ft.notepadUsed('ask'), h.ft.meetingSurfaceSet('overlay', 'notepad'),
      h.ft.answerFailed('auth'), h.ft.speechFailed('auth', 'natively', 'system'), h.ft.processGone({ kind: 'helper', reason: 'crashed', quitting: false }),
    ];
    h.ft.meetingEnded(1);
    h.ft.keyEntered('api_key', 'ok');
    const token = await h.ft.installToken(INSTALL_ID);
    t.mock.timers.tick(60 * 60_000); // an hour: whatever start() set has run
    await h.ft.tick();
    assert.deepEqual(h.requests, [], 'nothing was sent, and no server was asked to register this install');
    assert.deepEqual(fs.readdirSync(h.userData), [], 'nothing was written: no queue, no state, not even an install id');
    assert.deepEqual(looked, [], 'who this is was never looked up');
    assert.deepEqual(said.filter((result) => result !== 'disabled'), []);
    assert.deepEqual([h.ft.isEnabled(), token, h.ft.lastCheckout()], [false, undefined, null]);
  });

  test('telemetry turned off in settings: off, in a packaged build too', async () => {
    const h = load({ packaged: true, settings: { telemetryEnabled: false } });
    assert.equal(h.ft.isEnabled(), false);
    assert.equal(h.ft.track('trial_expired'), 'disabled');
    assert.equal(h.ft.tagOutgoingUrl(PRO_LINK, 'trial_card').url, PRO_LINK, 'the checkout link does not carry the install id either');
    await h.ft.tick();
    assert.equal(h.posts.length, 0);
  });

  test('settings that cannot be read may say "off": nothing is counted or sent (2026-12-25)', async () => {
    // Another program holds settings.json while the app starts: the official app
    // then ran on its defaults, which is "on" for this switch. Here it is off either way.
    const h = load({ packaged: true, settings: 'unreadable' });
    assert.equal(h.ft.isEnabled(), false);
    assert.equal(h.ft.track('trial_expired'), 'disabled');
    await h.ft.tick();
    assert.equal(h.posts.length + h.registrations.length, 0);
    assert.equal(h.state(), null);
  });

  test('telemetryEnabled: true, as an official build leaves it in settings, does not turn it on', () => {
    assert.equal(load({ packaged: true, settings: { telemetryEnabled: true } }).ft.isEnabled(), false);
  });

  test('no switch, endpoint or server named in the environment turns it on, in any build', async () => {
    for (const packaged of [true, false]) {
      const h = load({ packaged, env: { NATIVELY_FUNNEL_ENABLED: '1', NATIVELY_FUNNEL_ENDPOINT: 'http://127.0.0.1:4010/funnel', NATIVELY_API_URL: 'http://127.0.0.1:4010' } });
      h.ft.track('trial_expired');
      await h.ft.tick();
      assert.deepEqual(h.requests, []);
      assert.equal(h.ft.isEnabled(), false);
    }
  });

  test('a checkout link leaves as it is, like any other: no install id on it, no detour by the website', () => {
    const h = load({ packaged: true });
    for (const url of [PRO_LINK, 'https://natively.software/']) {
      assert.deepEqual(h.ft.tagOutgoingUrl(url, 'other'), { url, checkout: false, product: null, surface: 'other' });
    }
    assert.equal(h.installId(), null, 'and no install id is made for it');
  });

  // ── Links that leave by window.open / target="_blank" ─────────────────────

  test('a checkout link opened outside the IPC leaves as it is, and is not counted', async () => {
    const h = load({ packaged: true, state: { firstRunSent: true } });
    const openedUrls = [];
    const ok = await h.ft.openOutgoing(PRO_LINK, 'other', async (u) => { openedUrls.push(u); });
    assert.equal(ok, true);
    assert.deepEqual(openedUrls, [PRO_LINK]);
    assert.deepEqual(h.queue(), []);
  });

  test('any other link opens unchanged and is not an event', async () => {
    const h = load({ packaged: true, state: { firstRunSent: true } });
    const openedUrls = [];
    for (const link of ['https://natively.software/pricing?x=1', 'https://github.com/evinjohnn/natively']) {
      assert.equal(await h.ft.openOutgoing(link, 'other', async (u) => { openedUrls.push(u); }), true);
    }
    assert.deepEqual(openedUrls, ['https://natively.software/pricing?x=1', 'https://github.com/evinjohnn/natively']);
    assert.ok(!h.queue().some((e) => e.event_type === 'checkout_opened'));
  });

  test('a link that could not be opened answers false, and nothing throws or is counted', async () => {
    const h = load({ packaged: true, state: { firstRunSent: true } });
    const ok = await h.ft.openOutgoing(PRO_LINK, 'other', async () => { throw new Error('no browser'); });
    assert.equal(ok, false);
    assert.deepEqual(h.queue(), []);
    assert.equal(await h.ft.openOutgoing('https://natively.software/', 'other', async () => { throw new Error('no browser'); }), false);
  });

  test('the window-open handler sends https links through that opener, on every window', () => {
    const src = fs.readFileSync(path.join(ROOT, 'electron/main.ts'), 'utf8');
    const a = src.indexOf("app.on('web-contents-created'");
    // The hook's whole body: since 2026-12-02 the window-open handler and the
    // will-navigate guard both hand links to one sendLinkOutside below them.
    const block = src.slice(a, src.indexOf("app.on('browser-window-created'", a));
    // Before it only the app's own small windows (2026-12-29): a one-time name, about:blank, never a link.
    assert.match(block, /setWindowOpenHandler\(\(details\) => \{[\s\S]{0,400}if \(small\) return small;\s*sendLinkOutside\(details\.url, 'window\.open'\);\s*return \{ action: 'deny' \};/);
    assert.match(block, /event\.preventDefault\(\);\s*sendLinkOutside\(url, 'navigation'\);/);
    assert.match(block, /if \(shouldOpenExternally\(url\)\) \{/);
    assert.match(block, /funnelTelemetry\.openOutgoing\(url, 'other', open\)/);
    // A refusal by the outbound policy is explained, and thrown on: the link did not open.
    assert.match(block, /const open = \(target: string\) => shell\.openExternal\(target\)\.catch\(\(error\) => \{\s*explainRefusedLink\(error, target, [^\n]*\s*throw error;\s*\}\);/);
    assert.match(block, /handled \?\? open\(url\)/, 'if the service cannot be loaded the link still opens');
    assert.ok(!/process\.platform/.test(block), 'the same on macOS and Windows');
    assert.equal((block.match(/shell\.openExternal\(/g) || []).length, 1, 'no second way out');
  });

  // ── Who it says this is ────────────────────────────────────────────────────

  const HWID = 'a3f1c2d4e5b60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90';
  const KEY = 'natively_sk_' + 'k'.repeat(40);
  const TOKEN = 'natively_trial_eyJpZCI6IngifQ.c2lnbmF0dXJl';

  test('with Usage statistics off, neither the device id nor a credential is sent anywhere', async () => {
    const h = load({ packaged: true, settings: { telemetryEnabled: false } });
    h.ft.setIdentityResolver(() => ({ deviceId: HWID, trialToken: TOKEN, apiKey: KEY }));
    h.ft.track('trial_expired');
    assert.equal(h.ft.featureUsed('answer'), 'disabled');
    await h.ft.tick();
    assert.equal(h.posts.length, 0);
    assert.equal(h.registrations.length, 0, 'not even a registration challenge is asked for');
    assert.deepEqual(h.queue(), []);
  });

  // ── The notepad (2026-11-01) ───────────────────────────────────────────────

  test('notepad_used is off with Usage statistics off, and in an unpackaged build', () => {
    assert.equal(load({ packaged: true, settings: { telemetryEnabled: false } }).ft.notepadUsed('opened'), 'disabled');
    assert.equal(load({ packaged: false }).ft.notepadUsed('opened'), 'disabled');
  });

  // ── Registering the install ────────────────────────────────────────────────

  test('a queue and an install token left by an official build are never used', async (t) => {
    const h = load({ packaged: true, state: { firstRunSent: true, tokens: { [INSTALL_ID]: 'fit1.token1.sig' } } });
    fs.writeFileSync(path.join(h.userData, 'install_id.txt'), INSTALL_ID);
    fs.writeFileSync(path.join(h.userData, 'funnel_queue.json'), JSON.stringify({ events: [{ event_id: 'e1', event_type: 'trial_expired', install_id: INSTALL_ID, device_id: HWID }] }));
    t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
    h.ft.start();
    t.mock.timers.tick(60 * 60_000);
    await h.ft.tick();
    assert.deepEqual(h.requests, []);
  });

  test('the first tick is held back from launch, and the solver never uses a worker thread', () => {
    const src = fs.readFileSync(path.join(ROOT, 'electron/services/FunnelTelemetry.ts'), 'utf8');
    assert.match(src, /const FIRST_TICK_MS = 30_000;/);
    assert.match(src, /const first = setTimeout\(\(\) => \{ void this\.tick\(\); \}, FIRST_TICK_MS\);/);
    assert.match(src, /yieldFn: \(\) => new Promise<void>\(\(resolve\) => \{ setImmediate\(resolve\); \}\),/);
    // A meeting holds the puzzle back, unless a crash report waits (2026-12-07): then it rests between slices.
    assert.match(src, /shouldPause: \(\) => this\.meetingStartedAt !== null && !this\.crashReportWaiting,/);
    assert.match(src, /restMs: \(\) => \(this\.meetingStartedAt !== null \? INSTALL_MEETING_REST_MS : 0\),/);
    assert.ok(!/worker_threads|new Worker\(/.test(src));
  });

  test('a trial start is noted in the user-data directory and nowhere else, and no queue is made', () => {
    const h = load({ packaged: true });
    h.ft.trialStarted();
    h.ft.track('trial_expired');
    const files = fs.readdirSync(h.userData).filter((f) => f.startsWith('funnel_'));
    assert.deepEqual(files, ['funnel_state.json']);
  });
});
