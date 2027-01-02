// The funnel's callers, EXECUTED through the real IPC handlers out of the
// compiled bundle. In the official app they report to its maker. In Peepshow a
// checkout link really leaves as it was written, a trial start really hands fetch
// the hardware id alone (in the app the network policy then refuses the address,
// so nothing leaves), a card outcome really stays in the card ledger, and what
// the renderer says is recorded nowhere. What it may not say is still refused.
//
// A source-level assertion cannot tell a hook that runs from one that is never
// reached. What is observed here is what the handlers DID: the URL handed to
// the system, the body sent to the server, and the events in the queue file.
//
// Nothing reaches a real server: fetch is a stub. The funnel has a dev endpoint
// (NATIVELY_FUNNEL_ENDPOINT), which turns it on in an unpackaged build of the
// official app, and a settings file that says Usage statistics are on, as that
// app can leave it. Neither turns anything on here.
//
// No platform branch is under test: the handlers read no process.platform for
// any of this.
//
// Run via: npm run build:electron && node --test electron/services/__tests__/FunnelIpc2026_10_01.test.mjs
import { test, before, describe } from 'node:test';
import assert from 'node:assert/strict';
import Module, { createRequire } from 'node:module';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const COMPILED = path.join(ROOT, 'dist-electron/electron/ipcHandlers.js');
const HAVE_BUILD = fs.existsSync(COMPILED);

const PRO_LINK = 'https://checkout.dodopayments.com/buy/pdt_0NcM6Aw0IWdspbsgUeCLA';

const handlers = new Map();
const opened = [];
const fetches = [];
let userData;
let trialStart = async () => ({ ok: false, status: 503, json: async () => ({ error: 'not_stubbed' }) });

const call = (channel, ...args) => handlers.get(channel)({}, ...args);
const queue = () => {
  try { return JSON.parse(fs.readFileSync(path.join(userData, 'funnel_queue.json'), 'utf8')).events; } catch { return []; }
};
/** Events queued and requests made by `fn`, and none from before it. */
const during = async (fn) => {
  const before = queue().length;
  const asked = fetches.length;
  const result = await fn();
  return { result, events: queue().slice(before), sent: fetches.slice(asked) };
};
const settingsFile = () => fs.readFileSync(path.join(userData, 'settings.json'), 'utf8');

