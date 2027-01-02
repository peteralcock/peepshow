// What stays readable in the database file (2027-01-02):
//
//   - A deleted meeting: SQLite only marks its space as free, so its words could
//     still be read in the file. Freed space is overwritten now, and a file that
//     an earlier version wrote is rewritten once, when the app quits.
//   - A meeting that is not to be saved ("Do not save meetings"): its spoken lines
//     went into the live search index, which is in the same file. It has none now.
//   - The copies of notes made before a clean-up changed them (userData/backups)
//     kept the notes of meetings deleted since. They go with the meeting.
//   - So did the follow-up email that the user edited, as a sample of how they
//     write (writing_style.*.json), and the style that was read out of it.
//
// The real database, search manager, meeting persistence and settings, bundled
// from source in one piece as in the app. No platform branch.
import { test, describe, before, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'nothing-readable-'));
process.env.NATIVELY_TEST_USERDATA = userData;
const electron = {
  app: { isReady: () => true, getPath: () => userData, getAppPath: () => ROOT, getVersion: () => '0.0.0-test', isPackaged: false, on() {}, once() {} },
  BrowserWindow: { getAllWindows: () => [] }, safeStorage: { isEncryptionAvailable: () => false }, ipcMain: { handle() {}, on() {} }, shell: {},
};
const LIVE = 'live-meeting-current';
const START = 1_760_000_000_000;

let app, rag, intelligence;
const db = () => app.DatabaseManager.getInstance();
const count = (sql) => db().getDb().prepare(`SELECT COUNT(*) AS n FROM ${sql}`).get().n;
const quiet = async (run) => {
  const { log, warn, error } = console;
  console.log = console.warn = console.error = () => {};
  try { return await run(); } finally { Object.assign(console, { log, warn, error }); }
};
/** The database's files that hold the word right now. */
const filesWith = (word) => fs.readdirSync(userData).filter((name) => name.startsWith('natively.db') && fs.readFileSync(path.join(userData, name)).includes(word));
/** The same after the app has quit: main checkpoints and closes the database. */
const readable = (word) => {
  db().checkpoint();
  db().close();
  app.DatabaseManager.instance = undefined;
  return filesWith(word);
};

before(() => quiet(async () => {
  const out = await build({
    stdin: {
      contents: `
        export { DatabaseManager } from './db/DatabaseManager';
        export { RAGManager } from './rag/RAGManager';
        export { IntelligenceManager } from './IntelligenceManager';
        export { writeNotesBackup, forgetInNotesBackups } from './services/meeting/notesBackups';
        export { letCopiesGoWithTheirMeeting, forgetCopiesOfLostMeetings } from './services/meeting/meetingCopies';
        export { getWritingStyleService } from './services/outputs/outputsIpc';
        export { SettingsManager } from './services/SettingsManager';`,
      resolveDir: path.join(ROOT, 'electron'), loader: 'ts',
    },
    bundle: true, format: 'cjs', platform: 'node', write: false, logLevel: 'silent', packages: 'external', external: ['../../premium/*'], loader: { '.node': 'empty' },
  });
  const m = { exports: {} };
  const real = createRequire(path.join(ROOT, 'package.json'));
  new Function('module', 'exports', 'require', '__dirname', '__filename', out.outputFiles[0].text)(
    m, m.exports, (id) => (id === 'electron' ? electron : real(id)), path.join(ROOT, 'dist-electron/electron'), path.join(ROOT, 'dist-electron/electron/main.js'),
  );
  app = m.exports;
  app.letCopiesGoWithTheirMeeting();
}));
after(() => quiet(() => { app.DatabaseManager.getInstance().close(); fs.rmSync(userData, { recursive: true, force: true }); setTimeout(() => process.exit(process.exitCode ?? 0), 50).unref(); }));

const saved = (id, word) => db().saveMeeting({
  id, title: `Call about ${word}`, date: new Date(START).toISOString(), duration: '10:00', summary: `They agreed on ${word}.`,
  detailedSummary: { actionItems: [`Send ${word}`], keyPoints: [`The price of ${word}`] }, isProcessed: true, usage: [],
  transcript: Array.from({ length: 60 }, (_, i) => ({ speaker: i % 2 ? 'interviewer' : 'user', text: `Line ${i}: the plan for ${word} moves to next week`, timestamp: START + i * 1000 })),
}, START, 600_000);

