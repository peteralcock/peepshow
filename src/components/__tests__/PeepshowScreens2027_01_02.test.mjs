// What Peepshow's screens say about the parts of the official app it leaves
// out: no usage statistics, no updates from its maker, no reviews sent there.
// The privacy change switched those off in the main process only, so the
// screens kept a switch that jumped back, a "Check" that answered "Error", and
// a review form that could only fail. And LICENSE section 6 has every fork
// name its origin on the About screen.
//
// Two switches start a program that the network policy does not reach, and say so.
//
// The real pages on a stand-in DOM, for macOS and Windows; the test plays main.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { openSettings } from './settingsOverlayFixture.mjs';
import { loadReal } from './mountRealFixture.mjs';

const read = (p) => fs.readFileSync(new URL(p, import.meta.url), 'utf8');
const button = (app, text) => app.body.querySelectorAll('button').find((b) => b.textContent.trim().startsWith(text));
const NO_SIGN_IN = 'Not set up in this build. Add a calendar link instead.';
const CODE_RUNS = 'Run generated code on this computer against test cases, and self-correct. The code can reach your files and the network.';
const MEMORY_READER = 'Starts the companion with Natively. An AI reads each meeting summary in it: the Ollama model you selected, or else an AI provider you approved, with your key. It is a program of its own, outside the network policy.';
const ORIGIN = 'This project is based on Natively, originally developed by Natively AI Private Limited.';

for (const platform of ['darwin', 'win32']) describe(platform, () => {
  test('Usage statistics is a statement, not a switch that jumps back', async () => {
    const { app, page } = await openSettings('general', { getUsageStatistics: async () => false }, { platform });
    await app.click(button(app, 'Show advanced settings'));
    assert.ok(app.body.textContent.includes('Usage statistics'), 'the row is there');
    assert.ok(app.body.textContent.includes('This build sends none. Diagnostics stay in a log on this computer.'));
    assert.equal(!!app.find('[role="switch"]', 'Usage statistics'), false);
    assert.equal(!!app.find('[role="switch"]', 'Debug logging'), true, 'the switches around it stay');
    await page.unmount();
  });

  test('the switch that runs generated code says what that code can reach', async () => {
    const { app, page } = await openSettings('general', {}, { platform });
    await app.click(button(app, 'Show advanced settings'));
    assert.ok(app.body.textContent.includes(CODE_RUNS));
    await page.unmount();
  });

  /** Settings > Intelligence with this memory server set up. */
  async function openMemory(server) {
    const app = await loadReal(`export { IntelligenceSettings } from './src/components/settings/IntelligenceSettings';`, { platform, api: {
      getIntelligenceFlags: async () => [],
      getHindsightConfig: async () => ({ baseUrl: 'http://localhost:8888', hasApiKey: false, autoStart: false, llmProvider: '', available: false, mode: 'local', synthetic: true, explicitlyDisabled: false, authFailed: false, ...server }),
    } });
    const page = await app.mount(app.IntelligenceSettings, {});
    await app.settle(50);
    return { app, page };
  }

  test('the switch that starts the memory server says which AI reads the summaries there', async () => {
    const { app, page } = await openMemory({});
    await app.click(app.body.querySelectorAll('button').find((b) => /^(Set up|Edit setup)$/.test(b.textContent.trim())));
    assert.ok(app.body.textContent.includes(MEMORY_READER));
    await page.unmount();
  });

  test('a memory server that the app cannot reach: the notice says why, at once', async () => {
    const problem = "Peepshow's network policy blocked https://memory.example. To allow it, add that origin to PEEPSHOW_ALLOWED_ORIGINS and restart Peepshow.";
    const { app, page } = await openMemory({ baseUrl: 'https://memory.example', mode: 'cloud', synthetic: false, problem });
    assert.ok(app.body.textContent.includes(problem));
    assert.doesNotMatch(app.body.textContent, /Make sure it’s running/, 'it may well be running');
    await page.unmount();
  });

  test('Check says why there is no update, and can be pressed again', async () => {
    const why = 'Peepshow does not update itself.';
    const { app, page } = await openSettings('general', { checkForUpdates: async () => ({ success: true }) }, { platform });
    await app.click(button(app, 'Check'));
    await app.emit('onUpdateError', why);
    assert.ok(app.body.textContent.includes(why));
    assert.equal(!!button(app, 'Error'), false, 'it is no failure');
    await app.click(button(app, 'Check'));
    assert.equal(app.callsTo('checkForUpdates').length, 2);
    await page.unmount();
  });

  test('a calendar whose sign-in this build lacks names the way that works', async () => {
    const app = await loadReal(`export { CalendarSettings } from './src/components/settings/CalendarSettings';`, { platform, api: {
      getCalendarStatus: async () => ({ connected: false }),
      getCalendarSources: async () => [{ id: 'google', state: 'unconfigured' }, { id: 'outlook', state: 'unconfigured' }, { id: 'ics', state: 'disconnected' }],
    } });
    const page = await app.mount(app.CalendarSettings);
    await app.settle(50);
    assert.equal(app.body.textContent.split(NO_SIGN_IN).length - 1, 2, 'Google and Outlook');
    assert.doesNotMatch(app.body.textContent, /newer version|this version yet/, 'no later version brings it');
    const connect = app.body.querySelectorAll('button').filter((b) => b.textContent.includes('Connect'));
    assert.deepEqual(connect.map((b) => b.disabled), [true, true, false], 'only the link can be added');
    await page.unmount();
  });

  test('About names the origin, and has no review to send to a server that is never reached', async () => {
    const app = await loadReal(`export { AboutSection } from './src/components/AboutSection';`, { platform });
    const page = await app.mount(app.AboutSection);
    assert.ok(app.body.textContent.includes(ORIGIN));
    assert.equal(!!button(app, 'Write a review'), false);
    assert.equal(app.callsTo('reviewGetPromptState').length, 0);
    await page.unmount();
  });
});