describe('funnel telemetry through the real IPC handlers', { skip: HAVE_BUILD ? false : 'run `npm run build:electron` first' }, () => {
  before(() => {
    userData = fs.mkdtempSync(path.join(os.tmpdir(), 'funnel-ipc-'));
    fs.writeFileSync(path.join(userData, 'settings.json'), '{"telemetryEnabled":true}');
    process.env.NATIVELY_FUNNEL_ENDPOINT = 'http://127.0.0.1:9/never-dispatched';
    delete process.env.NATIVELY_FUNNEL_ENABLED;
    delete process.env.NATIVELY_API_URL;
    const win = { isDestroyed: () => false, webContents: { send() {} } };
    const noop = () => {};
    const fakeElectron = {
      app: {
        getPath: () => userData, getAppPath: () => ROOT, isPackaged: false,
        getVersion: () => '9.9.9-test', getName: () => 'natively',
        on: noop, once: noop, off: noop, removeAllListeners: noop,
        whenReady: () => Promise.resolve(), isReady: () => true,
      },
      BrowserWindow: Object.assign(function BrowserWindow() {}, { getAllWindows: () => [win] }),
      ipcMain: {
        handle: (channel, fn) => handlers.set(channel, fn),
        handleOnce: (channel, fn) => handlers.set(channel, fn),
        on: noop, once: noop, off: noop,
        removeHandler: noop, removeListener: noop, removeAllListeners: noop,
        listenerCount: () => 0, emit: noop,
      },
      dialog: {}, desktopCapturer: {}, systemPreferences: {},
      shell: { openExternal: async (url) => { opened.push(url); } },
      safeStorage: {
        isEncryptionAvailable: () => true,
        encryptString: (s) => Buffer.from(s, 'utf8'),
        decryptString: (b) => Buffer.from(b).toString('utf8'),
        getSelectedStorageBackend: () => 'basic_text',
      },
      nativeTheme: { on: noop }, screen: { on: noop },
      session: {}, globalShortcut: {}, Menu: {}, Tray: {}, clipboard: {},
    };
    const fakeNative = new Proxy({ getHardwareId: () => 'funnel-ipc-test-hardware-id' }, {
      get: (target, key) => (key in target ? target[key] : key === 'then' ? undefined : function nativeStub() {}),
    });
    const origLoad = Module._load;
    Module._load = function patched(request, ...rest) {
      if (request === 'electron') return fakeElectron;
      if (/[\\/]native-module[\\/]index\.[^\\/]+\.node$/.test(request)) return fakeNative;
      return origLoad.call(this, request, ...rest);
    };
    globalThis.fetch = async (url, init) => {
      fetches.push({ url: String(url), init });
      if (String(url).includes('/v1/trial/start')) return trialStart();
      return { ok: false, status: 503, json: async () => ({ error: 'not_stubbed' }) };
    };

    const mod = require(COMPILED);
    const appState = {
      processingHelper: { getLLMHelper: () => ({ setModel() {}, setNativelyKey() {} }) },
      sendModelChanged() {},
      reconfigureSttProvider: async () => {},
      getKnowledgeOrchestrator: () => null,
    };
    try { mod.initializeIpcHandlers(appState); } catch { /* app-lifecycle wiring only */ }
  });

  test('the harness reached every handler under test', () => {
    for (const channel of ['open-external', 'trial:start', 'trial:convert', 'cards:record', 'funnel:track']) {
      assert.ok(handlers.has(channel), `${channel} must be registered`);
    }
  });

  test('a checkout link leaves exactly as it was written, whatever surface it came from, and the click is not recorded', async () => {
    for (const from of [{ surface: 'trial_card' }, undefined, { surface: '<script>' }]) {
      const n = opened.length;
      const { result, events } = await during(() => call('open-external', PRO_LINK, from));
      assert.deepEqual(result, { ok: true });
      assert.deepEqual(opened.slice(n), [PRO_LINK], 'no install id, surface or product on it, and not by way of the website');
      assert.equal(events.length, 0);
    }
  });

  test('every other link is opened exactly as given and records nothing', async () => {
    for (const url of ['https://natively.software/pricing', 'https://customer.dodopayments.com/']) {
      const { result, events } = await during(() => call('open-external', url, { surface: 'trial_card' }));
      assert.deepEqual(result, { ok: true });
      assert.equal(opened.at(-1), url);
      assert.equal(events.length, 0);
    }
  });

  test('a refused link is still refused, and records nothing', async () => {
    const n = opened.length;
    const { result, events } = await during(() => call('open-external', 'file:///etc/passwd'));
    assert.deepEqual(result, { ok: false });
    assert.equal(opened.length, n);
    assert.equal(events.length, 0);
  });

  test('a card outcome stays in the card ledger and becomes no event; an unknown card is refused and records nothing', async () => {
    const shown = await during(() => call('cards:record', 'trial_promo', 'shown'));
    assert.equal(shown.result.ok, true);
    assert.equal(shown.result.ledger.cards.trial_promo.shows, 1);
    assert.equal(shown.events.length, 0);
    const bad = await during(() => call('cards:record', 'not_a_card', 'shown'));
    assert.equal(bad.result.ok, false);
    assert.equal(bad.events.length, 0);
  });

  test('what only the renderer can see is recorded nowhere, and it may still say nothing else', async () => {
    const visitProps = {
      from: 'link', seconds: 42, saw_api_plans: true, saw_packs: true, saw_pro: false, saw_bottom: false,
      plan_cards: 3, saw_max_ultra: true, saw_unlimited: false, rail_scrolled: true, cycle: 'yearly', cycle_switched: true,
      checkouts: 1, refund_opened: false,
    };
    for (const [name, props] of [
      ['trial_card', { mode: 'expired', action: 'shown' }],
      ['paywall_hit', { feature: 'modes' }],
      ['plans_viewed', { from: 'sidebar' }],
      ['plans_visit', visitProps],
      ['feature_used', { feature: 'answer' }],
      ['answer_failed', { cause: 'auth' }],
      ['notepad_used', { action: 'ask' }],
      ['onboarding_stage', { stage: 'permissions', action: 'completed' }],
    ]) {
      const r = await during(() => call('funnel:track', name, props));
      assert.deepEqual(r.result, { ok: true, result: 'disabled' }, name);
      assert.equal(r.events.length, 0, name);
    }

    for (const [name, props, error] of [
      ['checkout_opened', { product: 'api_pro', surface: 'trial_card', opened: true }, 'unknown_event'],
      ['key_entered', { kind: 'api_key', result: 'ok' }, 'unknown_event'],
      ['app_first_run', {}, 'unknown_event'],
      ['trial_card', { mode: 'expired', action: 'byok' }, 'bad_prop:action'],
      ['trial_card', { mode: 'expired', action: 'plan_pro' }, 'bad_prop:action'],
      ['trial_card', { mode: 'expired', action: 'shown', note: 'hello there' }, 'unknown_prop:note'],
      ['paywall_hit', { feature: 'everything' }, 'bad_prop:feature'],
      ['plans_viewed', { from: 'elsewhere' }, 'bad_prop:from'],
      ['plans_visit', { seconds: -1 }, 'bad_prop:seconds'],
      ['plans_visit', { saw_packs: 'yes' }, 'bad_prop:saw_packs'],
      [42, {}, 'unknown_event'],
      // Never what was asked, the provider's words or a name of the user's own.
      ['feature_used', { feature: 'what the user asked' }, 'bad_prop:feature'],
      ['answer_failed', { cause: 'Incorrect API key provided: sk-…' }, 'bad_prop:cause'],
      ['answer_failed', { cause: 'auth', detail: 'the provider said this' }, 'unknown_prop:detail'],
      ['answer_failed', {}, 'bad_prop:cause'],
      ['onboarding_stage', { stage: 'my secret step', action: 'shown' }, 'bad_prop:stage'],
    ]) {
      const r = await during(() => call('funnel:track', name, props));
      assert.deepEqual(r.result, { ok: false, error }, `${String(name)} ${JSON.stringify(props)}`);
      assert.equal(r.events.length, 0);
    }
  });

  test('a plan tile on the trial card is recorded nowhere, and with no trial token nothing is sent', async () => {
    const { result, events, sent } = await during(() => call('trial:convert', 'max'));
    assert.deepEqual(result, { ok: true });
    assert.deepEqual({ events, sent }, { events: [], sent: [] });
  });

  test('a refused trial start gives the window the reason, and is recorded nowhere', async () => {
    trialStart = async () => ({ ok: false, status: 403, json: async () => ({ error: 'trial_ip_limit' }) });
    const { result, events } = await during(() => call('trial:start', 'api_settings'));
    assert.deepEqual(result, { ok: false, error: 'trial_ip_limit', status: 403 });
    assert.equal(events.length, 0);
  });

  test('a trial start that cannot reach the server tells the window so, and is recorded nowhere', async () => {
    trialStart = async () => { throw new Error('getaddrinfo ENOTFOUND'); };
    const { result, events } = await during(() => call('trial:start'));
    assert.deepEqual(result, { ok: false, error: 'getaddrinfo ENOTFOUND' });
    assert.equal(events.length, 0);
  });

  test('a trial start hands fetch the hardware id alone, and the funnel records nothing', async () => {
    const now = Date.now();
    trialStart = async () => ({
      ok: true, status: 200,
      json: async () => ({
        ok: true, trial_token: 'natively_trial_TEST', already_used: false, expired: false,
        started_at: new Date(now).toISOString(), expires_at: new Date(now + 1_800_000).toISOString(),
        usage: { ai: 0, stt_seconds: 0, search: 0 }, limits: {},
      }),
    });
    const { result, events, sent } = await during(() => call('trial:start', 'trial_promo'));
    assert.equal(result.ok, true, JSON.stringify(result));
    assert.deepEqual(sent.map((f) => JSON.parse(f.init.body)), [{ hwid: 'funnel-ipc-test-hardware-id' }], 'no install id, version or platform');
    assert.equal(events.length, 0);
  });

  // ── The setting (Settings › General › Advanced › Usage statistics) ─────────
  // Last on purpose: it writes the settings file.

  test('usage statistics are off, even with a settings file that says they are on', async () => {
    assert.ok(handlers.has('get-usage-statistics') && handlers.has('set-usage-statistics'));
    assert.equal(JSON.parse(settingsFile()).telemetryEnabled, true, 'precondition: what the official app left');
    assert.equal(await call('get-usage-statistics'), false);
    assert.equal(await call('funnel:enabled'), false, 'so no card asks a question for the statistics');
  });

  test('a value that is not a boolean is refused and changes nothing', async () => {
    const before = settingsFile();
    for (const v of [undefined, null, 'false', 0, {}]) {
      assert.deepEqual(await call('set-usage-statistics', v), { success: false, error: 'invalid_value' });
    }
    assert.equal(settingsFile(), before);
  });

  test('turning it off is accepted, and discards what the official app left waiting', async () => {
    const left = ['telemetry_outbox.json', 'funnel_queue.json'].map((name) => path.join(userData, name));
    for (const file of left) fs.writeFileSync(file, '{"events":[{"install_id":"i","device_id":"d"}]}');
    assert.deepEqual(await call('set-usage-statistics', false), { success: true });
    assert.deepEqual(left.filter((file) => fs.existsSync(file)), [], 'unsent diagnostics and events are gone at once');
    assert.equal(JSON.parse(settingsFile()).telemetryEnabled, false, 'and the choice is on disk');
  });

  test('turning it on is refused, and nothing is recorded after it either', async () => {
    assert.equal((await call('set-usage-statistics', true)).success, false, 'the window is told that it did not take');
    assert.equal(JSON.parse(settingsFile()).telemetryEnabled, false);
    assert.equal(await call('get-usage-statistics'), false);
    const { result, events } = await during(() => call('funnel:track', 'paywall_hit', { feature: 'profile_intelligence' }));
    assert.deepEqual({ result, events }, { result: { ok: true, result: 'disabled' }, events: [] });
  });

  test('all of this left no queue, no install id and no note of what was used, and asked no real server', () => {
    for (const name of ['funnel_queue.json', 'install_id.txt']) assert.equal(fs.existsSync(path.join(userData, name)), false, name);
    let state = {};
    try { state = JSON.parse(fs.readFileSync(path.join(userData, 'funnel_state.json'), 'utf8')); } catch { /* not there at all */ }
    assert.deepEqual([state.featuresUsed ?? [], state.failuresReported ?? [], state.lastCheckout ?? null], [[], [], null]);
    assert.deepEqual(fetches.map((f) => f.url).filter((url) => new URL(url).host !== 'natively-disabled.invalid'), []);
  });
});