describe('a deleted meeting', () => {
  test('can no longer be read in the database file', () => quiet(async () => {
    saved('m-1', 'ZEBRACROSSING');
    saved('m-2', 'GRASSHOPPER');
    const chunk = db().getDb().prepare('INSERT INTO chunks (meeting_id, chunk_index, speaker, start_timestamp_ms, end_timestamp_ms, cleaned_text, token_count) VALUES (?, ?, ?, ?, ?, ?, ?)');
    for (let i = 0; i < 20; i++) chunk.run('m-1', i, 'user', i, i + 1, `chunk ${i} about ZEBRACROSSING `.repeat(20), 100);
    assert.equal(db().deleteMeeting('m-1'), true);
    assert.deepEqual(readable('ZEBRACROSSING'), []);
    assert.deepEqual(readable('GRASSHOPPER'), ['natively.db'], 'the other meeting is still there');
  }));

  test('nor can one that an earlier version deleted, once the app has quit', () => quiet(async () => {
    const old = db().getDb();
    old.pragma('secure_delete = OFF');
    saved('m-old', 'HEDGEHOG');
    db().deleteMeeting('m-old');
    old.prepare("DELETE FROM app_state WHERE key LIKE 'deleted_text%'").run();
    db().closeWithoutCheckpoint(); // no rewrite either, as that version quit
    app.DatabaseManager.instance = undefined;
    assert.deepEqual(filesWith('HEDGEHOG'), ['natively.db'], 'what an earlier version left');

    saved('m-4', 'GOLDFINCH');
    assert.deepEqual(readable('HEDGEHOG'), []);
    assert.equal(db().getMeetingDetails('m-4').title, 'Call about GOLDFINCH', 'and nothing else is lost');
  }));

  describe('the rewrite that this takes', () => {
    /** A database of an earlier version, with this many MB free on the disk; returns what the quit said. */
    const quitWith = (freeMb, run = () => {}) => {
      db().getDb().prepare("DELETE FROM app_state WHERE key LIKE 'deleted_text%'").run();
      const rewrites = [];
      const sqlite = db().getDb();
      const exec = sqlite.exec.bind(sqlite);
      sqlite.exec = (sql) => { if (/vacuum/i.test(sql)) rewrites.push(sql); return run(sql) ?? exec(sql); };
      const said = [];
      const { warn } = console;
      console.warn = (...args) => said.push(args.join(' '));
      const { statfsSync } = fs;
      fs.statfsSync = () => ({ bavail: freeMb * 256, bsize: 4096 });
      try { db().checkpoint(); assert.equal(rewrites.length, 0, 'not at the first of the two checkpoints of a quit'); db().checkpoint(); db().close(); } finally { fs.statfsSync = statfsSync; console.warn = warn; }
      app.DatabaseManager.instance = undefined;
      return { rewrites: rewrites.length, said: said.join('\n'), done: db().getAppState('deleted_text_gone_v1') === '1' };
    };

    test('is done once, at the very end of a quit', () => quiet(() => {
      saved('m-6', 'NUTHATCH');
      assert.deepEqual(quitWith(1000), { rewrites: 1, said: '', done: true });
      assert.equal(db().getMeetingDetails('m-6').title, 'Call about NUTHATCH');
    }));

    test('waits for a quit with enough free space, instead of filling the disk', () => quiet(() => {
      const { said, ...rest } = quitWith(0);
      assert.deepEqual(rest, { rewrites: 0, done: false });
      assert.match(said, /needs \d+ MB free/);
    }));

    test('that fails is not tried twice in one quit', () => quiet(() => {
      const { said, ...rest } = quitWith(1000, (sql) => { if (/vacuum/i.test(sql)) throw new Error('database is locked'); });
      assert.deepEqual(rest, { rewrites: 1, done: false });
      assert.match(said, /database is locked/);
    }));
  });

  test('nothing is left after "clear all data", while the app goes on', () => quiet(async () => {
    saved('m-5', 'KINGFISHER');
    assert.equal(db().clearAllData(), true);
    for (const word of ['KINGFISHER', 'GOLDFINCH', 'GRASSHOPPER']) assert.deepEqual(filesWith(word), [], word);
  }));

  test('nor can the copy each running meeting keeps until it ends', () => quiet(async () => {
    db().writeLiveMeeting({ id: 'm-3', startedAt: START, updatedAt: START + 1000, usage: [], meta: { title: 'Call', startTime: START, durationMs: 1000 },
      transcript: Array.from({ length: 80 }, (_, i) => ({ speaker: 'user', text: `Line ${i} about WOODPECKER`, timestamp: START + i })) });
    db().removeLiveMeeting('m-3');
    assert.deepEqual(readable('WOODPECKER'), []);
  }));
});

