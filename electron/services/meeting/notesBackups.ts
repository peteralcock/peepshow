/*
  Before a clean-up changes saved notes (placeholderNotesMigration,
  calendarNameMigration), they are copied to userData/backups as they were.
  A copy holds the notes of every meeting the clean-up changed, and stayed when
  one of those meetings was deleted. Now it lets go of it too (main.ts, through
  meetingDeleteObservers).

  Plain files and node:path only: the same on macOS and Windows.
*/
import fs from 'node:fs';
import path from 'node:path';
import type { MeetingDeleteTarget } from '../../db/meetingDeleteObservers';

const NAMES = ['placeholder-notes', 'calendar-first-name'] as const;
type BackupRow = { id: string; summaryJson: string };

export function writeNotesBackup(dir: string, name: (typeof NAMES)[number], rows: BackupRow[]): void {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, `${name}-${Date.now()}.json`), JSON.stringify(rows, null, 1));
}

/** These meetings were deleted: their notes go from the copies, and a copy with none left goes too. */
export function forgetInNotesBackups(dir: string, target: MeetingDeleteTarget): void {
    let files: string[];
    try { files = fs.readdirSync(dir); } catch { return; /* never a clean-up here */ }
    for (const file of files.filter(f => f.endsWith('.json') && NAMES.some(name => f.startsWith(`${name}-`)))) {
        const copy = path.join(dir, file);
        try {
            let kept: BackupRow[] = [];
            if (target !== 'all') {
                const rows = JSON.parse(fs.readFileSync(copy, 'utf8')) as BackupRow[];
                kept = rows.filter(row => !target.ids.includes(row.id));
                if (kept.length === rows.length) continue;
            }
            if (kept.length) fs.writeFileSync(copy, JSON.stringify(kept, null, 1));
            else fs.rmSync(copy, { force: true });
        } catch (e: any) {
            console.warn(`[NotesBackups] ${file} could not be changed:`, e?.code || e?.name);
        }
    }
}
