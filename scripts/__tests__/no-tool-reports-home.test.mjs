// The commit hook ran react-doctor with its score service on: each commit sent
// what it had scanned to react-doctor's maker. And where it was not installed,
// the hook fetched whatever version was newest and ran it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const read = (file) => fs.readFileSync(new URL(`../../${file}`, import.meta.url), 'utf8');
const commands = [
  ...read('.husky/pre-commit').split('\n').filter((line) => !line.trim().startsWith('#')),
  ...Object.values(JSON.parse(read('package.json')).scripts),
];

test('react-doctor runs as installed, and reports to nobody', () => {
  const runs = commands.filter((line) => /react-doctor(?!")/.test(line) && !/^\s*(if|elif)\b/.test(line));
  assert.equal(runs.length, 2, `the hook and "npm run doctor": ${runs}`);
  for (const run of runs) assert.match(run, /--no-telemetry\b/);
  // A scan of everything asks socket.dev about each package, by name and version.
  // One of staged files (the hook) asks nobody.
  for (const run of runs) assert.match(run, /--staged\b|--no-supply-chain\b/);
});

test('no hook or script runs a version nobody has looked at', () => {
  assert.deepEqual(commands.filter((line) => /@latest\b/.test(line)), []);
});
