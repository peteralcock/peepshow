# Peepshow privacy hardening

Peepshow is an unofficial fork. This project is based on Natively, originally developed by Natively AI Private Limited. The app still shows the name Natively.

Its rule: **the app connects to no other computer until you approve that address.** This page says how to run it, how to approve an address, what the rule covers, and what it does not.

## What is turned off

- Everything the official app reports to its maker: usage statistics, install pings, purchase and trial events, diagnostics, error reports, hardware and licence identity, Google Analytics, and transcripts for training. Their switches are gone or stay off.
- What runs on the maker's servers: the free trial, the hosted Natively API, sharing a meeting by link, reviews. These addresses, and those of known analytics services, are refused even when you approve them.
- Updates. An official update would replace Peepshow with the official app. For a newer version, pull this repository and build it again.
- Downloads you did not ask for, such as Chromium's spelling dictionaries or an embedding model for Ollama.

Licence checks are unchanged. What needs Natively Pro still needs it, and the connectors (Slack, Notion, CRM and others) are not in a build made from this repository.

## Running it

From the project folder, on macOS and Windows alike:

```bash
npm install
```

```bash
npm run build:native
```

```bash
npm run build
```

```bash
npm run electron:build
```

Use these for real meetings. `npm start` is for development: it loads the windows from a local server and turns off part of Chromium's web security.

`npm install` itself needs the network: packages from npm, Electron and its headers, and the bundled models from Hugging Face.

`npm run dist` refuses to make an installer here: the private `premium/` folder and the official calendar secret are not in this repository. [LICENSE](../LICENSE) section 5 does not allow offering the fork to others as a desktop product.

## Approving an address

Local Ollama, other servers on this computer and the browser companion work without approval. For anything else, set up the provider in Settings and name its address in `PEEPSHOW_ALLOWED_ORIGINS`, separated by commas. The simplest place is the file `.env` in the project folder:

```env
PEEPSHOW_ALLOWED_ORIGINS=https://api.openai.com,https://api.deepgram.com
```

Or for one start, on macOS:

```bash
PEEPSHOW_ALLOWED_ORIGINS=https://api.openai.com npm run electron:build
```

and in PowerShell on Windows:

```powershell
$env:PEEPSHOW_ALLOWED_ORIGINS = "https://api.openai.com"; npm run electron:build
```

A variable that is already set wins over `.env`. Restart the app after a change. A packaged app does not read `.env`: it needs the variable from the system. On Windows that is a user environment variable. On macOS, an app opened from the Finder or the Dock sees only what `launchctl setenv` has set.

Rules for an entry:

- An exact `https://` origin, with the port when it is not 443. No path, no wildcard, no user name.
- A server without https on another computer cannot be approved, also on your own network.
- An entry that breaks a rule is ignored. The log says which one, by its position.

When something is refused, the app says so and names the address to approve. Approve only what you trust: a provider receives what the app sends it, which can be audio, transcripts, screenshots and documents.

| What you use | Addresses to approve |
| :-- | :-- |
| OpenAI (answers, speech, embeddings) | `https://api.openai.com` |
| Claude | `https://api.anthropic.com` |
| Gemini | `https://generativelanguage.googleapis.com` |
| Groq (answers, speech) | `https://api.groq.com` |
| DeepSeek | `https://api.deepseek.com` |
| NVIDIA NIM | `https://integrate.api.nvidia.com`, and for speech `https://grpc.nvcf.nvidia.com` |
| OpenRouter, OpenCode, AgentRouter, Fluxion | `https://openrouter.ai`, `https://opencode.ai`, `https://agentrouter.org`, `https://fluxionai.world` |
| Codex with a ChatGPT plan | `https://auth.openai.com`, `https://chatgpt.com` |
| Antigravity | `https://oauth2.googleapis.com`, `https://www.googleapis.com`, `https://cloudcode-pa.googleapis.com`, `https://daily-cloudcode-pa.googleapis.com` |
| Voyage, Jina (search in documents) | `https://api.voyageai.com`, `https://api.jina.ai` |
| Deepgram, ElevenLabs, Soniox, Qwen (speech) | `https://api.deepgram.com`, `https://api.elevenlabs.io`, `https://stt-rt.soniox.com`, `https://dashscope.aliyuncs.com` |
| Google Speech-to-Text | `https://speech.googleapis.com` |
| Azure, IBM Watson (speech) | `https://REGION.stt.speech.microsoft.com`, `https://api.REGION.speech-to-text.watson.cloud.ibm.com` |
| A server of your own | its own `https://` origin |
| A calendar by link | the origin of the link, for Google `https://calendar.google.com` |
| Google Calendar sign-in, with a client of your own | `https://oauth2.googleapis.com`, `https://www.googleapis.com` |
| Outlook sign-in, with a client of your own | `https://login.microsoftonline.com`, `https://graph.microsoft.com` |
| Local speech and search models | `https://huggingface.co`, and the storage address it redirects to, which the refusal names |
| Extensions | `https://github.com`, `https://raw.githubusercontent.com`, and the storage address the refusal names |

