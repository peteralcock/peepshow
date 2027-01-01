// Retain a local install identifier for existing local callers. Never send an install ping.
import { app } from 'electron';
import fs from 'fs';
import path from 'path';
import { v4 as uuidv4 } from 'uuid';

const INSTALL_ID_PATH = path.join(app.getPath('userData'), 'install_id.txt');

export function getOrCreateInstallId(): string {
    try {
        // Check if install ID already exists
        if (fs.existsSync(INSTALL_ID_PATH)) {
            const existingId = fs.readFileSync(INSTALL_ID_PATH, 'utf-8').trim();
            if (existingId && existingId.length > 0) {
                return existingId;
            }
        }

        // Generate new UUID
        const newId = uuidv4();
        fs.writeFileSync(INSTALL_ID_PATH, newId, 'utf-8');
        console.log('[InstallPingManager] Generated new install ID');
        return newId;
    } catch (error) {
        console.error('[InstallPingManager] Error managing install ID:', error);
        // Return a temporary ID if we can't persist (ping may repeat, but that's fine)
        return uuidv4();
    }
}

export async function sendAnonymousInstallPing(): Promise<void> { /* disabled */ }
