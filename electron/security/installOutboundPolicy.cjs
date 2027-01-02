'use strict';
// This side effect loads before main.js/SDKs, including cached main bundles.
const fs = require('node:fs');
const path = require('node:path');
const { parseEnv } = require('node:util');
const electron = require('electron');
const { isBlockedHost, allowChromiumUrl, chromiumResolverRules } = require('./outboundPolicy.cjs');
const marker = Symbol.for('peepshow.outboundPolicy.electron.v1');
if (!globalThis[marker]) {
  Object.defineProperty(globalThis, marker, { value: true });
  // Run from source, the approvals may stand in .env with the API keys.
  // main.ts loads that file, but only after the policy has been made.
  if (!electron.app.isPackaged && process.env.PEEPSHOW_ALLOWED_ORIGINS === undefined) {
    try {
      // Without the byte order mark that Windows editors put before the first name.
      const { PEEPSHOW_ALLOWED_ORIGINS } = parseEnv(fs.readFileSync(path.resolve('.env'), 'utf8').replace(/^\uFEFF/, ''));
      if (PEEPSHOW_ALLOWED_ORIGINS) process.env.PEEPSHOW_ALLOWED_ORIGINS = PEEPSHOW_ALLOWED_ORIGINS;
    } catch { /* no .env */ }
  }
  const { policy, securityFile } = require('./installNodePolicy.cjs');

  // Utility processes: extensions and the local models.
  const { utilityProcess } = electron;
  const { fork } = utilityProcess;
  const guard = securityFile('utilityGuard.js');
  utilityProcess.fork = function (script, args, options) {
    const given = Array.isArray(args) ? args : [];
    return Reflect.apply(fork, utilityProcess, [guard, [path.resolve(script), ...given], Array.isArray(args) ? options : args ?? options]);
  };

  // Chromium: every name it may resolve, then every request it makes, and no
  // WebRTC traffic that goes around both. No proxy either: Chromium hands one
  // the names that it may not resolve itself.
  electron.app.commandLine.appendSwitch('host-resolver-rules', chromiumResolverRules(policy));
  electron.app.commandLine.appendSwitch('no-proxy-server');
  electron.app.on('web-contents-created', (_event, contents) => contents.setWebRTCIPHandlingPolicy('disable_non_proxied_udp'));
  const installed = new WeakSet();
  function protectSession(session) {
    if (!session || installed.has(session)) return;
    session.webRequest.onBeforeRequest((details, callback) => {
      callback({ cancel: !allowChromiumUrl(policy, details.url, electron.app.getAppPath()) });
    });
    installed.add(session);
  }
  electron.app.on('session-created', protectSession);
  // The default session can already exist when ready fires.
  const protectDefault = () => protectSession(electron.session.defaultSession);
  if (electron.app.isReady()) protectDefault();
  else electron.app.once('ready', protectDefault);

  // Do not open upstream or tracking URLs in the user's external browser.
  // Other explicit links and OS mailto handlers retain their original behavior.
  const openExternal = electron.shell.openExternal;
  electron.shell.openExternal = async function (target, ...args) {
    if (isBlockedHost(new URL(target))) throw policy.refusal(target);
    return Reflect.apply(openExternal, this, [target, ...args]);
  };
}
