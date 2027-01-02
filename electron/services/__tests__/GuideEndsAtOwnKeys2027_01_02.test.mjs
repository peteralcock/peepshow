// The first-run guide of the official app ends at Plans & Billing: its trial is
// over, pick a plan. Peepshow has no trial, and a plan's key cannot be saved in
// it, so wherever the walk would stop there it goes on to the user's own keys,
// as the card's "Use my own keys" does.
//
// The real store (firstRunGuideStore.ts) over the real settings, in a folder of
// its own. Shared code, no platform branch.
//
// Requires: npm run build:electron.
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Module, { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'guide-own-keys-'));
const sent = [];
const win = { isDestroyed: () => false, webContents: { send: (channel, state) => sent.push([channel, state]) } };
const origLoad = Module._load;
Module._load = function patched(request, ...rest) {
  if (request === 'electron') {
    return {
      app: { getPath: () => userData, getAppPath: () => ROOT, getVersion: () => '0.0.0-test', getName: () => 'natively', isPackaged: false, isReady: () => true, on() {}, once() {} },
      BrowserWindow: { getAllWindows: () => [win] },
    };
  }
  return origLoad.call(this, request, ...rest);
};
// What the official app saved there, in the profile both share.
const now = Date.now();
fs.writeFileSync(path.join(userData, 'settings.json'), JSON.stringify({
  firstRunGuide: { status: 'active', step: 'plans', variant: 'no_trial', outcome: null, startedAt: now, updatedAt: now, endedMeetingId: null, stopLockUntil: null },
}));
const store = require(path.join(ROOT, 'dist-electron/electron/services/firstRunGuideStore.js'));
const opened = store.getGuideState();

let facts;
beforeEach(() => {
  facts = { hasOwnAiKey: false, hasMeetings: false, hasNativelyKey: false, isPremium: false, launchCount: 1 };
  store.configureGuideStore({ meetingActive: () => false, meetingSurface: () => 'overlay', factsProvider: () => facts });
  store.applyGuideEvent({ type: 'restart' });
  sent.length = 0;
});
const at = () => { const s = store.getGuideState(); return `${s.status}/${s.step}`; };

test('a new install with no key goes straight to adding its own', () => {
  assert.equal(at(), 'active/start');
  store.dispatchGuideFromWindow({ type: 'trial_unavailable' });
  assert.equal(at(), 'active/keys');
  // The windows hear only where it went, not a stop at Plans on the way.
  assert.deepEqual(sent.map(([channel, s]) => `${channel} ${s.step}`), ['guide:changed keys']);
  store.dispatchGuideFromWindow({ type: 'keys_done' });
  assert.equal(at(), 'finished/keys');
});

test('someone on their own AI keys takes the whole walk, and it ends there too', () => {
  facts = { ...facts, hasOwnAiKey: true };
  store.dispatchGuideFromWindow({ type: 'trial_unavailable' });
  assert.equal(at(), 'active/start', 'no trial is no reason to leave the walk');
  for (const type of ['meeting_started', 'overlay_next', 'answer_shown', 'screenshot_taken', 'meeting_stopped']) store.applyGuideEvent({ type });
  store.applyGuideEvent({ type: 'meeting_saved', meetingId: 'm-1' });
  store.dispatchGuideFromWindow({ type: 'notes_next' });
  store.guideSurfaceSet('notepad');
  store.configureGuideStore({ meetingActive: () => false, meetingSurface: () => 'notepad', factsProvider: () => facts });
  for (const type of ['meeting_started', 'note_typed', 'ask_opened', 'recipe_run', 'meeting_stopped']) store.applyGuideEvent({ type });
  store.applyGuideEvent({ type: 'meeting_saved', meetingId: 'm-2' });
  assert.equal(at(), 'active/notes2');
  store.dispatchGuideFromWindow({ type: 'notes_next' });
  assert.equal(at(), 'active/keys');
});

test('a guide the official app left at Plans & Billing opens at the keys', () => {
  assert.equal(`${opened.status}/${opened.step}`, 'active/keys');
});
