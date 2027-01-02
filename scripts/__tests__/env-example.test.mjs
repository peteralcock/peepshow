// Copying .env.example to .env, as its first lines ask, may set no key and overrule nothing
// that is chosen in Settings (2027-01-02).
//
//   - Its example keys counted as real ones: the app asked Google first, with
//     "your_gemini_api_key_here", and Settings does not show a key that comes from here.
//   - It set the memory server's address, which then won over the one in Settings.
//   - It asked for speech keys and a default model that nothing reads.
//   - It turned Ollama on, so that the app put another installed model in place of the one
//     chosen in Settings when that one had been removed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const template = fs.readFileSync(path.join(root, '.env.example'), 'utf8');

test('the template sets nothing', () => {
  assert.deepEqual(Object.entries(parseEnv(template)).filter(([, value]) => value), []);
});

test('the app reads every variable the template names', () => {
  const sources = fs.readdirSync(path.join(root, 'electron'), { recursive: true })
    .filter((file) => /\.(ts|cjs)$/.test(file) && !file.includes('__tests__') && !/\.test\./.test(file))
    .map((file) => fs.readFileSync(path.join(root, 'electron', file), 'utf8')).join('\n');
  const names = [...template.matchAll(/^(?:# )?([A-Z][A-Z0-9_]+)=/gm)].map((match) => match[1]);
  assert.ok(names.length > 5, String(names));
  assert.deepEqual(names.filter((name) => !new RegExp(`(?:env\\.|')${name}\\b`).test(sources)), []);
});

test('the documents the template points to exist', () => {
  for (const [file] of template.matchAll(/docs\/[\w./-]+\.md/g)) assert.ok(fs.existsSync(path.join(root, file)), file);
});
