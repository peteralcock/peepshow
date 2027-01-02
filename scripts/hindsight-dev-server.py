#!/usr/bin/env python3
"""
Hindsight embedded dev server (no Docker).

Starts the Hindsight semantic-memory server in-process (bundled pg0 Postgres +
pgvector) so Natively's HindsightClientAdapter can retain/recall against a real
backend locally. Dev-only — production hosting (spawn-from-Electron / Cloud) is a
separate decision.

Usage:
    GEMINI_API_KEY=... python3 scripts/hindsight-dev-server.py
    # optional overrides:
    HINDSIGHT_PORT=8888 HINDSIGHT_LLM_MODEL=gemini-2.5-flash python3 scripts/hindsight-dev-server.py

Then point Natively at it:
    HINDSIGHT_BASE_URL=http://localhost:8888

Requires:  pip install hindsight-all -U   (Python 3.11+)
"""
import os
import sys
import signal
import time

PORT = int(os.environ.get("HINDSIGHT_PORT", "8888"))


def _env(name, default=""):
    return os.environ.get(name, "").strip() or default


# The one AI provider that reads every meeting summary sent here. It gets its key too, so a
# provider, its key, its model and its address always go together: until 2027-01-02 an
# OpenAI key went to Google. The first provider with a key is taken, in the order of
# scripts/hindsight-llm-config.mjs; HINDSIGHT_LLM_PROVIDER and HINDSIGHT_LLM_MODEL choose
# another.
PROVIDERS = {
    # name: (where its key is, model, address if it is not the usual one)
    "gemini": (("GEMINI_API_KEY", "GOOGLE_API_KEY"), "gemini-2.5-flash", ""),
    "openai": (("OPENAI_API_KEY",), "gpt-5.4", _env("OPENAI_API_BASE", _env("LITELLM_BASE_URL"))),
    "anthropic": (("ANTHROPIC_API_KEY",), "claude-sonnet-4-6", ""),
    "deepseek": (("DEEPSEEK_API_KEY",), "deepseek-v4-flash", ""),
    "groq": (("GROQ_API_KEY",), "qwen/qwen3.8-27b", ""),
    # Needs no key, so without being named it is taken only when this switch is set.
    "ollama": (("HINDSIGHT_LLM_ENABLE_OLLAMA",), "gemma3:12b", _env("HINDSIGHT_LLM_OLLAMA_BASE", "http://localhost:11434")),
}


def _key_of(provider):
    return next(filter(None, map(_env, PROVIDERS.get(provider, ((),))[0])), "")


def choose_provider():
    own_key = _env("HINDSIGHT_API_LLM_API_KEY")  # a key meant for this server alone
    named = _env("HINDSIGHT_LLM_PROVIDER", "gemini" if own_key else "")
    if named.lower() in PROVIDERS:
        named = named.lower()
    for provider in [named] if named else PROVIDERS:
        places, model, address = PROVIDERS.get(provider, ((), "", ""))
        key = own_key or _key_of(provider)
        # A provider that is not in the table says itself what it is missing.
        if key or named == "ollama" or (named and not places):
            return provider, "" if provider == "ollama" else key, _env("HINDSIGHT_LLM_MODEL", model), address
    problem = (f"no key for {named} (set {' or '.join(PROVIDERS[named][0])})" if named
               else "no LLM API key found (set GEMINI_API_KEY, OPENAI_API_KEY, ANTHROPIC_API_KEY, DEEPSEEK_API_KEY or GROQ_API_KEY)")
    sys.exit(f"[hindsight-dev-server] ERROR: {problem}.")


