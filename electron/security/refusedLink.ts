import { BrowserWindow, clipboard, dialog } from 'electron';
import { nativePromptsBlocked } from '../services/stealthPromptGate';
import { policyRefusal } from './refusal';

let open = false;

/**
 * Says why a link did not open, if the network policy refused it. The pages of
 * Natively's maker (Terms, Privacy, Buy, Download) stay closed in Peepshow, and
 * their buttons would otherwise do nothing and say nothing. The address can be
 * copied, so the pages stay within reach.
 */
export function explainRefusedLink(error: unknown, url: string, isUndetectable: () => boolean): void {
  // A system dialog would show in a screen share.
  if (open || !policyRefusal(error) || nativePromptsBlocked(isUndetectable)) return;
  const options: Electron.MessageBoxOptions = {
    type: 'info',
    message: "This page belongs to Natively's maker, so Peepshow does not open it.",
    detail: `${url}\n\nTo read it anyway, copy the address into your browser.`,
    buttons: ['Copy address', 'Close'],
    defaultId: 1,
    cancelId: 1,
    noLink: true,
  };
  const parent = BrowserWindow.getFocusedWindow();
  open = true;
  (parent ? dialog.showMessageBox(parent, options) : dialog.showMessageBox(options))
    .then(({ response }) => { if (response === 0) clipboard.writeText(url); })
    .catch((e) => console.warn('[Privacy] The refused link was not explained:', e?.message))
    .finally(() => { open = false; });
}
