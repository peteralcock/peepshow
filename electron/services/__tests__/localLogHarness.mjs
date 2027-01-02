// The events the app records, read from the log on this computer: the only
// place they go in Peepshow (TelemetryService.ts). The tests that used to
// listen to the relay to Natively's server listen here instead.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/**
 * Points `service` at a log of its own and returns its events as an array that
 * is always up to date: an event is in the file when track() returns, and every
 * look at the array reads what the file got since the last one.
 */
export function recordedBy(service, { enabled = true } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'local-log-'));
  process.on('exit', () => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'telemetry.jsonl');
  service.configure({ enabled, localEnabled: true, logFilePath: file, sinks: [{ name: 'local-jsonl', enabled: true }] });
  let seen = 0;
  return new Proxy([], {
    get(events, key, all) {
      const text = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
      for (const line of text.slice(seen).split('\n')) if (line) events.push(JSON.parse(line));
      seen = text.length;
      return Reflect.get(events, key, all);
    },
  });
}
