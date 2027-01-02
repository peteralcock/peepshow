// The automatic trial on a device that has already had one. In the official app
// the server says so and main remembers it. Peepshow asks no server, so there
// is nothing to remember, and the overlay hears of no trial: its existing
// "no AI set up" notice is already the right thing to show.
//
// A separate file from MeetingStartsTrial because "claimed" is permanent there,
// and the compiled module's credentials live for the whole process.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { loadIpcHandlers } from './autoTrialHarness.mjs';

let ipc;
before(() => { ipc = loadIpcHandlers('meeting-starts-trial-used'); });

test('trial already used on this device: no meeting asks, so nothing is claimed and nobody is told', async () => {
  // The one-time reset of "claimed" tells the windows as well, at whatever asks first.
  await ipc.handlers.get('trial:get-local')({});
  ipc.sends.length = 0;
  ipc.state.reply = async () => ({
    ok: true, trial_token: 'old_tok', already_used: true, expired: true,
    started_at: '2026-09-01T10:00:00Z', expires_at: '2026-09-01T10:30:00Z',
  });
  for (const meeting of ['the first', 'the next']) {
    ipc.appState.autoStartTrialForMeeting();
    await ipc.settle();
    assert.equal(ipc.trialStartCalls.length, 0, `${meeting} meeting: the server that knows is not asked`);
  }
  assert.deepEqual(ipc.sends, []);
  assert.deepEqual(await ipc.handlers.get('trial:get-local')({}), { hasToken: false, trialClaimed: false });
});
