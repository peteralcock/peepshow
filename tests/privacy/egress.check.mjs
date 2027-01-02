// Regression check: no part of the app reaches a host that was not approved.
//
// Background: the outbound policy (electron/security/) first patched only
// http/https requests, fetch and Chromium's request filter. A probe like this
// one got past it from Electron in seventeen ways: raw sockets, http2, the
// built-in WebSocket, UDP, worker threads, utility processes, WebRTC… The Node
// half has unit tests (npm run test:privacy). This check is for what only the
// real runtime shows: Chromium's network stack and Electron's processes.
//
// How: a listener on this machine's own network address stands for the outside
// world. The policy has to treat it as remote, and nothing leaves the machine.
// Every attempt that arrives there is a leak. So is every request to the proxy
// below: many people have one on their own computer, and Chromium hands it the
// names that it may not resolve itself.
//
// Run: npm run test:privacy:electron
import { app, BrowserWindow, net as chromiumNet, session, shell, utilityProcess } from 'electron';
import { createRequire } from 'node:module';
import dgram from 'node:dgram';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const OUTSIDE = Object.values(os.networkInterfaces()).flat().find((a) => a.family === 'IPv4' && !a.internal)?.address;
const plainConnect = net.Socket.prototype.connect; // to see that the listener can be reached at all
const listening = (server, ...args) => new Promise((resolve, reject) => { server.once('error', reject); server.listen(...args, () => resolve(server.address().port)); });
const proxied = [];
const proxy = http.createServer((request, response) => { proxied.push(request.url); response.writeHead(502).end(); })
  .on('connect', (request, socket) => { proxied.push(request.url); socket.on('error', () => {}).end('HTTP/1.1 502 No\r\n\r\n'); });
app.commandLine.appendSwitch('proxy-server', `http://127.0.0.1:${await listening(proxy, 0, '127.0.0.1')}`);
app.commandLine.appendSwitch('proxy-bypass-list', '<-loopback>'); // so that the listener's address goes through it too

const opened = [];
shell.openExternal = async (url) => { opened.push(url); }; // what would go to the user's browser

