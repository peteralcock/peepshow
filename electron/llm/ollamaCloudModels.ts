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

/** Cloud models whose name does not say so (`ollama cp`), as the last list showed them. */
const renamed = new Set<string>();

/** The names of the models that Ollama runs itself. */
export function modelsRunByOllama(listed: ListedModel[]): string[] {
  for (const { name, remote_host, remote_model } of listed) {
    if (remote_host || remote_model) renamed.add(name);
    else renamed.delete(name);
  }
  return listed.map(({ name }) => name).filter((name) => !ollamaCloudRefusal(name));
}

/** Why `model` is not asked, in the words that every screen shows as they stand (src/lib/policyRefusal.mjs), or null. */
export function ollamaCloudRefusal(model: string): Error | null {
  if (!CLOUD_NAME.test(model) && !renamed.has(model)) return null;
  return new Error(`Peepshow's network policy blocked the model ${model}: Ollama runs it on its own servers. Choose a model that is installed on this computer.`);
}
