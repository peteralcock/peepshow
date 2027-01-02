// Peepshow disables remote telemetry. Retain API compatibility for callers.
import { app } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { getAppSessionId } from '../UsageOutbox';
import { mainErrorProps } from './desktopRelayCore.mjs';

export function desktopRelayEnabled(_env: NodeJS.ProcessEnv = process.env): boolean { return false; }
export function launchId(): string { return getAppSessionId(); }
export function startDesktopRelay(): null {
    clearDesktopRelay();
    return null;
}
export function saveDesktopRelaySync(): void {}
export function stopAndSaveDesktopRelaySync(): void {}
/**
 * What an official build left in this profile, waiting to be sent: errors,
 * events with the ids of the install and the device, and the transcripts that
 * its user had agreed to share.
 */
export function clearDesktopRelay(): void {
    for (const name of ['telemetry_outbox.json', 'funnel_queue.json', 'training-outbox']) {
        try { fs.rmSync(path.join(app.getPath('userData'), name), { recursive: true, force: true }); } catch { /* best effort */ }
    }
}
/** Into the log on this computer: which error and where, never its text. Nothing is relayed. */
export function reportMainError(kind: 'uncaught_exception' | 'unhandled_rejection', err: unknown): void {
    try {
        const { telemetryService } = require('./TelemetryService');
        telemetryService.track({ name: 'main_error', status: 'error', properties: mainErrorProps(kind, err) });
    } catch { /* never from a crash handler */ }
}
