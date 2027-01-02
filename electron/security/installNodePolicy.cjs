'use strict';
// The Node half of the outbound policy, for the thread or process that loads
// it. It needs no Electron: each thread and each process has its own copy of
// every Node module and its own fetch, so each has to load this file first.
// Threads are made to here. Utility processes start in utilityGuard.cjs.
const fs = require('node:fs');
const path = require('node:path');
const { createOutboundPolicy, guardNodeRequests, guardDispatcher, guardedFetch } = require('./outboundPolicy.cjs');
const { guardSockets, guardResolver, guardDatagrams } = require('./socketGuard.cjs');
const marker = Symbol.for('peepshow.outboundPolicy.v1');

/**
 * Where a file of this folder stands at runtime: beside this one, or under
 * security/ when the build has put this one into main.js. Without it a thread
 * would start unguarded, so its absence ends the start.
 */
function securityFile(name) {
  const places = [path.join(__dirname, name), path.join(__dirname, name.replace(/\.js$/, '.cjs')), path.join(__dirname, 'security', name)];
  const file = places.find(place => fs.existsSync(place));
  if (!file) throw new Error('Peepshow is missing ' + name + ', which keeps its workers from the network. Reinstall or rebuild it.');
  return file;
}

function guardThreads(workerThreads) {
  const preload = ['--require', securityFile('installNodePolicy.js')];
  workerThreads.Worker = class Worker extends workerThreads.Worker {
    constructor(script, options) { super(script, { ...options, execArgv: [...preload, ...(options?.execArgv ?? [])] }); }
  };
}

if (!globalThis[marker]) {
  const policy = createOutboundPolicy(process.env.PEEPSHOW_ALLOWED_ORIGINS, process.env);
  const dns = require('node:dns');
  guardSockets(policy, require('node:net'), dns);
  guardResolver(policy, dns);
  guardDatagrams(require('node:dgram'), dns);
  guardNodeRequests(policy, require('node:http'), require('node:https'));
  guardThreads(require('node:worker_threads'));
  require('node:module').syncBuiltinESMExports();
  guardDispatcher(policy);
  if (typeof globalThis.fetch === 'function') globalThis.fetch = guardedFetch(policy, globalThis.fetch);
  Object.defineProperty(globalThis, marker, { value: policy });
}
module.exports = { policy: globalThis[marker], securityFile };
