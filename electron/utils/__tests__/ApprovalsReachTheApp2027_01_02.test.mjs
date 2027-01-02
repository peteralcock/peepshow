// PEEPSHOW_ALLOWED_ORIGINS: what the user wrote is read, and what is ignored is said where
// they can find it (2027-01-02).
//
//   - An entry with a mistake is ignored. The app said so in the terminal only: the policy
//     is made before main.js sends the console to natively_debug.log, and an app opened from
//     Finder or Explorer has no terminal.
//   - Windows editors save an .env with a byte order mark. With the approvals on its first
//     line they were not found, and nothing said so.
//
// The compiled launcher with a stand-in Electron, and a main.js that only writes its console
// to a file, as the real one does. No platform branch: one run covers macOS and Windows.
//
// Requires: npm run build:electron.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const compiled = fileURLToPath(new URL('../../../dist-electron/electron/', import.meta.url));

/** Starts the app in a folder with this .env; returns what reached the log file. */
function start(t, { env = {}, dotEnv }) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'peepshow approvals '));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  fs.copyFileSync(path.join(compiled, 'launch.js'), path.join(folder, 'launch.js'));
  fs.cpSync(path.join(compiled, 'security'), path.join(folder, 'security'), { recursive: true });
  const electron = path.join(folder, 'node_modules', 'electron');
  fs.mkdirSync(electron, { recursive: true });
  fs.writeFileSync(path.join(electron, 'index.js'), `
    const app = { isPackaged: false, isReady: () => false, on() {}, once() {}, getAppPath: () => __dirname, commandLine: { appendSwitch() {} } };
    module.exports = { app, utilityProcess: { fork() {} }, shell: { async openExternal() {} }, session: {} };`);
  const log = path.join(folder, 'natively_debug.log');
  fs.writeFileSync(path.join(folder, 'main.js'), `
    const fs = require('node:fs');
    for (const level of ['log', 'warn']) console[level] = (...args) => fs.appendFileSync(${JSON.stringify(log)}, args.join(' ') + '\\n');
    console.log('approved: ' + globalThis[Symbol.for('peepshow.outboundPolicy.v1')].allows('https://api.openai.com/v1/models'));`);
  if (dotEnv !== undefined) fs.writeFileSync(path.join(folder, '.env'), dotEnv);
  const { PEEPSHOW_ALLOWED_ORIGINS, NODE_OPTIONS, ...inherited } = process.env;
  const run = spawnSync(process.execPath, [path.join(folder, 'launch.js')], { cwd: folder, env: { ...inherited, ...env }, encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
  return fs.readFileSync(log, 'utf8');
}

test('the log file says which entry is ignored', (t) => {
  assert.match(start(t, { env: { PEEPSHOW_ALLOWED_ORIGINS: 'https://api.openai.com/v1' } }), /\[Privacy\] PEEPSHOW_ALLOWED_ORIGINS entry 1 is ignored/);
  assert.doesNotMatch(start(t, { env: { PEEPSHOW_ALLOWED_ORIGINS: 'https://api.openai.com' } }), /ignored/);
});

test('approvals on the first line of an .env with a byte order mark count', (t) => {
  for (const mark of ['', '\uFEFF']) {
    assert.match(start(t, { dotEnv: `${mark}PEEPSHOW_ALLOWED_ORIGINS=https://api.openai.com\r\nOTHER=1\r\n` }), /approved: true/, JSON.stringify(mark));
  }
});
