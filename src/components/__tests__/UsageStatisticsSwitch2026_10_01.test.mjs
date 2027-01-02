// The Usage statistics row in Settings › General › Advanced. In the official app
// it is a switch over every report the app makes about itself. Peepshow makes
// none, and the row says so (PeepshowScreens2027_01_02.test.mjs runs the page).
// This file pins where the row stands, and that the bridge keeps both calls:
// the handlers still answer them (FunnelIpc2026_10_01.test.mjs).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const read = (p) => readFileSync(resolve(here, p), 'utf8');
const overlay = read('../SettingsOverlay.tsx');
const row = overlay.slice(overlay.indexOf('{/* Usage statistics */}'), overlay.indexOf('{/* Debug Logging */}'));

test('the row sits directly above Debug logging, inside the advanced section', () => {
  assert.ok(row.length > 0, 'the Usage statistics row must come before the Debug Logging row');
  assert.ok(overlay.indexOf('<Disclosure open={showAdvancedSettings}') < overlay.indexOf('{/* Usage statistics */}'));
  assert.ok(row.includes(`{t('Usage statistics')}`));
});

test('the bridge and its types name both calls', () => {
  const preload = read('../../../electron/preload.ts');
  assert.ok(preload.includes("getUsageStatistics: () => ipcRenderer.invoke('get-usage-statistics'),"));
  assert.ok(preload.includes("setUsageStatistics: (enabled: boolean) => ipcRenderer.invoke('set-usage-statistics', enabled),"));
  const types = read('../../types/electron.d.ts');
  assert.ok(types.includes('getUsageStatistics: () => Promise<boolean>;'));
  assert.ok(types.includes('setUsageStatistics: (enabled: boolean) => Promise<{ success: boolean; error?: string }>;'));
});
