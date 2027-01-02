/**
 * The policy's own sentence in an error, its causes or a text, or null.
 * src/lib/policyRefusal.mjs, which the windows use too. Required where it is
 * used, not imported: see the same note in electron/llm/diagramPromptSignals.ts.
 */
export function policyRefusal(error: unknown): string | null {
  return (require('../../src/lib/policyRefusal.mjs') as typeof import('../../src/lib/policyRefusal.mjs')).policyRefusal(error);
}

/**
 * Why the policy refuses `url`, or null. For a client that does not say why it
 * failed: the built-in WebSocket and gRPC report a refusal as any other lost
 * connection.
 */
export function outboundRefusal(url: string): Error | null {
  const policy = (globalThis as any)[Symbol.for('peepshow.outboundPolicy.v1')];
  return policy?.refusal(url) ?? null;
}
