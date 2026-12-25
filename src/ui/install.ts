/**
 * Inviting singers to install Chorus as an app: on Android and computers
 * Chrome offers its own install dialog (beforeinstallprompt); Safari on the
 * iPhone has none, so Chorus shows the two taps that add it to the Home
 * Screen. Installed, Chorus opens from the home screen without the internet
 * and appears in the Share menu.
 */

/** Chrome's install event; not in TypeScript's DOM library. */
export interface InstallPromptEvent extends Event {
  prompt(): Promise<void>;
  readonly userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

/** After "Agora não", the invitation waits this long. */
export const INSTALL_SNOOZE_DAYS = 14;
const DISMISSED_KEY = 'chorus.installDismissedAt';

/** Already running as an installed app (home-screen icon). */
export function isInstalled(win: Pick<Window, 'matchMedia' | 'navigator'> = window): boolean {
  const standalone = (win.navigator as Navigator & { standalone?: boolean }).standalone === true;
  try {
    return standalone || win.matchMedia('(display-mode: standalone)').matches || win.matchMedia('(display-mode: fullscreen)').matches;
  } catch {
    return standalone;
  }
}

/** Whether the invitation may show now, given when it was last turned down. */
export function installSnoozed(now: number, storage: Pick<Storage, 'getItem'> | null = safeStorage()): boolean {
  const at = Number(storage?.getItem(DISMISSED_KEY) ?? '');
  return Number.isFinite(at) && at > 0 && now - at < INSTALL_SNOOZE_DAYS * 24 * 60 * 60 * 1000;
}

export function snoozeInstall(now: number, storage: Pick<Storage, 'setItem'> | null = safeStorage()): void {
  try {
    storage?.setItem(DISMISSED_KEY, String(now));
  } catch {
    /* storage blocked: the invitation comes back next session */
  }
}

function safeStorage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}
