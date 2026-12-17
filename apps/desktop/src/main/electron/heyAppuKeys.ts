/**
 * Hey Appu's shortcuts (Settings › Hey Appu, resolved by floatingGeometry.ts `heyAppuKeys`). While Hey Appu is on, the
 * open shortcut opens the island on the pointer's screen with the keyboard in its ask box (glance.ts
 * `openHeyAppuBox`), and the talk key makes that island listen (glance.ts `heyAppuTalk`). Electron only sees a key
 * go down, so the island's page hears it come up (held: the request goes when it does; tapped: it listens until the
 * speech ends or the key comes again). A shortcut macOS keeps for itself is never taken, and one another app holds
 * gives way to the next free choice, so the keys that apply always work; Settings and the island show those.
 */
import { execFileSync } from 'node:child_process';
import { globalShortcut } from 'electron';
import type { Settings } from '@appubot/protocol';
import type { Logger } from '../core/util';
import { heyAppuKeys, macSystemShortcuts, type HeyAppuKeys } from './floatingGeometry';
import { heyAppuTalk, openHeyAppuBox } from './glance';

let keys: HeyAppuKeys | null = null;
let open: string | null = null;
let registered = false;
let talk: string | null = null;
let talkRegistered = false;
/** the settings the keys were last worked out from */
let wanted = '';

/** Lets both shortcuts go (before push to talk takes another, which may be one of these). */
export function releaseHeyAppuKeys(): void {
  if (open && registered) globalShortcut.unregister(open);
  if (talk && talkRegistered) globalShortcut.unregister(talk);
  open = null;
  registered = false;
  talk = null;
  talkRegistered = false;
  wanted = '';
}

/** The Space shortcuts macOS has switched on for itself (input sources, Spotlight), read from its settings. */
function systemShortcuts(log: Logger): string[] {
  if (process.platform !== 'darwin') return [];
  try {
    const plist = execFileSync('/usr/bin/defaults', ['export', 'com.apple.symbolichotkeys', '-'], { timeout: 2000 });
    const json = execFileSync('/usr/bin/plutil', ['-convert', 'json', '-o', '-', '-'], { input: plist, timeout: 2000 }).toString();
    return macSystemShortcuts(json);
  } catch (e) {
    log.warn('hey appu: the system shortcuts could not be read', String(e));
    return [];
  }
}

/** One shortcut, registered: false when another app holds it. */
function register(accelerator: string, run: () => void): boolean {
  try { return globalShortcut.register(accelerator, run); } catch { return false; }
}

/**
 * Takes the first of `first` then the other choices (none of `taken`) that the system gives us; the one taken, or null.
 */
function take(what: string, first: string | null, k: HeyAppuKeys, taken: (string | null)[], run: () => void, log: Logger): string | null {
  const tries = [...(first ? [first] : []), ...k.choices.filter((c) => c !== first && !taken.includes(c))];
  for (const accelerator of tries) {
    if (register(accelerator, run)) {
      if (accelerator !== first) log.warn(`hey appu: the ${what} shortcut ${first ?? '(none)'} is taken, using ${accelerator}`);
      else log.info(`hey appu: ${what} shortcut ${accelerator}`);
      return accelerator;
    }
  }
  log.warn(`hey appu: no ${what} shortcut is free`, { tried: tries });
  return null;
}

/** Registers the open and talk shortcuts as Settings say, while Hey Appu is on. */
export function applyHeyAppuKeys(f: Settings['floating'], h: Settings['heyAppu'] | undefined, log: Logger): void {
  const want = h?.enabled ? JSON.stringify([f.talk, f.talkShortcut, h.talkShortcut, h.openShortcut]) : '';
  if (want === wanted && (!want || talkRegistered)) return;
  releaseHeyAppuKeys();
  wanted = want;
  if (!h?.enabled) { keys = h ? heyAppuKeys(f, h, process.platform) : null; return; }
  const system = systemShortcuts(log);
  keys = heyAppuKeys(f, h, process.platform, system);
  const busy = [keys.pushToTalk, ...system];
  talk = take('talk', keys.talk, keys, busy, () => { log.info('hey appu: talk key', { island: heyAppuTalk() }); }, log);
  talkRegistered = !!talk;
  open = take('open', keys.open, keys, [...busy, talk], () => { log.info('hey appu: open key', { island: openHeyAppuBox() }); }, log);
  registered = !!open;
  keys = { ...keys, talk, open };
}

/** What Settings and the island show: the shortcuts as they apply, the choices, push to talk's, and whether the system gave us each one. */
export function heyAppuKeysStatus(): (HeyAppuKeys & { openRegistered: boolean; talkRegistered: boolean }) | null {
  return keys ? { ...keys, openRegistered: !!open && registered, talkRegistered: !!talk && talkRegistered } : null;
}