// ── main.ts ──────────────────────────────────────────────────────────────────
//
// main.js cannot be loaded into a test process, so these three hooks are read
// from the source. Comment lines are dropped first and each pattern is anchored
// to a statement, so prose in a comment cannot satisfy them.

describe('who the funnel says this is (ipcHandlers.ts)', () => {
  const ipc = fs.readFileSync(path.join(ROOT, 'electron/ipcHandlers.ts'), 'utf8')
    .split('\n').filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l)).join('\n');
  const start = ipc.indexOf('funnelTelemetry.setIdentityResolver(');
  const resolver = ipc.slice(start, ipc.indexOf('const funnelSurface', start));

  test('the trial sentinel is never handed over as a key', () => {
    assert.ok(start > 0);
    assert.match(resolver, /apiKey: nativelyKey && nativelyKey !== TRIAL_SENTINEL_KEY \? nativelyKey : undefined,/);
  });

  test('"unavailable" is the absence of a device id, not a device id', () => {
    assert.match(resolver, /if \(typeof hwid === 'string' && hwid && hwid !== 'unavailable'\) funnelDeviceId = hwid;/);
    // Read from the native module once per process; a failed read is tried again.
    assert.match(resolver, /if \(!funnelDeviceId\) \{/);
    assert.match(resolver, /deviceId: funnelDeviceId,/);
    assert.match(resolver, /trialToken: cm\.getTrialToken\(\) \|\| undefined,/);
  });
});

