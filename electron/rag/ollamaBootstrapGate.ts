// electron/rag/ollamaBootstrapGate.ts
//
// Whether startup should skip the Ollama embeddings bootstrap (main.ts
// bootstrapOllamaEmbeddings), which spawns `ollama serve` and has it pull the
// chosen model when it is missing (nomic-embed-text, the default, is 274 MB).
//
// Only someone who chose Ollama embeddings in Settings gets it. Ollama is a
// process of its own, so the outbound policy (electron/security) does not see
// what it downloads, and the upstream rule ("unless a cloud provider comes
// first") ran it on a first launch with nothing set up. In automatic mode an
// Ollama that is already running with the model is still used, else the
// bundled model is.

import type { AppAPIConfig } from './EmbeddingProviderResolver';

/** Why startup leaves Ollama alone, or undefined to bootstrap it. */
export function ollamaBootstrapSkipReason(config: AppAPIConfig): string | undefined {
  return config.embeddingMode === 'manual' && config.embeddingProvider?.trim() === 'ollama'
    ? undefined
    : 'Ollama embeddings are not chosen in Settings';
}
