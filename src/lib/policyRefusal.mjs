// What the app's own network policy said when it refused a request
// (electron/security/outboundPolicy.cjs), found again in what a library made
// of the error. Its sentence names the origin and the setting that approves
// it, so it is shown as it stands: nothing a screen says instead is as useful,
// and "check your connection" is wrong. Used by main and by the windows.

/** Every refusal begins like this, and ends in one of these. */
const SENTENCE = /Peepshow's network policy blocked .+?(?: restart Peepshow\.| can be approved\.| always refused\.| without credentials\.| in its URL\.| on another computer\.| installed on this computer\.)/s;

/** The policy's sentence in an error, its causes, or a text that repeats it; or null. */
export function policyRefusal(error) {
  for (let e = error, depth = 0; e && depth < 6; e = e.cause, depth++) {
    const said = SENTENCE.exec(typeof e === 'string' ? e : String(e.message ?? ''));
    if (said) return said[0];
  }
  return null;
}
