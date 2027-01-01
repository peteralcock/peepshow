// Peepshow disables remote telemetry. Retain API compatibility for callers.
import { app } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { getAppSessionId } from '../UsageOutbox';

export function desktopRelayEnabled(_env: NodeJS.ProcessEnv = process.env): boolean { return false; }
export function launchId(): string { return getAppSessionId(); }
export function startDesktopRelay(): null {
    clearDesktopRelay();
    return null;
}
export function saveDesktopRelaySync(): void {}
export function stopAndSaveDesktopRelaySync(): void {}
export function clearDesktopRelay(): void {
    try { fs.rmSync(path.join(app.getPath('userData'), 'telemetry_outbox.json'), { force: true }); } catch { /* best effort */ }
}
export function reportMainError(kind: 'uncaught_exception' | 'unhandled_rejection', err: unknown): void {
    // Retain local crash handling, but nothing is relayed.
    void kind;
    void err;
}