describe('the copies of notes from before a clean-up', () => {
  const dir = path.join(userData, 'backups');
  const copies = () => (fs.existsSync(dir) ? fs.readdirSync(dir).sort() : []);
  const rows = (...ids) => ids.map((id) => ({ id, summaryJson: JSON.stringify({ legacySummary: `notes of ${id}` }) }));
  beforeEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  test('a deleted meeting goes from them, the others stay', () => quiet(() => {
    saved('m-1', 'HERON');
    app.writeNotesBackup(dir, 'placeholder-notes', rows('m-1', 'm-2'));
    app.writeNotesBackup(dir, 'calendar-first-name', rows('m-1'));
    const [, both] = copies();
    assert.equal(db().deleteMeeting('m-1'), true);
    assert.deepEqual(copies(), [both], 'a copy with nothing left in it goes');
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, both), 'utf8')), rows('m-2'));
  }));

  test('"clear all data" removes them, and nothing else in that folder', () => {
    app.writeNotesBackup(dir, 'placeholder-notes', rows('m-1', 'm-2'));
    fs.writeFileSync(path.join(dir, 'calendar-first-name-1.json'), '{ "m-1" cut');
    fs.writeFileSync(path.join(dir, 'mine.json'), '[]');
    app.forgetInNotesBackups(dir, 'all');
    assert.deepEqual(copies(), ['mine.json']);
  });

  test('one that cannot be read is left alone, and a missing folder is no error', () => quiet(() => {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'placeholder-notes-1.json'), '{ "m-1" cut');
    app.forgetInNotesBackups(dir, (id) => id === 'm-1');
    assert.deepEqual(copies(), ['placeholder-notes-1.json']);
    app.forgetInNotesBackups(path.join(userData, 'nowhere'), (id) => id === 'm-1');
  }));

  test('the app writes them and lets them go through these two', () => {
    const main = fs.readFileSync(path.join(ROOT, 'electron/main.ts'), 'utf8');
    assert.match(main, /backup: \(rows.*\) => writeNotesBackup\(.*'backups'\), 'placeholder-notes', rows\)/);
    assert.match(main, /backup: \(rows.*\) => writeNotesBackup\(.*'backups'\), 'calendar-first-name', rows\)/);
    assert.match(main, /\n    letCopiesGoWithTheirMeeting\(\);/);
    assert.match(main, /setTimeout\(\(\) => forgetCopiesOfLostMeetings\(DatabaseManager\.getInstance\(\)\), [\d_]+\);/);
  });
});

describe('the follow-up emails that were learned from', () => {
  const email = (word) => `Hi Sam,\n\nAs agreed, the ${word} takeover stays between us until the board has met on the ninth.\n\nThanks,\nEvin`;
  const filesOf = (word) => fs.readdirSync(userData).filter((name) => name.startsWith('writing_style') && fs.readFileSync(path.join(userData, name), 'utf8').includes(word)).sort();
  const MODES = ['mode-a', 'mode-b'];
  const FILES = MODES.map((mode) => `writing_style.mode-${mode}.json`);
  const style = (mode) => app.getWritingStyleService(mode);
  const words = (mode) => style(mode).listSamples().map((sample) => sample.preview.match(/[A-Z]{5,}/)[0]).sort();
  beforeEach(() => quiet(async () => {
    for (const mode of MODES) {
      for (const { id } of style(mode).listSamples()) style(mode).removeSample(id);
      assert.equal(style(mode).recordFollowUp(email('HERON'), 'a draft', 'm-1'), true);
      assert.equal(style(mode).recordFollowUp(email('STORK'), 'a draft', 'm-2'), true);
      assert.ok(style(mode).addSample(email('SPARROW'), 'pasted'));
      await style(mode).derive(async () => ({ phrases: ['the HERON takeover'], description: 'Writes about HERON.', formality: 'neutral' }));
    }
  }));

  test('go with their meeting, from every mode, and so does the style that was read out of them', () => quiet(() => {
    saved('m-1', 'HERON');
    assert.deepEqual(filesOf('HERON'), FILES);
    assert.equal(db().deleteMeeting('m-1'), true);
    assert.deepEqual(filesOf('HERON'), []);
    assert.deepEqual(MODES.map(words), [['SPARROW', 'STORK'], ['SPARROW', 'STORK']], 'another meeting and what the user pasted stay');
    assert.equal(style('mode-a').currentProfile(), null);
  }));

  test('go all with "clear all data"; what the user pasted stays', () => quiet(() => {
    db().clearAllData();
    assert.deepEqual(MODES.map(words), [['SPARROW'], ['SPARROW']]);
  }));

  test('a style that is being read out of one while it goes is not kept', () => quiet(async () => {
    saved('m-1', 'HERON');
    await style('mode-a').derive(async () => { db().deleteMeeting('m-1'); return { phrases: ['the HERON takeover'], formality: 'neutral' }; });
    assert.deepEqual(filesOf('HERON'), []);
  }));
});

