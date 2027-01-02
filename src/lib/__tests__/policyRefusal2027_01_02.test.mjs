// The app's own network policy refuses whatever was not approved
// (electron/security/). Its sentence names the origin and the setting, the two
// things a person needs, and no screen showed it: they read about their
// connection, their key or an overloaded provider. This finds the sentence
// again in what a library made of the error.
//
// The sentences come from the real policy, so a changed wording fails here.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { policyRefusal } from '../policyRefusal.mjs';
import { categorizeSttError, sttConnectionCause } from '../sttErrorMapper.ts';
import { chatFailureFromError, isProviderFailureSentence } from '../chatFailure.mjs';
import { directAssistNoticeView } from '../directAssistFailure.mjs';

const { createOutboundPolicy } = createRequire(import.meta.url)('../../../electron/security/outboundPolicy.cjs');
const policy = createOutboundPolicy();
const refused = policy.refusal('https://api.openai.com/v1/audio?key=hunter2');
const OTHERS = ['http://192.168.1.10:1234', 'https://api.natively.software', 'https://user:hunter2@api.openai.com'].map((url) => policy.refusal(url).message);

test('the sentence is found in the error, in its causes and in a text that repeats it', () => {
  const { message } = refused;
  assert.match(message, /https:\/\/api\.openai\.com\./);
  for (const given of [
    refused,
    message,
    new TypeError('fetch failed', { cause: refused }),
    Object.assign(new Error('Connection error.'), { cause: new TypeError('fetch failed', { cause: refused }) }),
    `Deepgram: ${message} (PEEPSHOW_EGRESS_BLOCKED)`,
    `STT provider failed (5 consecutive errors): ${message}`,
    { message: `Could not connect. ${message}\nTry again.` },
  ]) assert.equal(policyRefusal(given), message);
  for (const other of OTHERS) assert.equal(policyRefusal(`${other} (PEEPSHOW_EGRESS_BLOCKED)`), other);
});

test('anything else is not a refusal', () => {
  const circle = new Error('a'); circle.cause = circle;
  for (const given of [null, undefined, '', 'fetch failed', new Error('ENOTFOUND api.openai.com'), {}, 7, circle]) assert.equal(policyRefusal(given), null);
});

test('the overlay shows a refusal in the policy\'s own words, not as a fault of the provider or the network', () => {
  for (const message of [refused.message, ...OTHERS]) {
    const shown = categorizeSttError(`${message} (PEEPSHOW_EGRESS_BLOCKED)`);
    assert.deepEqual(shown, { title: 'Blocked by the Network Policy', body: message, category: 'blocked' });
    assert.equal(sttConnectionCause([message]), null, 'no advice about firewalls or antivirus');
  }
});

test('a chat answer that was refused says what to approve, with the provider named when it is known', () => {
  const named = chatFailureFromError(refused, { provider: 'OpenAI' });
  const notice = directAssistNoticeView({ failure: named, ended: true });
  assert.deepEqual([notice.headline, notice.detail], ["OpenAI couldn't be reached", refused.message]);

  const thrown = `Error: Error invoking remote method 'generate-clarify': Error: ${refused.message}`;
  assert.deepEqual(chatFailureFromError(thrown), { code: 'CHAT_ERROR', message: refused.message });
  assert.equal(isProviderFailureSentence(refused.message), true, 'the engine sends it as the answer: it is said once');
});
