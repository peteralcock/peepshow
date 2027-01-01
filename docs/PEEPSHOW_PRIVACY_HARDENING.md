# Peepshow privacy hardening

This fork is local-first. It does not start the upstream trial, send automatic install pings, funnel events, Google Analytics, raw desktop telemetry, usage audit batches, identity/evidence reports or training transcript uploads. Upstream update checks, downloads and installation are disabled; install an audited release manually. Existing local files are not erased except the retired desktop telemetry outbox. Local diagnostics, meeting notes and exports remain local. Existing license checks are not bypassed; functionality that requires an upstream hosted entitlement or service may be unavailable.

## Approving a provider

Local Ollama and the loopback browser companion work without an outbound exception. To use a remote AI provider, configure the provider and API key in Settings, and set `PEEPSHOW_ALLOWED_ORIGINS` in the application process environment before launch. For example, for an OpenAI-only setup:

```bash
PEEPSHOW_ALLOWED_ORIGINS=https://api.openai.com npm run app:dev
```

For packaged macOS apps, launch the executable from a terminal with that environment variable. Separate exact HTTPS origins with commas (include ports when nonstandard). WebSocket origins are normalized to HTTPS for approval. No wildcard or path allowlist entries. Remote plaintext HTTP is rejected. Upstream vendor and known analytics hosts cannot be opted back in. For a user-operated hosted API, set NATIVELY_API_URL as well and approve its exact HTTPS origin. Never add a provider you do not trust. External OAuth, cloud models, downloads and cloud integrations may need additional explicit origins; the default intentionally refuses them. HTTP redirects in Node fetch must be handled manually, so some model downloads or integrations may require adaptation.

## Verification

Run `npm run test:privacy` (or `node --test electron/security/outboundPolicy.test.cjs`) for the standalone policy regression tests. The guard is installed at launch and main entry, covers Node global fetch, HTTP(S) request/get, and Chromium session requests including redirects. It blocks known upstream and tracking links opened via Electron shell. It is not an operating-system firewall: independent worker/utility processes, native networking, subprocesses (including external AI CLIs), direct sockets, an external browser and any code that replaces the guards need separate OS egress controls. Use an isolated profile and network monitoring before processing sensitive meetings. The browser companion's local bridge remains available. The inherited premium and API submodules are not modified or audited by this change.