describe('copies of meetings that an earlier version deleted', () => {
  const dir = path.join(userData, 'backups');
  const note = (id) => ({ id, summaryJson: '{}' });
  const left = () => fs.readdirSync(dir).flatMap((file) => JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'))).map((row) => row.id);
  const start = () => quiet(() => app.forgetCopiesOfLostMeetings(db()));

  test('go once, at a start with meetings in the database: an empty one may have taken the place of a damaged one', () => quiet(() => {
    db().clearAllData();
    app.writeNotesBackup(dir, 'placeholder-notes', [note('m-1'), note('m-2')]);
    start();
    assert.deepEqual(left(), ['m-1', 'm-2']);
    saved('m-2', 'STORK');
    assert.equal(app.getWritingStyleService('mode-a').recordFollowUp('We hold the HERON price until the board has met on the ninth.', 'a draft', 'm-1'), true);
    start();
    assert.deepEqual(left(), ['m-2']);
    assert.ok(!app.getWritingStyleService('mode-a').listSamples().some((sample) => sample.preview.includes('HERON')));
    fs.rmSync(dir, { recursive: true });
    app.writeNotesBackup(dir, 'placeholder-notes', [note('m-1')]);
    start();
    assert.deepEqual(left(), ['m-1'], 'later starts leave them alone');
  }));
});

describe('a meeting that is not to be saved', () => {
  const line = (word, i) => ({ speaker: 'interviewer', text: `Sentence ${i}: our budget for ${word} is twelve thousand a year and nobody else knows it yet.`, timestamp: START + i * 1000 });
  /** What is said, and then the index's own 30-second round. */
  const said = (word) => quiet(async () => {
    rag.feedLiveTranscript(Array.from({ length: 6 }, (_, i) => line(word, i)));
    await rag.liveIndexer.tick(true);
  });
  const retention = (value) => assert.equal(app.SettingsManager.getInstance().set('meetingRetention', value), true);

  before(() => quiet(async () => {
    const silent = new Proxy({}, { get: () => () => undefined });
    intelligence = new app.IntelligenceManager(silent);
    rag = new app.RAGManager({ db: db().getDb(), dbPath: path.join(userData, 'natively.db'), extPath: '', embeddingMode: 'manual', embeddingProvider: 'local' });
    rag.embeddingPipeline.isReady = () => true;
    rag.embeddingPipeline.getEmbeddingsWithFallback = async () => { throw new Error('no model in this test'); };
    rag.setMeetingKeptProbe(() => intelligence.keepsRunningMeeting());
  }));

  test('has no search index while it runs', async () => {
    retention('never');
    await quiet(() => rag.startLiveIndexing(LIVE));
    await said('FLAMINGO');
    assert.equal(count('chunks'), 0);
    assert.equal(count(`meetings WHERE id = '${LIVE}'`), 0);
  });

  test('one that is to be saved has one, until the setting is changed: then that goes, also when the app is quit without a Stop', async () => {
    retention('forever');
    await quiet(() => rag.startLiveIndexing(LIVE));
    await said('PELICAN');
    assert.ok(count('chunks') > 0, 'its lines are indexed as they are spoken');
    rag.feedLiveTranscript([line('HOOPOE', 7)]); // waits for the next round
    await quiet(() => rag.forgetUnsavedMeeting());
    assert.ok(count('chunks') > 0, 'nothing goes while the meeting is to be saved');
    retention('never');
    await quiet(() => rag.forgetUnsavedMeeting());
    await said('CORMORANT');
    assert.deepEqual([count('chunks'), count(`meetings WHERE id = '${LIVE}'`)], [0, 0]);
    await quiet(() => {
      for (const word of ['FLAMINGO', 'PELICAN', 'HOOPOE', 'CORMORANT']) assert.deepEqual(readable(word), [], word);
    });
  });

  test('the app asks that question for every meeting', () => {
    const main = fs.readFileSync(path.join(ROOT, 'electron/main.ts'), 'utf8');
    assert.match(main, /this\.ragManager\.setMeetingKeptProbe\(\(\) => this\.intelligenceManager\.keepsRunningMeeting\(\)\);/);
  });
});
