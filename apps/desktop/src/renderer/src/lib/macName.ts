// This Mac's own name as Finder and AirDrop show it ("Sarthak’s MacBook Pro"), for the computer switcher and Settings ›
// Account's computers: main reads macOS's ComputerName (electron/computerName.ts) and answers it again on every ask, so
// it is asked at start and whenever the window comes to the front (a rename in System Settings shows up then). A main
// from before the ask, or none, leaves "This Mac". Sentences keep "this Mac" (`THIS_MACHINE`).
import { create } from 'zustand';
import { macDisplayName } from '@appubot/chat-core';
import { PLATFORM } from './platform';
import { native } from './native';
import { t, useLocale } from './i18n';

/** "This Mac", in the interface's language */
const fallback = (): string => t(PLATFORM === 'darwin' ? 'app.thisMac' : PLATFORM === 'win32' ? 'app.thisPc' : 'app.thisComputer');

/** "This Mac" ("This PC", "This computer"): this computer where its own name has no room (the sidebar's top strip). */
export function useThisMacLabel(): string {
  useLocale();
  return fallback();
}

/** the name main read; null until it answers (or with none) */
const useMacNameStore = create<{ name: string | null }>(() => ({ name: null }));

async function read(): Promise<void> {
  try {
    const name = await native().computerName?.();
    if (typeof name === 'string') useMacNameStore.setState({ name });
  } catch { /* a main without the handler (the dev app before its restart): keep what we have */ }
}

let started = false;
function start(): void {
  if (started || typeof window === 'undefined') return;
  started = true;
  void read();
  window.addEventListener('focus', () => void read());
}

/** This Mac's name now, outside React (what a cloud computer's device list calls it). */
export function macName(): string {
  start();
  return macDisplayName(useMacNameStore.getState().name ?? '', fallback());
}

/** This Mac's name ("Sarthak’s MacBook Pro"), else "This Mac". */
export function useMacName(): string {
  start();
  useLocale();
  const name = useMacNameStore((s) => s.name);
  return macDisplayName(name ?? '', fallback());
}
