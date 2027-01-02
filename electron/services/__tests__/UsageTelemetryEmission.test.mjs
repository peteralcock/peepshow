// electron/services/__tests__/UsageTelemetryEmission.test.mjs
//
// SEPARATE FILE ON PURPOSE. The emitter reaches DatabaseManager through the
// esbuild bundle inlined into usageInstrumentation.js, which holds its OWN
// singleton — a different object from the one `require(DBM_PATH)` hands back,
// even though both open the same SQLite file. Sharing a process with
// UsageOutbox.test.mjs meant those earlier describes closed their database and
// deleted its directory while the inlined singleton kept pointing at it, and
// every assertion here read zero rows. node:test isolates FILES, not describes,
// so a file is the unit that buys a clean singleton.

import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(__dirname, '../../..');
const DBM_PATH = path.join(REPO, 'dist-electron/electron/db/DatabaseManager.js');
const HAVE_BUILD = fs.existsSync(DBM_PATH);

const INSTR = path.join(REPO, 'dist-electron/electron/services/usageInstrumentation.js');

// ONE fixture for the whole file. The DatabaseManager inlined into
// usageInstrumentation.js resolves its userData path once per process, so a
// second describe that mints its own tmpdir would leave the emitter writing to
// the first one — which is exactly how this file read zero rows before.
let TDIR; let TDB;
before(() => {
    if (!HAVE_BUILD) return;
    TDIR = fs.mkdtempSync(path.join(os.tmpdir(), 'natively-turntel-test-'));
    process.env.NATIVELY_TEST_USERDATA = TDIR;
    delete process.env.NATIVELY_USAGE_OUTBOX_ENABLED;
    const { DatabaseManager } = require(DBM_PATH);
    DatabaseManager.instance = null;
    TDB = DatabaseManager.getInstance();
});
after(() => {
    try { TDB?.close?.(); } catch { /* ignore */ }
    try { fs.rmSync(TDIR, { recursive: true, force: true }); } catch { /* ignore */ }
});

/** Every payload queued since the last call, oldest first. */
function emitted() {
    const rows = TDB.claimUsageOutboxBatch(1000, Date.now() + 10 ** 12);
    if (rows.length) TDB.dropUsageEvents(rows.map((r) => r.event_id));
    return rows.map((r) => r.payload);
}

// Upstream writes a row per answer, and per start and stop of the app, into a
// ledger in the local database and uploads it from there. Peepshow uploads
// nothing (UsageOutbox.isEnabled), so nothing may be written either: the rows
// would only pile up, with the time and kind of everything that was asked.
describe('the usage ledger stays empty', { skip: HAVE_BUILD ? false : 'run `npm run build:electron` first' }, () => {
    /** A trace shaped like the one the V3 orchestrator hands to recordTurnMetrics. */
    function trace(over = {}) {
        return {
            requestId: 'v3-what-to-answer-1756300000000',
            status: 'COMPLETED',
            retrievalAttempts: [
                { attempt: 1, candidateCount: 12, admittedAfterScopeFilter: 5 },
                { attempt: 2, candidateCount: 3, admittedAfterScopeFilter: 2 },
            ],
            acceptedEvidence: [
                { evidenceId: 'e1', sourceType: 'RESUME', contentLength: 400 },
                { evidenceId: 'e2', sourceType: 'RESUME', contentLength: 200 },
                { evidenceId: 'e3', sourceType: 'JOB_DESCRIPTION', contentLength: 90 },
            ],
            providerAttempts: [{ provider: 'gemini', model: 'gemini-3.1-flash-lite', ok: true }],
            latency: {
                questionResolutionMs: 6, classificationMs: 90, retrievalMs: 210,
                evidenceEvaluationMs: 12, rerankingMs: 0, promptCompositionMs: 0,
                providerTtfbMs: 0, totalMs: 1180,
            },
            ...over,
        };
    }

    test('an answer leaves nothing in it, however it ended', () => {
        const { recordTurnTelemetry } = require(INSTR);
        for (const over of [{}, { status: 'SUPERSEDED' }, { status: 'FAILED' }]) recordTurnTelemetry(trace(over));
        assert.deepEqual(emitted(), []);
    });

    test('the start and the stop of the app leave nothing in it', () => {
        const { recordAppStarted, recordAppShutdown } = require(INSTR);
        recordAppStarted();
        recordAppShutdown();
        assert.deepEqual(emitted(), []);
    });

    test('a malformed trace emits nothing and never throws', () => {
        emitted();
        const { recordTurnTelemetry } = require(INSTR);
        for (const bad of [null, undefined, 'a string', 42, {}]) {
            assert.doesNotThrow(() => recordTurnTelemetry(bad));
        }
        assert.deepEqual(emitted(), []);
    });
});
