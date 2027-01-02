/*
  What the app keeps of a meeting beside the database: copies of its notes from
  before a clean-up changed them (notesBackups), and the follow-up email as the
  user edited it, a sample of how they write (outputs/writingStyle). Until
  2027-01-02 both stayed when the meeting was deleted.

  Plain files and node:path only: the same on macOS and Windows.
*/
import path from 'node:path';
import { app } from 'electron';
import { OLD_COPIES_GONE_KEY, observeMeetingDeletes, type GoneMeetings } from '../../db/meetingDeleteObservers';
import { forgetLearnedFollowUps } from '../outputs/outputsIpc';
import { forgetInNotesBackups } from './notesBackups';

interface Meetings {
    listMeetingIds(): string[];
    hasOwnMeeting(): boolean;
    getAppState(key: string): string | null;
    setAppState(key: string, value: string): void;
    deleteAppState(key: string): void;
}

/** app_state: the meetings deleted while another program held a copy of theirs, one id per line; '*' for all there were. */
const OWED_KEY = 'copies_still_to_go_v1';

/** False when another program held one of the files for so long that it is as it was. */
function forgetCopies(gone: GoneMeetings): boolean {
    const notes = forgetInNotesBackups(path.join(app.getPath('userData'), 'backups'), gone);
    return forgetLearnedFollowUps(gone) && notes;
}

/** From now on they go with their meeting, wherever it is deleted. Those that are held then go at the next start (below). */
export function letCopiesGoWithTheirMeeting(db: () => Meetings): void {
    observeMeetingDeletes((target) => ({
        commit: () => {
            if (forgetCopies(target === 'all' ? 'all' : (id) => target.ids.includes(id))) return;
            const ids = target === 'all' ? ['*'] : target.ids;
            const before = db().getAppState(OWED_KEY);
            db().setAppState(OWED_KEY, (before ? [before, ...ids] : ids).join('\n'));
        },
        abort: () => {},
    }));
}

/**
 * At a start: those that were held when their meeting was deleted. And once:
 * those of meetings that an earlier version deleted. That waits for a start
 * with a meeting of the user's own in the database. One without may have taken
 * the place of a damaged one, and the copies would be all that is left.
 */
export function forgetCopiesOfLostMeetings(db: Meetings): void {
    const owed = db.getAppState(OWED_KEY)?.split('\n');
    const once = !db.getAppState(OLD_COPIES_GONE_KEY);
    if (!owed && !once) return;
    const stored = new Set(db.listMeetingIds());
    const own = db.hasOwnMeeting();
    if (own && !stored.size) return; // the database cannot be read
    const lost = (id: string) => !stored.has(id);
    // '*': a copy made since then is of a meeting that is stored.
    if (owed && forgetCopies(!owed.includes('*') ? (id) => owed.includes(id) : own ? lost : 'all')) db.deleteAppState(OWED_KEY);
    if (once && own && forgetCopies(lost)) db.setAppState(OLD_COPIES_GONE_KEY, '1');
}