PROVIDER, API_KEY, MODEL, ADDRESS = choose_provider()
# Hindsight takes a missing address from the provider of this name: with "groq" there, an
# OpenAI key went to Groq.
os.environ["HINDSIGHT_API_LLM_PROVIDER"] = PROVIDER
# What can be given a provider of its own (HINDSIGHT_API_RETAIN_LLM_PROVIDER): that one gets its
# own key and its own address. Hindsight would take those above, so that its key went to another
# company. A key for this server alone (HINDSIGHT_API_LLM_API_KEY) is for all of them.
USUAL = {
    "openai": _env("OPENAI_BASE_URL", "https://api.openai.com/v1"),
    "anthropic": _env("ANTHROPIC_BASE_URL", "https://api.anthropic.com"),
    "deepseek": "https://api.deepseek.com",
    "groq": "https://api.groq.com/openai/v1",
}
_ABOVE = ADDRESS or _env("HINDSIGHT_API_LLM_BASE_URL")
# Above these there is no address to take, and none is written out: with one, Hindsight treats
# OpenAI as a server of another maker.
_NONE_ABOVE = not _ABOVE and PROVIDER in ("gemini", "openai", "anthropic", "deepseek")
for _work in ("RETAIN_LLM", "REFLECT_LLM", "CONSOLIDATION_LLM", "MENTAL_MODEL_REFRESH_LLM", "VLM"):
    _name = f"HINDSIGHT_API_{_work}"
    _other = _env(f"{_name}_PROVIDER").lower()
    if not _other or _env("HINDSIGHT_API_LLM_API_KEY") or _env(f"{_name}_API_KEY"):
        continue
    _key = _key_of(_other)
    os.environ[f"{_name}_API_KEY"] = _key or "none"
    # Without a key it stays at the address above: with a local model, that is this computer.
    if (_key or _other == "ollama") and not _env(f"{_name}_BASE_URL"):
        _usual = "" if _NONE_ABOVE else USUAL.get(_other, "")
        os.environ[f"{_name}_BASE_URL"] = _ABOVE if _other == PROVIDER else PROVIDERS[_other][2] or _usual

try:
    from hindsight import HindsightServer
except Exception as e:  # pragma: no cover
    print(f"[hindsight-dev-server] ERROR: could not import hindsight "
          f"(did you `pip install hindsight-all`?): {e}", file=sys.stderr)
    sys.exit(1)


# First boot downloads the embedding + reranker models from HuggingFace
# (BAAI/bge-small-en-v1.5 + a cross-encoder), which can blow past the default 30s
# startup timeout. Give it a generous window; subsequent boots are fast (cached).
START_TIMEOUT = float(os.environ.get("HINDSIGHT_START_TIMEOUT", "180"))

# RETRY. There is no second provider to fall back to: Hindsight reads the chain that
# scripts/hindsight-llm-config.mjs writes (HINDSIGHT_API_LLM_LITELLMROUTER_CONFIG) only for
# the provider "litellmrouter". So we set Hindsight-level retry/backoff/timeout + a larger
# consolidation token budget (small-context models truncate consolidation JSON otherwise).
def _set_default(name, value):
    if not os.environ.get(name):
        os.environ[name] = str(value)

# Retry/backoff guards (litellm num_retries covers transient 5xx/429/timeout; these are
# the Hindsight-operation-level guards so a retain/reflect always resolves or fails clean).
_set_default("HINDSIGHT_API_RETAIN_LLM_MAX_RETRIES", "3")
_set_default("HINDSIGHT_API_RETAIN_LLM_INITIAL_BACKOFF", "1")
_set_default("HINDSIGHT_API_RETAIN_LLM_MAX_BACKOFF", "15")
_set_default("HINDSIGHT_API_RETAIN_LLM_TIMEOUT", "45")
_set_default("HINDSIGHT_API_REFLECT_LLM_MAX_RETRIES", "3")
_set_default("HINDSIGHT_API_REFLECT_LLM_TIMEOUT", "45")
# Raise consolidation token budget so a 4096-cap model doesn't truncate the
# structured consolidation JSON (Hindsight issue #1939).
_set_default("HINDSIGHT_API_CONSOLIDATION_MAX_TOKENS", "2048")


def main():
    print(f"[hindsight-dev-server] starting | provider={PROVIDER} model={MODEL} "
          f"port={PORT} start_timeout={START_TIMEOUT}s")
    print("[hindsight-dev-server] (first boot downloads embedding models — may take a minute)")
    server = HindsightServer(
        llm_provider=PROVIDER,
        llm_model=MODEL,
        llm_api_key=API_KEY,
        llm_base_url=ADDRESS or None,
        port=PORT,
    )
    # Call start() explicitly so we can pass a longer timeout than the context
    # manager's default 30s.
    server.start(timeout=START_TIMEOUT)
    try:
        url = getattr(server, "url", f"http://localhost:{PORT}")
        print(f"[hindsight-dev-server] READY at {url}")
        print(f"[hindsight-dev-server] set HINDSIGHT_BASE_URL={url} for Natively")
        print("[hindsight-dev-server] Ctrl-C to stop.")

        stop = {"flag": False}

        def _handle(signum, frame):
            stop["flag"] = True
        signal.signal(signal.SIGINT, _handle)
        signal.signal(signal.SIGTERM, _handle)

        while not stop["flag"]:
            time.sleep(0.5)
    finally:
        try:
            server.stop()
        except Exception:
            pass
    print("[hindsight-dev-server] stopped.")


if __name__ == "__main__":
    main()