## What the rule covers

- The main process, its worker threads, and the utility processes that run extensions and local models: every connection, name lookup and UDP socket that goes through Node, whichever library opens it. Each step of a redirect is judged again.
- The windows: every request, every name Chromium resolves, WebRTC, and files on another computer (Windows signs in to those by itself).
- Links: an address of the maker or of an analytics service does not open in your browser either. Other links open there when you click them, and your browser is not under this rule.
- Proxies: what is asked of a proxy is judged by its destination, as without one. Only part of the app uses one. Downloads of local models use `HTTPS_PROXY`, `HTTP_PROXY` or a fixed proxy of the system, and some provider requests use those variables. The rest connects directly, and the windows use no proxy. A proxy set by a PAC script or found automatically is not used: name it in `HTTPS_PROXY`.

## What it does not cover

It is a rule inside the app, not a firewall. For a real barrier, add one from the operating system. Outside the rule are:

- **Programs of their own.** Ollama, the Hindsight memory server, and the code that "Verify coding answers" runs (off unless you turn it on) can all use the network. The memory server gets the keys of approved providers only, and downloads models of its own.
- **Native code**: the audio module, the Swift helpers on macOS, and ONNX Runtime, which may record usage events through Windows itself.
- **Code that goes around Node on purpose**: reverse lookups, a name server set by hand, or a UDP socket made without Node's usual function. Nothing in the app's own code does this today.

## Good to know

- **Ollama has cloud models.** Ollama answers for them on this computer's address and passes your text on to its servers. Peepshow never lists or asks one. To turn them off in Ollama itself, set `OLLAMA_NO_CLOUD=1` for it, or put `{"disable_ollama_cloud": true}` in `~/.ollama/server.json`. An Ollama that Peepshow starts has them off.
- **A local model works alone.** While Ollama, or a server of your own on this computer or your network, is the Active Model, it also writes the notes and titles, and no cloud provider steps in when it fails or cannot read a screenshot, even one whose key you stored and whose address you approved. For notes by a cloud model, make that the Active Model. Two things you can set apart from it still count: a Background Model, and the reranker for a mode's files. Saving an OpenRouter or Jina key turns that provider's reranker on; **Settings > Retrieval** turns it back to Local.
- **Search in your meetings stays here** until you choose a hosted model in **Settings > Retrieval**. That provider is then sent the text of every stored meeting, even while it is switched off in AI Providers. Switching **Cloud embeddings** off stops it.
- **Speech can move to another provider.** When one fails in a meeting, or a dictation cannot be transcribed, the app may use another provider whose key you stored, if you approved its address. A provider that the rule refuses is never replaced silently. Remove the keys you do not want used.
- **Local models and `HF_TOKEN`.** If `HF_TOKEN` or `HF_ACCESS_TOKEN` is set in the environment, a download from Hugging Face carries it.
- **The profile folder is the official app's** (`natively` in the system's folder for application data). If that app is installed too, both share settings, keys and meetings, and it still reports what it always did. Of what it had not sent yet, Peepshow deletes the waiting files at its start, but not the counters in the database.
- **Pages you shared with the official app stay online.** Peepshow cannot take them down. Stop sharing in the official app first.
- **A deleted meeting is overwritten** in the database, and the copies of its notes in `backups` go with it. Until you quit, the last changes can still stand in the file `natively.db-wal` beside it. The first time you quit this version, it writes the whole database anew once; that takes a moment and, until it is done, as much free disk space again. Backups made by the system are out of its reach.
- **With "Do not save meetings" on**, nothing of a meeting is put into the search index either, so questions during it find words, not meanings.
- **Records on this computer.** `logs/telemetry.jsonl` in the profile folder holds what the app did and which errors it met, without texts. `natively_debug.log` in your Documents folder is the detailed log of the last start: look through it before you give it to anyone. Neither is sent.

## Checking it

The tests of the rule, in Node alone:

```bash
npm run test:privacy
```

The same in Electron, then a check that real windows, workers and utility processes reach nothing (on Linux it needs a display, for example `xvfb-run -a`):

```bash
npm run test:privacy:electron
```

Both talk to servers on this computer only.
