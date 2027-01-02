// In the official app a meeting that starts with no AI to answer it starts the
// free trial by itself (2026-10-09). Peepshow has no trial to start
// (src/lib/vendorServer.mjs): the meeting begins all the same, at once, with
// the AI that is set up or with none. With none there is no transcript either
// (with no keys the transcription provider is 'none'), and the overlay says so.
//
// This EXECUTES the real hook out of the compiled bundle: what matters is
// which meeting starts make a request, and a source reading cannot tell that.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { loadIpcHandlers, LIVE_TRIAL } from './autoTrialHarness.mjs';

let ipc;
before(() => { ipc = loadIpcHandlers('meeting-starts-trial'); });

const startMeeting = () => ipc.appState.autoStartTrialForMeeting();
const sent = (channel) => ipc.sends.filter((s) => s.channel === channel);
// What the overlay is told about the automatic start, in order.
const told = () => sent('trial-auto-start').map((s) => s.data);

test('main registers the meeting-start hook', () => {
  assert.equal(typeof ipc.appState.autoStartTrialForMeeting, 'function');
  assert.equal(typeof ipc.appState.autoTrialSettled, 'function');
});

test('own AI keys: the meeting starts no trial', async () => {
  await ipc.handlers.get('set-groq-api-key')({}, 'gsk_test_own_key');
  startMeeting();
  await ipc.settle();
  assert.equal(ipc.trialStartCalls.length, 0);
  assert.deepEqual(told(), [], 'nothing was attempted, so the overlay hears nothing');
  await ipc.handlers.get('set-groq-api-key')({}, '');
});

test('no AI: the meeting starts at once, and no trial is asked for, announced or stored', async () => {
  const asked = [];
  const answer = globalThis.fetch;
  globalThis.fetch = (url, init) => { asked.push(String(url)); return answer(url, init); };
  ipc.state.reply = async () => LIVE_TRIAL();
  const setup = async () => ({
    ai: await ipc.handlers.get('get-stored-credentials')({}),
    trial: await ipc.handlers.get('trial:get-local')({}),
  });
  const first = await setup();
  assert.deepEqual([first.ai.hasOwnAiKey, first.ai.hasNativelyKey, first.ai.sttProvider], [false, false, 'none']);
  // Never had a trial either: here the official app starts one.
  assert.deepEqual(first.trial, { hasToken: false, trialClaimed: false });
  ipc.sends.length = 0;
  const returned = startMeeting();
  assert.equal(returned, undefined, 'the hook returns at once: a meeting never waits on the network');
  await ipc.settle();
  assert.deepEqual(asked, [], 'not even a server that would give one is asked');
  // No 'pending' either: it would hold back "Transcription Not Configured",
  // which is true from the first second here, and stays true.
  assert.deepEqual(told(), []);
  assert.equal(sent('trial-started').length, 0);
  assert.deepEqual(await setup(), first, 'the meeting keeps the AI setup it began with');
});
