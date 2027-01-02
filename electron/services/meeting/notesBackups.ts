/*
  Before a clean-up changes saved notes (placeholderNotesMigration,
  calendarNameMigration), they are copied to userData/backups as they were.
  A copy holds the notes of every meeting the clean-up changed, and stayed when
  one of those meetings was deleted. Now it lets go of it too (meetingCopies).

  Plain files and node:path only: the same on macOS and Windows.
*/
import fs from 'node:fs';
import path from 'node:path';
import type { GoneMeetings } from '../../db/meetingDeleteObservers';
import { throughLockSync } from '../outputs/atomicFile';

const NAMES = ['placeholder-notes', 'calendar-first-name'] as const;
type BackupRow = { id: string; summaryJson: string };

export function writeNotesBackup(dir: string, name: (typeof NAMES)[number], rows: BackupRow[]): void {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, `${name}-${Date.now()}.json`), JSON.stringify(rows, null, 1));
}

/**
 * These meetings were deleted: their notes go from the copies, and a copy with
 * none left goes too. False when another program held one of them, or the
 * folder, for longer than it is waited for. Written in place: on a full disk
 * the shorter text still fits, and a new file would not.
 */
export function forgetInNotesBackups(dir: string, gone: GoneMeetings): boolean {
    let files: string[];
    try { files = fs.readdirSync(dir); } catch (e: any) { return e?.code === 'ENOENT'; /* never a clean-up here */ }
    let all = true;
    for (const file of files.filter(f => f.endsWith('.json') && NAMES.some(name => f.startsWith(`${name}-`)))) {
        const copy = path.join(dir, file);
        try {
            let kept: BackupRow[] = [];
            if (gone !== 'all') {
                const rows = JSON.parse(throughLockSync(() => fs.readFileSync(copy, 'utf8'))) as BackupRow[];
                kept = rows.filter(row => !gone(row.id));
                if (kept.length === rows.length) continue;
            }
            throughLockSync(() => (kept.length ? fs.writeFileSync(copy, JSON.stringify(kept, null, 1)) : fs.rmSync(copy, { force: true })));
        } catch (e: any) {
            if (e?.code) all = false; // not for one that is cut short: it can never be read
            console.warn(`[NotesBackups] ${file} could not be changed:`, e?.code || e?.name);
        }
    }
    return all;
}
