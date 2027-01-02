// Ollama's own cloud models, told from the installed ones.
//
// /api/tags lists both, newest first, and Ollama answers for both on this
// computer's address, which the network policy allows. What a cloud model is
// asked goes on to Ollama's servers. This app calls Ollama local, also for text
// that may not leave the computer, so it neither lists a cloud model nor asks
// one. Ollama's cloud can still be added as a custom provider, whose address
// needs the approval that any server needs.

/** One model in /api/tags. Only a cloud model has the two `remote_` fields. */
interface ListedModel { name: string; remote_host?: string; remote_model?: string }

/** "gpt-oss:120b-cloud", "glm-4.6:cloud". */
const CLOUD_NAME = /[:-]cloud$/i;

/** Each model that a list has shown: does Ollama run it on its own servers? The name of a copy (`ollama cp`) does not say. */
const shown = new Map<string, boolean>();
/** A name without a tag means this one. */
const tagged = (model: string) => (model.includes(':') ? model : `${model}:latest`);
const isCloudModel = (model: string) => CLOUD_NAME.test(model) || shown.get(tagged(model)) === true;

const LIST_TIMEOUT_MS = 2_000;

/** The names of the models that Ollama runs itself. */
export function modelsRunByOllama(listed: ListedModel[]): string[] {
  for (const { name, remote_host, remote_model } of listed) shown.set(tagged(name), Boolean(remote_host || remote_model));
  return listed.map(({ name }) => name).filter((name) => !isCloudModel(name));
}

/**
 * Why `model` is not asked, in the words that every screen shows as they stand
 * (src/lib/policyRefusal.mjs), or null. A model that was chosen earlier can be
 * asked before any screen has read the list: then it is read here, once.
 */
export async function ollamaCloudRefusal(url: string, model: string): Promise<Error | null> {
  if (!CLOUD_NAME.test(model) && !shown.has(tagged(model))) {
    try {
      const response = await fetch(`${url}/api/tags`, { signal: AbortSignal.timeout(LIST_TIMEOUT_MS) });
      modelsRunByOllama((await response.json()).models);
    } catch { /* not running, or a program that only speaks like Ollama: the question itself shows which */ }
  }
  if (!isCloudModel(model)) return null;
  return new Error(`Peepshow's network policy blocked the model ${model}: Ollama runs it on its own servers. Choose a model that is installed on this computer.`);
}
