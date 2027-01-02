/**
 * An API key from the environment, when the app is run from the project folder.
 * An installed app takes none: Settings could neither show nor remove it. See
 * CredentialsManager.storedOrEnv, which is the same rule for answers.
 */
export function keyFromEnv(name: string): string | undefined {
  let installed = false;
  try { installed = Boolean((require('electron') as typeof import('electron')).app?.isPackaged); } catch { /* plain Node */ }
  return (installed ? '' : process.env[name] || '').trim() || undefined;
}
