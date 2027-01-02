// No Google Analytics while the app is undetectable (audit 2026-12-02).
//
// App.tsx called analytics.initAnalytics() on mount in every window, and only
// the launcher ever called setUndetectable, after an async IPC call. So the
// overlay, settings and model-selector windows loaded gtag.js and sent
// assistant_started / session_duration to Google in undetectable mode.
// Peepshow has no analytics at all, so a detectable window is as quiet.
//
// Behavioural: the service runs against a fake window/document and the test
// counts the scripts it injects and what it sends or stores. No platform
// branch: undetectable mode means the same thing on macOS and Windows.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

let injected;
let told;
function freshDom() {
    injected = [];
    told = [];
    const note = (to) => async (...args) => { told.push([to, ...args]); };
    globalThis.window = globalThis;
    globalThis.localStorage = { getItem: () => null, setItem: note('localStorage') };
    globalThis.electronAPI = { funnelTrack: note('the main process') };
    globalThis.fetch = note('the network');
    globalThis.document = {
        createElement: () => ({}),
        head: { appendChild: (el) => injected.push(el.src) },
    };
    delete globalThis.gtag;
    delete globalThis.dataLayer;
}

async function freshService() {
    freshDom();
    const mod = await import(`../analytics.service.ts?${Math.random()}`);
    return { svc: mod.analytics, reportAnswerFailed: mod.reportAnswerFailed };
}

beforeEach(() => { /* each test builds its own service */ });

test('an undetectable window never loads gtag.js and sends nothing', async () => {
    const { svc } = await freshService();
    const running = await svc.startAnalytics(async () => true);
    assert.equal(running, false);
    assert.deepEqual(injected, []);
    svc.trackAppOpen();
    svc.trackAssistantStart();
    assert.equal(typeof globalThis.gtag, 'undefined');
});

test('if the state cannot be read, analytics stays off (fails closed)', async () => {
    const { svc } = await freshService();
    assert.equal(await svc.startAnalytics(async () => { throw new Error('ipc down'); }), false);
    assert.equal(await svc.startAnalytics(undefined), false);
    assert.deepEqual(injected, []);
});

test('a detectable window loads nothing and sends nothing either, whatever is used in it', async () => {
    const { svc, reportAnswerFailed } = await freshService();
    const running = await svc.startAnalytics(async () => false, async () => true);
    // Undetectable switched on and off again, the way useAnalyticsSession passes it on.
    svc.setUndetectable(true);
    svc.setUndetectable(false);
    svc.initAnalytics();
    const given = {
        trackModeSelected: 'overlay',
        trackCommandExecuted: 'what_to_say',
        trackModelUsed: { model_name: 'any-model', provider_type: 'cloud', latency_ms: 5 },
    };
    const calls = Object.getOwnPropertyNames(Object.getPrototypeOf(svc)).filter((name) => name.startsWith('track'));
    assert.ok(calls.includes('trackAppOpen') && calls.includes('trackPdfExported'), 'the calls the windows make are found');
    for (const name of calls) svc[name](given[name]);
    reportAnswerFailed({ code: 'INTERNAL_ERROR' });
    assert.deepEqual(
        { running, injected, told, queued: globalThis.dataLayer },
        { running: false, injected: [], told: [], queued: undefined },
    );
});

test('the launcher and the overlay start analytics through startAnalytics with the undetectable state', () => {
    const read = (f) => fs.readFileSync(new URL(`../../../${f}`, import.meta.url), 'utf8');
    const app = read('hooks/useAnalyticsSession.ts');
    for (const [root, window] of [['App.tsx', 'launcher'], ['OverlayRoot.tsx', 'overlay']]) {
        assert.ok(read(root).includes(`useAnalyticsSession('${window}')`), root);
        assert.ok(!/analytics\.initAnalytics\(/.test(read(root)), `the old unconditional init is back in ${root}`);
    }
    assert.match(app, /analytics\.startAnalytics\(window\.electronAPI\?\.getUndetectable, window\.electronAPI\?\.getUsageStatistics\)/);
    assert.match(app, /onUndetectableChanged\?\.\(\(undetectable\) => \{\s*analytics\.setUndetectable\(undetectable\);/);
});