test('a window loads its own files only: its page policy names no other place', () => {
  const [, policy] = read('../../../index.html').match(/http-equiv="Content-Security-Policy"\s+content="([^"]*)"/);
  assert.match(policy, /default-src 'self'/);
  assert.match(policy, /connect-src 'self';/);
  assert.doesNotMatch(policy, /https?:|wss?:|\*/);
});

test('the launcher never asks for a review', async () => {
  const { LAUNCHER_STAGES, STAGES } = await import('../../lib/onboarding/stageCatalog.ts');
  assert.ok(STAGES.some((s) => s.id === 'review_prompt'));
  assert.deepEqual(STAGES.filter((s) => !LAUNCHER_STAGES.includes(s)).map((s) => s.id), ['review_prompt']);
  assert.match(read('../../App.tsx'), /orch\.start\(\[\.\.\.LAUNCHER_STAGES, QUIET_WINDOW_STAGE\]\)/);
});

test('these texts are translated, and reach the tables', async () => {
  const [, update] = read('../../../electron/main.ts').match(/async checkForUpdates\(\): Promise<void> \{\s*this\.broadcast\('update-error', '([^']+)'\)/);
  const ours = await import('../../i18n.peepshow.ts');
  for (const lang of ['RU', 'ZH', 'JA', 'ES', 'PT']) {
    const table = ours[`PEEPSHOW_${lang}`];
    for (const en of ['This build sends none. Diagnostics stay in a log on this computer.', NO_SIGN_IN, CODE_RUNS, MEMORY_READER, update]) {
      assert.ok(table[en] && table[en] !== en, `${lang}: ${en}`);
      assert.doesNotMatch(table[en], /[–—]/);
    }
    assert.ok(read('../../i18n.tables.ts').includes(`...PEEPSHOW_${lang},`));
  }
});
