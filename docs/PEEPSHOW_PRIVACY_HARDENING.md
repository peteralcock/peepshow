# Peepshow privacy hardening

Peepshow is an unofficial fork. This project is based on Natively, originally developed by Natively AI Private Limited. The app still shows the name Natively.

Its rule: **the app connects to no other computer until you approve that address.** This page says how to run it, how to approve an address, what the rule covers, and what it does not.

## What is turned off

- Everything the official app reports to its maker: usage statistics, install pings, purchase and trial events, diagnostics, error reports, hardware and licence identity, Google Analytics, and transcripts for training. Their switches are gone or stay off.
- What runs on the maker's servers: the free trial, the hosted Natively API, sharing a meeting by link, reviews. These addresses, and those of known analytics services, are refused even when you approve them.
- Updates. An official update would replace Peepshow with the official app. For a newer version, pull this repository and build it again.
- Downloads you did not ask for, such as Chromium's spelling dictionaries or an embedding model for Ollama.

Licence checks are unchanged. Features that need Natively Pro cannot be activated in a build made from this repository, not even with a licence. The connectors (Slack, Notion, CRM and others) are not in it either.

## Running it

You need Node.js 22.13 or later, Git, [Rust](https://rustup.rs), and the tools that compile native modules:

- on Windows, Python 3 and the Visual Studio Build Tools with "Desktop development with C++"
- on a Mac, Xcode from the App Store, opened once. The Command Line Tools alone are not enough. If `npm run build:native` still asks for Xcode, run `sudo xcode-select -s /Applications/Xcode.app`.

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

If PowerShell says that running scripts is disabled, type `npm.cmd` instead of `npm`.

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

In PowerShell it holds until you close the window or run `Remove-Item Env:PEEPSHOW_ALLOWED_ORIGINS`.

A variable that is already set wins over `.env`. Restart the app after a change. A packaged app does not read `.env`: it needs the variable from the system. On Windows that is a user environment variable. On macOS, an app opened from the Finder or the Dock sees only what `launchctl setenv` has set.

Rules for an entry:

- An exact `https://` origin, with the port when it is not 443. No path, no wildcard, no user name.
- A server without https on another computer cannot be approved, also on your own network.
- An entry that breaks a rule is ignored. `natively_debug.log` in your Documents folder says which one, by its position.

When something is refused, the app says so and names the address to approve, unless another AI provider answers in its place (see [Good to know](#good-to-know)). A few small helpers go on without AI and do not say so: "Shorten this line" in the notepad leaves the line as it is, the follow-up email is written from a fixed pattern, a button of your own keeps your description as you wrote it, and a diagram with an error is not repaired.

Approve only what you trust: a provider receives what the app sends it, which can be audio, transcripts, screenshots and documents.

| What you use | Addresses to approve |
| :-- | :-- |
| OpenAI (answers, speech, embeddings) | `https://api.openai.com` |
| Claude | `https://api.anthropic.com` |
| Gemini | `https://generativelanguage.googleapis.com` |
| Groq (answers, speech) | `https://api.groq.com` |
| DeepSeek | `https://api.deepseek.com` |
| NVIDIA NIM | `https://integrate.api.nvidia.com`, and for speech `https://grpc.nvcf.nvidia.com` |
| OpenRouter, OpenCode, AgentRouter, Sidrune (formerly Fluxion) | `https://openrouter.ai`, `https://opencode.ai`, `https://agentrouter.org`, `https://fluxionai.world` |
| Codex with a ChatGPT plan | `https://auth.openai.com`, `https://chatgpt.com` |
| Antigravity | `https://oauth2.googleapis.com`, `https://cloudcode-pa.googleapis.com`, `https://daily-cloudcode-pa.googleapis.com` |
| Voyage, Jina (search in documents) | `https://api.voyageai.com`, `https://api.jina.ai` |
| Deepgram, ElevenLabs, Soniox, Qwen (speech) | `https://api.deepgram.com`, `https://api.elevenlabs.io`, `https://stt-rt.soniox.com`, `https://dashscope.aliyuncs.com` |
| Google Speech-to-Text | `https://speech.googleapis.com` |
| Azure, IBM Watson (speech) | `https://REGION.stt.speech.microsoft.com`, `https://api.REGION.speech-to-text.watson.cloud.ibm.com` |
| A server of your own | its own `https://` origin |
| A calendar by link | the origin of the link, for Google `https://calendar.google.com` |
| Google Calendar sign-in, with a client of your own (`GOOGLE_CALENDAR_CLIENT_ID` and `GOOGLE_CALENDAR_CLIENT_SECRET`) | `https://oauth2.googleapis.com`, `https://www.googleapis.com` |
| Outlook sign-in, with a client of your own (`MICROSOFT_CALENDAR_CLIENT_ID`, see [its setup](microsoft-calendar-setup.md)) | `https://login.microsoftonline.com`, `https://graph.microsoft.com` |
| Local speech and search models | `https://huggingface.co`, and the storage address it redirects to, which the refusal names |
| Models of an extension installed from a folder | `https://huggingface.co`, and the storage address the refusal names |
| Long-term memory with Hindsight Cloud | the `https://` origin of the address you enter in **Settings > Intelligence** |

## What the rule covers

- The main process, its worker threads, and the utility processes that run extensions and local models: every connection, name lookup and UDP socket that goes through Node, whichever library opens it. Each step of a redirect is judged again.
- The windows: every request, every name Chromium resolves, WebRTC, and files on another computer (Windows signs in to those by itself).
- Links: an address of the maker or of an analytics service does not open in your browser either. Other links open there when you click them, and your browser is not under this rule.
- Proxies: what is asked of a proxy is judged by its destination, as without one. Only part of the app uses one. Downloads of local speech models use `HTTPS_PROXY`, `HTTP_PROXY` or a fixed proxy of the system, and some provider requests use those variables. The rest connects directly, downloads of search, reranker and extension models included, and the windows use no proxy. A proxy set by a PAC script or found automatically is not used: name it in `HTTPS_PROXY`.

## What it does not cover

It is a rule inside the app, not a firewall. For a real barrier, add one from the operating system. Outside the rule are:

- **Programs of their own.** Ollama, the Hindsight memory server, any program that an extension starts, and the code that "Verify coding answers" runs (off unless you turn it on) can all use the network.
- **Native code**: the audio module, the Swift helpers on macOS, and ONNX Runtime, which may record usage events through Windows itself.
- **Code that goes around Node on purpose**: reverse lookups, a name server set by hand, or a UDP socket made without Node's usual function. Nothing in the app's own code does this today.

## With a local model selected

While the Active Model is Ollama, or a server of your own on this computer or your network, it works alone. When it fails, is switched off, is removed or cannot read a screenshot, the app says so and asks nobody else, even if you stored another provider's key and approved its address. It stays selected until you pick another model.

- **Choose it in Settings > AI Providers.** A model picked with the button under the overlay's ask box holds for that meeting only. Once the meeting is saved, the Active Model of Settings is selected again, and it writes the follow-up email and answers questions about that meeting.
- **If it was removed from Ollama**, the follow-up email and the background checks go on with another model installed there, and so do the questions after them.
- **What counts as your network**: `localhost`, private addresses such as `192.168.1.20`, names of one word, and names that end in `.local`, `.lan`, `.internal` or `.home.arpa`. A name of your own domain or of `ts.net` does not count, and neither does a gateway entered under LiteLLM or 9Router. With one of those selected another provider can step in, unless you switch it off in **Settings > AI Providers**. On another computer your server still needs `https://` and your approval.
- **Meetings held with it** get their notes, title and speaker names from it, or from another local model you have selected by then. That holds after Stop, after a restart and for **Try again**.
- **If you pick a cloud model afterwards**, it does not get the screenshots that the local model was shown, unless you show it one again. It does get what was said so far: also the text read off an earlier screenshot, and the local model's answers about it. If **Keep screenshots on this device** in **Settings > AI Providers** was already on when you showed the screenshot, that text stays here; switching it on later does not hold back what was read before. The answers go along either way.
- **What you start yourself** asks the model that is selected at that moment, and with a cloud model perhaps others too (see **Good to know** below): **Use the Active Model** under notes that failed, a rewrite of notes that are there, the follow-up email, and questions about past meetings. A meeting you resume gets new notes of all of it from the model you resume it with.
- **What you chose apart from it still counts**: the speech provider, a hosted model for search or reranking, and a **Background Model**, which with a server of your own and **Fast Response** on also answers questions. Saving an OpenRouter or Jina key turns that provider's reranker on; **Settings > Retrieval** turns it back to Local.

## Long-term memory (Hindsight)

It is off until you turn it on in **Settings > Intelligence**. Each meeting's summary then goes to a memory server, where an AI model reads it.

- **A server that the app starts** asks the first provider whose key it has: Gemini, OpenAI or your gateway, Claude, DeepSeek, Groq. Of these it gets only the keys whose addresses you approved. If you approved none of them, the app does not start it, and Settings says so. It downloads models of its own.
- **With an Ollama model selected** it asks that model and gets no key. With a server of your own, a cloud model of Ollama or an Ollama address that is refused, the app does not start it, and Settings says why. The model selected when it starts counts until you restart the app.
- **To choose its AI yourself**, set `HINDSIGHT_LLM_PROVIDER` in the environment (`gemini`, `openai`, `anthropic`, `deepseek`, `groq` or `ollama`) and, also there, that provider's key (`GEMINI_API_KEY`, `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `DEEPSEEK_API_KEY` or `GROQ_API_KEY`). That AI then reads every summary, also of meetings held with a local model. With `ollama`, also set `HINDSIGHT_LLM_MODEL` to a model you have installed: without it `gemma3:12b` is asked. If your Ollama is not at `http://localhost:11434`, set `HINDSIGHT_LLM_OLLAMA_BASE` too. For another provider that Hindsight knows, put its key in `HINDSIGHT_API_LLM_API_KEY` and its model in `HINDSIGHT_LLM_MODEL`.
- **A meeting held with a local model** is otherwise not sent to a server that the app started with a cloud provider. A server you run yourself, or Hindsight Cloud, gets every meeting, and may let its AI read again what it already keeps.
- **A deleted meeting** is deleted there only while long-term memory is on. If you switched it off first, switch it on once more.

## Good to know

- **Ollama has cloud models.** Ollama answers for them on this computer's address and passes your text on to its servers. Peepshow never lists or asks one. To turn them off in Ollama itself, set `OLLAMA_NO_CLOUD=1` for it, or put `{"disable_ollama_cloud": true}` in `~/.ollama/server.json`. An Ollama that Peepshow starts has them off.
- **Search in your meetings stays here** until you choose a hosted model in **Settings > Retrieval**. That provider is then sent the text of every stored meeting, even while it is switched off in AI Providers. Switching **Cloud embeddings** off in **Settings > AI Providers > Privacy** stops it.
- **Speech can move to another provider.** When one fails in a meeting, or a dictation cannot be transcribed, the app may use another provider whose key you stored, if you approved its address. A provider that the rule refuses is never replaced silently. Remove the keys you do not want used.
- **Other AI providers are asked too.** With a cloud model selected, the others you have set up (a stored key, a ChatGPT or Antigravity sign-in, a server of your own) also get text and pictures, if you approved their addresses. They can step in when the selected one fails or is not approved. Some work goes to them even while it answers:
  - a meeting's notes, when the selected model is small or unknown to the app (Groq, some gateway models, your own server under a public name), or when you are signed in to ChatGPT or Antigravity
  - questions about your meetings, with the transcript, when the selected model comes from Antigravity, from a gateway such as OpenRouter, or from your own server under a public name
  - pictures read for later, such as a screenshot you asked about or a picture you attach to the notes
  - sometimes the follow-up email, and checks in the background, such as whether the call has ended

  The screen says so only when another one answers a question with Direct Assist on. Remove the keys you do not want used, or switch those providers off in **Settings > AI Providers**.
- **Local models and `HF_TOKEN`.** If `HF_TOKEN` or `HF_ACCESS_TOKEN` is set in the environment, a download from Hugging Face carries it.
- **The profile folder is the official app's** (`natively` in the system's folder for application data). If that app is installed too, both share settings, keys and meetings, and it still reports what it always did. Of what it had not sent yet, Peepshow deletes the waiting files at its start, transcripts queued for upload included, but not the counters in the database.
- **Pages you shared with the official app stay online.** Peepshow cannot take them down. Stop sharing in the official app first.
- **A deleted meeting is overwritten** in the database, and the copies of its notes in `backups` go with it, and so does its follow-up email if the app kept that as a sample of your writing. Until you quit, the last changes can still stand in the file `natively.db-wal` beside it. The first time you quit this version, it writes the whole database anew once, which also removes what was deleted before. That takes a moment and about twice the database's size in free disk space. With less, it is put off to the next time you quit. Backups made by the system are out of its reach.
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
