// Peepshow has no free trial: the server that runs it is always refused
// (docs/PEEPSHOW_PRIVACY_HARDENING.md). The privacy change stopped the trial
// from starting, but the screens went on promising it: "Your 30 free minutes
// start with your first meeting", and then a meeting with no transcription.
//
// The guide's own walk past Plans & Billing: electron/services/__tests__/
// GuideEndsAtOwnKeys2027_01_02.test.mjs. Same on macOS and Windows.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { shouldAutoStartTrial } from '../autoTrial.mjs';
import { TRIAL_OFFERED } from '../../vendorServer.mjs';
import { startCoverage, trialEventFromLocal } from '../../onboarding/firstRunGuide.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

test('no trial is offered, and none starts by itself', () => {
  assert.equal(TRIAL_OFFERED, false);
  // What made the official app start one: no AI, no licence, never had a trial.
  assert.equal(shouldAutoStartTrial({ meetingAi: 'none', hasRealNativelyKey: false, licensed: false, trialClaimed: false, hasTrialToken: false, credentialsReadable: true }), false);
});

test('the guide learns at its first step that no trial is coming', () => {
  assert.equal(trialEventFromLocal({ hasToken: false, trialClaimed: false }), 'trial_unavailable');
  // A profile the official app left a running trial in is not without one.
  assert.equal(trialEventFromLocal({ hasToken: true, trialClaimed: true }), null);
  assert.equal(trialEventFromLocal(undefined), null);
});

test('its first card names neither a trial nor a plan to someone who has none', () => {
  assert.equal(startCoverage({ trial: null, hasNativelyKey: false }), 'own');
  assert.equal(startCoverage({ trial: { hasToken: false }, hasNativelyKey: false }), 'own');
  assert.equal(startCoverage({ trial: { hasToken: false }, hasNativelyKey: true }), 'plan');
  const card = read('src/components/guide/LauncherGuide.tsx');
  assert.match(card, /coverage === 'own'\s*\?\s*tr\('Start now: the Natively demo plays in your browser so you can watch it work\.'\)/);
});

test('the welcome screen says what to bring instead', () => {
  const welcome = read('src/components/onboarding/WelcomeScreen.tsx');
  assert.doesNotMatch(welcome, /free minutes|free trial/i);
  assert.ok(welcome.includes("{tr('Add your own AI key, or use a model on this computer.')}"));
});

test('Plans & Billing does not offer a trial that can only fail', () => {
  const page = read('src/components/settings/NativelyApiSettings.tsx');
  assert.match(page, /const trialOfferSettled =\s*TRIAL_OFFERED &&/);
  assert.match(page, /const showTrialOffer = TRIAL_OFFERED && /);
});
