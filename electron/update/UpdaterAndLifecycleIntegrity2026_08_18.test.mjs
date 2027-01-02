// F-707 / F-709 / F-710 regression tests (audit/autopilot-2026-08-18).
//
// Three latent integrity defects — none user-visible today, all of which make
// a documented safety property untrue:
//
//  F-707 electron-updater's `channel` setter ends with allowDowngrade = true,
//        so setting channel='latest' disabled the library-side downgrade filter
//        that quitAndInstall's comment says it is belt-and-bracing. The app's
//        hand-rolled isRealUpgrade then becomes load-bearing, not redundant.
//  F-709 Electron fires will-quit AFTER before-quit. before-quit deliberately
//        preserves a specific quit reason; will-quit recorded 'user-quit'
//        unguarded and therefore always won, discarding
//        'updater-quit-install' and its {fromVersion,toVersion} meta.
//  F-710 the unsigned-macOS fallback captured info.filePath specifically to
//        avoid private APIs, then never read it — depending entirely on two
//        undocumented electron-updater internals.
//
// Peepshow does not update itself: an official update would replace it with
// Natively. So there is no channel to set (F-707) and no downloaded file to open
// (F-710), and what these two hold on to is that nothing is checked for,
// downloaded or installed in the first place.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '../..');
const main = fs.readFileSync(path.join(root, 'electron/main.ts'), 'utf8');
const lifecycle = fs.readFileSync(path.join(root, 'electron/utils/lifecycleTracker.ts'), 'utf8');

// The methods of AppState about updates, as main.ts has them.
const updaterMethods = ts.createSourceFile('main.ts', main, ts.ScriptTarget.Latest, true).statements
  .find((n) => ts.isClassDeclaration(n) && n.name?.text === 'AppState').members
  .filter((m) => ts.isMethodDeclaration(m) && /updat|upgrade|version/i.test(m.name.getText()))
  .map((m) => m.getText()).join('\n');
const updaterCode = ts.transpileModule(`class AppState { ${updaterMethods} }`,
  { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;

/**
 * Those methods in a copy that already knows an update and has its file.
 * Whatever they could ask, open or end is a stand-in that notes it in `reached`;
 * `said` is what the windows are told.
 */
function updaterOn(platform, isPackaged) {
  const reached = [];
  const said = [];
  const reach = (what) => async () => { reached.push(what); };
  const autoUpdater = {
    autoDownload: true, autoInstallOnAppQuit: true, allowDowngrade: false, // the library's own defaults
    set channel(_) { this.allowDowngrade = true; }, // and what its setter does (F-707)
    on() {},
    checkForUpdates: reach('check'), checkForUpdatesAndNotify: reach('check'),
    downloadUpdate: reach('download'), quitAndInstall: reach('install'),
  };
  const scope = {
    autoUpdater, path,
    fetch: reach('fetch'),
    ReleaseNotesManager: { getInstance: () => ({ fetchReleaseNotes: reach('ask GitHub') }) },
    shell: { openPath: reach('open the folder'), openExternal: reach('open a page') },
    app: { isPackaged, getVersion: () => '2.8.0', getAppPath: () => root, quit: reach('quit'), exit: reach('quit') },
    process: { platform, env: isPackaged ? {} : { NODE_ENV: 'development' }, resourcesPath: root },
    canAutoInstall: () => isPackaged, isSignedBuild: () => isPackaged,
    fs: { ...fs, existsSync: () => true },
    require: () => ({ reportUpdateCheck() {}, LifecycleTracker: { getInstance: () => ({ setQuitReason() {} }) } }),
    setTimeout: (fn) => fn(), setImmediate: (fn) => fn(), // a check put off for 10 seconds is due at once
  };
  const AppState = new Function(...Object.keys(scope), `${updaterCode}\nreturn AppState;`)(...Object.values(scope));
  const appState = Object.assign(new AppState(), {
    broadcast: (...message) => said.push(message),
    updateAvailable: true, updateDownloadState: 'available',
    downloadedUpdateInfo: { version: '99.0.0', updateFile: path.join(root, 'update.zip') },
  });
  return { appState, autoUpdater, reached, said };
}

for (const platform of ['darwin', 'win32']) {
  test(`F-707 and F-710 on ${platform}: no update is checked for, downloaded or installed, and each button says so`, async () => {
    for (const isPackaged of [true, false]) {
      const { appState, autoUpdater, reached, said } = updaterOn(platform, isPackaged);
      appState.setupAutoUpdater();
      await appState.checkForUpdates();
      await appState.downloadUpdate();
      await appState.quitAndInstallUpdate();
      assert.deepEqual(reached, [], isPackaged ? 'packaged' : 'run from source');
      const { autoDownload, autoInstallOnAppQuit, allowDowngrade } = autoUpdater;
      assert.deepEqual({ autoDownload, autoInstallOnAppQuit, allowDowngrade },
        { autoDownload: false, autoInstallOnAppQuit: false, allowDowngrade: false });
      assert.equal(appState.canAutoUpdate(), false);
      assert.deepEqual(said.map(([channel]) => channel), ['update-error', 'update-error', 'update-error']);
      assert.match(said[0][1], /^Peepshow does not update itself: .*pull the source and build it again\.$/);
      for (const [, sentence] of said) assert.match(sentence, /Peepshow/);
    }
  });
}

test('F-707: main.ts only ever switches electron-updater off', () => {
  const uses = main.match(/\bautoUpdater\.\w+.*/g) ?? [];
  assert.deepEqual(uses.filter((use) => !/^autoUpdater\.\w+ = false\b/.test(use)), [],
    'no channel, no feed, no listener and no check, wherever in the file it is');
});

test('F-709: will-quit does not clobber a more specific quit reason', () => {
  const wq = lifecycle.indexOf("app.on('will-quit'");
  assert.notEqual(wq, -1);
  // Bound to the will-quit handler only — before-quit below carries the same
  // guard, so a wide window would pass vacuously.
  const end = lifecycle.indexOf("app.on('window-all-closed'", wq);
  const body = lifecycle.slice(wq, end === -1 ? wq + 400 : end);
  assert.ok(/if \(!this\.marker\.quitReason\)/.test(body),
    'will-quit fires after before-quit, so it must preserve an existing reason (F-709)');
});
