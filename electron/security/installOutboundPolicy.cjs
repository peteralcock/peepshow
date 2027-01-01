'use strict';
// This side effect loads before main.js/SDKs, including cached main bundles.
const { createOutboundPolicy, isBlockedHost, guardNodeRequests, guardedFetch, allowChromiumUrl } = require('./outboundPolicy.cjs');
const marker = Symbol.for('peepshow.outboundPolicy.v1');
if (!globalThis[marker]) {
  const policy = createOutboundPolicy(process.env.PEEPSHOW_ALLOWED_ORIGINS);
  const http = require('node:http');
  const https = require('node:https');
  guardNodeRequests(policy, http, https);
  require('node:module').syncBuiltinESMExports();
  if (typeof globalThis.fetch === 'function') globalThis.fetch = guardedFetch(policy, globalThis.fetch);
  const electron = require('electron');
  const installed = new WeakSet();
  function protectSession(session) {
    if (!session || installed.has(session)) return;
    session.webRequest.onBeforeRequest((details, callback) => {
      callback({ cancel: !allowChromiumUrl(policy, details.url) });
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
    try {
      const url = new URL(target);
      if (isBlockedHost(url)) throw new Error('Blocked upstream link');
    } catch { throw new Error('Peepshow refused an upstream or invalid external URL'); }
    return Reflect.apply(openExternal, this, [target, ...args]);
  };
  Object.defineProperty(globalThis, marker, { value: true });
}