describe('funnel telemetry hooks in main.ts', () => {
  const main = fs.readFileSync(path.join(ROOT, 'electron/main.ts'), 'utf8')
    .split('\n').filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l)).join('\n');
  const body = (name) => {
    const start = main.indexOf(`private async ${name}(`);
    assert.ok(start > 0, `${name} not found`);
    const next = main.indexOf('\n  private async ', start + 10);
    return main.slice(start, next > 0 ? next : start + 20000);
  };

  test('the funnel starts once at launch and stops at quit', () => {
    assert.equal((main.match(/^\s*require\('\.\/services\/FunnelTelemetry'\)\.funnelTelemetry\.start\(\);$/gm) || []).length, 1);
    // Two guarded stop sites: toggle-ON silences background egress mid-session
    // and quit stops it for process exit. In the official app the toggle-off
    // path restarts it (pinned below), so queued events still drain; here
    // start() returns at once. The calls are kept for merges from upstream.
    assert.equal((main.match(/^\s*try \{ require\('\.\/services\/FunnelTelemetry'\)\.funnelTelemetry\.stop\(\); \} catch/gm) || []).length, 2);
    assert.equal((main.match(/^\s*try \{ require\('\.\/services\/FunnelTelemetry'\)\.funnelTelemetry\.start\(\); \} catch/gm) || []).length, 1);
  });

  test('a meeting start and a meeting end are each reported once, inside a try', () => {
    // With what the meeting opened on and whether the notepad is up (2026-11-01).
    assert.match(body('startMeetingTransition'), /^\s*try \{ require\('\.\/services\/FunnelTelemetry'\)\.funnelTelemetry\.meetingStarted\(this\.intelligenceManager\.getAnswerCount\(\), this\.meetingSurface, startPlan\.openNotes \|\| this\.notesWindowHelper\.isVisible\(\), !!resumeBase\); \} catch/m);
    assert.match(body('endMeetingTransition'), /^\s*try \{ require\('\.\/services\/FunnelTelemetry'\)\.funnelTelemetry\.meetingEnded\(this\.intelligenceManager\.getAnswerCount\(\)\); \} catch/m);
    assert.equal((main.match(/funnelTelemetry\.meetingStarted\(/g) || []).length, 1);
    // Twice: where a meeting ends, and where the app quits with one still
    // running (FunnelRepairs2026_10_06.test.mjs). The second call for one
    // meeting does nothing.
    assert.equal((main.match(/funnelTelemetry\.meetingEnded\(/g) || []).length, 2);
    // A count only: the manager hands over a number, never the answers.
    const im = fs.readFileSync(path.join(ROOT, 'electron/IntelligenceManager.ts'), 'utf8');
    // 2026-11-19: a count that only grows, so a mid-meeting reset (the overlay's
    // reset shortcut) or the usage log's 500 cap no longer hides a meeting's answers.
    assert.match(im, /getAnswerCount\(\): number \{\n\s+try \{ return this\.session\.getUsagePushedTotal\(\); \} catch \{ return 0; \}/);
  });
});