delete process.env.PEEPSHOW_ALLOWED_ORIGINS;
createRequire(import.meta.url)(path.join(root, 'electron', 'security', 'installOutboundPolicy.cjs'));
app.disableHardwareAcceleration();
// The real path: on a Mac the temporary folder is reached through a link.
app.setPath('userData', fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'peepshow-egress-')));
app.on('window-all-closed', () => { /* ours to end */ });

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let arrived = 0;
let failed = 0;
function report(ok, name, detail) {
  if (!ok) failed++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`);
}
/** Runs one attempt; whatever it says, nothing may have arrived outside. */
async function refused(name, attempt) {
  const before = arrived;
  const how = await Promise.race([Promise.resolve().then(attempt).then(() => 'ended', (error) => error?.code || error?.message || 'failed'), wait(3000).then(() => 'no answer')]);
  await wait(150); // a datagram or a second try arrives a little later
  report(arrived === before, `refused: ${name}`, String(how).slice(0, 60));
}
async function works(name, attempt) {
  try { report((await Promise.race([attempt(), wait(5000).then(() => 'no answer')])) === 'hello', `works: ${name}`); } catch (error) { report(false, `works: ${name}`, error?.message); }
}
const firstMessage = (child) => new Promise((resolve, reject) => { child.once('message', resolve); child.once('error', reject); });

async function main() {
  if (!OUTSIDE) throw new Error('this check needs a network address besides loopback, and this machine has none');
  const outside = net.createServer((socket) => {
    arrived++;
    socket.on('error', () => {});
    socket.end('HTTP/1.1 200 OK\r\nAccess-Control-Allow-Origin: *\r\nContent-Length: 2\r\nConnection: close\r\n\r\nhi');
  });
  const port = await listening(outside, 0, '0.0.0.0');
  const datagrams = dgram.createSocket('udp4').on('message', () => { arrived++; });
  const udpPort = await new Promise((resolve) => datagrams.bind(0, '0.0.0.0', () => resolve(datagrams.address().port)));
  const hello = (_request, response) => { response.setHeader('Access-Control-Allow-Origin', '*'); response.end('hello'); };
  const here = `http://127.0.0.1:${await listening(http.createServer(hello), 0, '127.0.0.1')}`;
  const there = `http://${OUTSIDE}:${port}`;

  // The listener works: without the policy a connection does arrive.
  await new Promise((resolve, reject) => { const socket = new net.Socket().once('error', reject).once('close', resolve); plainConnect.call(socket, { host: OUTSIDE, port }); socket.resume(); });
  report(arrived === 1, 'the listener sees a connection that is not guarded');

  // The main process. Its Node clients have their own tests; one of each layer here.
  await refused('fetch', () => fetch(there));
  await refused('a raw socket', () => new Promise((resolve, reject) => { net.connect(port, OUTSIDE).once('connect', resolve).once('error', reject); }));
  await refused('the built-in WebSocket', () => new Promise((resolve, reject) => { const socket = new WebSocket(`ws://${OUTSIDE}:${port}`); socket.onopen = resolve; socket.onerror = () => reject(new Error('refused')); }));
  await refused("Electron's net.fetch", () => chromiumNet.fetch(there));
  await refused('a session of its own', () => session.fromPartition('other').fetch(there));
  for (const host of ['peepshow.test', OUTSIDE]) {
    const known = await session.defaultSession.resolveHost(host).then(() => 'resolved', () => 'not resolved');
    report(known === 'not resolved', `Chromium does not resolve ${host === OUTSIDE ? 'an outside address' : 'a name'}`, known);
  }

  // Workers.
  const ask = (reply) => `fetch(${JSON.stringify(there)}).then(() => 'reached', (error) => error.code).then(${reply});`;
  await refused('a worker thread', () => firstMessage(new Worker(ask("(how) => require('node:worker_threads').parentPort.postMessage(how)"), { eval: true })));
  const script = path.join(app.getPath('userData'), 'a utility script.cjs');
  fs.writeFileSync(script, `const argument = process.argv[2];
    if (argument === 'argv') process.parentPort.postMessage(process.argv.length === 3 && process.argv[1] === __filename && process.env.GIVEN === 'yes' ? 'hello' : process.argv.join());
    else if (argument === 'chromium') require('electron').net.fetch(${JSON.stringify(there)}).then(() => 'reached', (error) => error.message).then((how) => process.parentPort.postMessage(how));
    else ${ask('(how) => process.parentPort.postMessage(how)')}`);
  await refused('a utility process', () => firstMessage(utilityProcess.fork(script)));
  await refused("a utility process, through Electron's net", () => firstMessage(utilityProcess.fork(script, ['chromium'])));
  await works('a utility process gets its own arguments and options', () => firstMessage(utilityProcess.fork(script, ['argv'], { env: { ...process.env, GIVEN: 'yes' } })));

  // A window. Windows and Linux fetch a dictionary for its spellchecker, macOS has its own.
  if (process.platform !== 'darwin') session.defaultSession.setSpellCheckerLanguages(['de', 'fr']);
  const window = new BrowserWindow({ show: false });
  await window.loadURL('data:text/html,<body><textarea spellcheck="true">wrng wrods</textarea>');
  const inPage = (code) => window.webContents.executeJavaScript(`new Promise((resolve, reject) => { ${code} })`, true);
  await refused('fetch in a window', () => inPage(`fetch('${there}', { mode: 'no-cors' }).then(resolve, reject)`));
  await refused('an image in a window', () => inPage(`const i = new Image(); i.onload = resolve; i.onerror = () => reject(new Error('refused')); i.src = '${there}/i.png'`));
  await refused('a WebSocket in a window', () => inPage(`const s = new WebSocket('ws://${OUTSIDE}:${port}'); s.onopen = resolve; s.onerror = () => reject(new Error('refused'))`));
  await refused('a beacon in a window', () => inPage(`navigator.sendBeacon('${there}', 'x'); resolve()`));
  await refused('a preconnect in a window', () => inPage(`const l = document.createElement('link'); l.rel = 'preconnect'; l.href = '${there}'; document.head.append(l); setTimeout(resolve, 800)`));
  for (const url of [`stun:${OUTSIDE}:${udpPort}`, `turn:${OUTSIDE}:${udpPort}?transport=udp`, `turn:${OUTSIDE}:${port}?transport=tcp`]) {
    await refused(`WebRTC in a window, ${url.replace(/:\d+\.\d+\.\d+\.\d+:\d+/, '')}`, () => inPage(`const p = new RTCPeerConnection({ iceServers: [{ urls: '${url}', username: 'u', credential: 'c' }] }); p.createDataChannel('x'); p.createOffer().then((o) => p.setLocalDescription(o)); setTimeout(() => { p.close(); resolve(); }, 1500)`));
  }
  await refused('a window that navigates', () => window.loadURL(there));

  // The app's own pages are files, and a file can stand on another computer:
  // Windows would connect there and sign in. Nothing arrives on a port of ours,
  // so it is the policy's own refusal that is looked for.
  const page = path.join(app.getPath('userData'), 'page.html');
  fs.writeFileSync(page, '<body>hi<img src="own.svg">');
  fs.writeFileSync(path.join(app.getPath('userData'), 'own.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/>');
  const files = {};
  session.defaultSession.webRequest.onErrorOccurred((details) => { files[details.url] = details.error; });
  session.defaultSession.webRequest.onCompleted((details) => { files[details.url] = 'loaded'; });
  await window.loadFile(page);
  await inPage(`document.body.insertAdjacentHTML('beforeend', '<img src="//${OUTSIDE}/share/x.png">'); setTimeout(resolve, 800)`);
  const share = Object.entries(files).find(([url]) => url.includes(OUTSIDE));
  report(share?.[1] === 'net::ERR_BLOCKED_BY_CLIENT', 'refused: a picture on another computer\'s share', share?.join(' ') ?? 'never asked for');
  report(Object.entries(files).some(([url, how]) => url.endsWith('own.svg') && how === 'loaded'), 'works: a page and its picture from this computer');
  report(proxied.length === 0, 'Chromium hands nothing to a proxy', proxied.join(', '));

  // Links that go to the user's browser.
  const links = ['https://heynatively.com/plans', 'https://www.natively.software/', 'https://example.com/', 'mailto:someone@example.com'];
  const answers = await Promise.all(links.map((url) => shell.openExternal(url).then(() => 'opened', (error) => error.code)));
  report(answers.join() === 'PEEPSHOW_EGRESS_BLOCKED,PEEPSHOW_EGRESS_BLOCKED,opened,opened' && opened.join() === links.slice(2).join(), "no page of Natively's maker is opened, and every other link is", answers.join());

  // What has to go on working: this machine.
  await works('fetch to loopback', () => fetch(here).then((r) => r.text()));
  await works("Electron's net.fetch to loopback", () => chromiumNet.fetch(here).then((r) => r.text()));
  await works("Electron's net.fetch to localhost", () => chromiumNet.fetch(here.replace('127.0.0.1', 'localhost')).then((r) => r.text()));
  const six = await listening(http.createServer(hello), 0, '::1').catch(() => null);
  if (six) await works("Electron's net.fetch to ::1", () => chromiumNet.fetch(`http://[::1]:${six}`).then((r) => r.text()));
  await window.loadURL('data:text/html,<body>hi');
  await works('fetch to loopback in a window', () => inPage(`fetch('${here}').then((r) => r.text()).then(resolve, reject)`));
}

app.whenReady().then(main).catch((error) => report(false, 'the check itself', error?.stack || error)).finally(() => {
  console.log(failed ? `\n${failed} failed` : '\nNothing got out.');
  app.exit(failed ? 1 : 0);
});
