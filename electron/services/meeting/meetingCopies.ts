/*
  What the app keeps of a meeting beside the database: copies of its notes from
  before a clean-up changed them (notesBackups), and the follow-up email as the
  user edited it, a sample of how they write (outputs/writingStyle). Until
  2027-01-02 both stayed when the meeting was deleted.

  Plain files and node:path only: the same on macOS and Windows.
*/
import path from 'node:path';
import { app } from 'electron';
import { observeMeetingDeletes, type GoneMeetings } from '../../db/meetingDeleteObservers';
import { forgetLearnedFollowUps } from '../outputs/outputsIpc';
import { forgetInNotesBackups } from './notesBackups';

const DONE = 'copies_of_lost_meetings_gone_v1';

function forgetCopies(gone: GoneMeetings): void {
    forgetInNotesBackups(path.join(app.getPath('userData'), 'backups'), gone);
    forgetLearnedFollowUps(gone);
}

/** From now on they go with their meeting, wherever it is deleted. */
export function letCopiesGoWithTheirMeeting(): void {
    observeMeetingDeletes((target) => ({
        commit: () => forgetCopies(target === 'all' ? 'all' : (id) => target.ids.includes(id)),
        abort: () => {},
    }));
}

/**
 * Once: those of meetings that an earlier version deleted. Waits for a start
 * with meetings in the database. An empty one may have taken the place of a
 * damaged one, and the copies would be all that is left.
 */
export function forgetCopiesOfLostMeetings(db: { listMeetingIds(): string[]; getAppState(key: string): string | null; setAppState(key: string, value: string): void }): void {
    if (db.getAppState(DONE)) return;
    const stored = new Set(db.listMeetingIds());
    if (!stored.size) return;
    forgetCopies((id) => !stored.has(id));
    db.setAppState(DONE, '1');
}
