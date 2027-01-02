// The two pages that show the notes of a saved meeting, mounted for a test.
// Not a test file itself (no `.test.` in the name), so the runner skips it.
import { bundle, start } from './mountInFakeDom.mjs';
import { loadReal } from './mountRealFixture.mjs';

let meetingPage;
const PAGES = {
  'the meeting page': async (meeting, api) => {
    meetingPage ??= bundle(`export { default as MeetingPage } from './src/components/MeetingDetails';`);
    const app = start(await meetingPage, { api: { getMeetingDetails: async () => meeting, ...api } });
    await app.show('MeetingPage', { meeting, onBack() {}, onOpenSettings() {} });
    await app.pass(600);
    return { body: app.window.document.body, callsTo: app.callsTo, click: async (el) => { await app.click(el); await app.pass(600); }, close: app.close };
  },
  'the notepad': async (meeting, api) => {
    const app = await loadReal(`export { default as Notepad } from './src/components/NotesWindow';`, {
      stub: { 'NotesEditor$': `import React from 'react'; export const NotesEditor = React.forwardRef(() => null); export default NotesEditor;` },
      api: { liveNotesGetState: async () => ({ phase: 'ended', text: '', meetingId: meeting.id }), getMeetingDetails: async () => meeting, modesGetAll: async () => [], ...api },
    });
    const page = await app.mount(app.Notepad, {});
    await app.settle(200);
    return { body: app.body, callsTo: app.callsTo, click: (el) => app.click(el, 60), close: page.unmount };
  },
};

/** Page name → opens it with a meeting. `press` clicks the button with that text, `says` counts a text on the page. */
export const NOTES_PAGES = Object.fromEntries(Object.entries(PAGES).map(([name, mount]) => [name, async (meeting, api = {}) => {
  const page = await mount(meeting, api);
  const button = (text) => [...page.body.querySelectorAll('button')].find((b) => b.textContent.includes(text));
  return { ...page, button, press: (text) => page.click(button(text)), says: (text) => page.body.textContent.split(text).length - 1 };
}]));

/** A meeting whose notes nobody could write. */
export const failedMeeting = (more = {}, detailedSummary = {}) => ({
  id: 'm1', title: 'Launch sync', date: '2027-01-02T10:00:00Z', duration: '10:00', summary: '', surface: 'notepad', summaryStatus: 'failed', isProcessed: true,
  transcript: [{ speaker: 'user', text: 'We move the launch.', timestamp: 1 }], usage: [],
  detailedSummary: { overview: '', keyPoints: [], actionItems: [], ...detailedSummary }, ...more,
});
