// The network policy refused the AI that was to write a meeting's notes (2027-01-02).
//
// Both pages said only that the notes couldn't be written and to try again, and Regenerate on
// the meeting page ended without a word. They now show the policy's own sentence, which names
// the address and how to approve it.
//
// The real pages on a stand-in DOM. No platform input: one run covers macOS and Windows.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { NOTES_PAGES, failedMeeting } from './notesPagesFixture.mjs';

const SAID = "Peepshow's network policy blocked https://generativelanguage.googleapis.com. To allow it, add that origin to PEEPSHOW_ALLOWED_ORIGINS and restart Peepshow.";

const WRITTEN = failedMeeting({ summaryStatus: 'completed' }, { schemaVersion: 3, title: 'Launch sync', overview: 'The launch moves to the 18th.', tldr: ['The launch moves.'], decisions: [], actionItemsV3: [], openQuestions: [], risks: [], sectionsV3: [] });

/** The page with `meeting`, when each further attempt at its notes is refused. */
async function open(t, name, meeting) {
  let tried = false;
  const page = await NOTES_PAGES[name](meeting, {
    regenerateMeetingSummary: async () => { tried = true; return { success: false, error: SAID }; },
    getMeetingDetails: async () => (tried ? { ...meeting, summaryStatus: 'failed', notesRefusal: SAID } : meeting),
  });
  t.after(page.close);
  return page;
}

for (const name of Object.keys(NOTES_PAGES)) {
  test(`${name}: the notes failed`, async (t) => {
    const { says, press } = await open(t, name, failedMeeting({ notesRefusal: SAID }));
    assert.equal(says(SAID), 1);
    assert.ok(says('transcript is saved'));
    await press('Try again');
    assert.equal(says(SAID), 1, 'and once after another refused attempt');
  });

  test(`${name}: they failed for another reason, and Try again is refused`, async (t) => {
    const { says, press } = await open(t, name, failedMeeting());
    await press('Try again');
    assert.equal(says(SAID), 1);
  });
}

test('the meeting page: Regenerate is refused. The notes stay, and it says why', async (t) => {
  const { says, press } = await open(t, 'the meeting page', WRITTEN);
  assert.equal(says(SAID), 0);
  await press('Regenerate');
  assert.equal(says(SAID), 1);
  assert.ok(says('The launch moves to the 18th.'));
});
