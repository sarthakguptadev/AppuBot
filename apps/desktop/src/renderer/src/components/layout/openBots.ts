/**
 * Which bots have their threads listed under them in the sidebar: a device-local preference (each computer the app
 * shows keeps the same list here), so a bot opened or closed stays that way across restarts.
 */
const KEY = 'appubot:sidebar-open-bots';

type Storage = Pick<globalThis.Storage, 'getItem' | 'setItem'>;

export function loadOpenBots(storage: Storage | undefined = globalThis.localStorage): Set<string> {
  try {
    const v: unknown = JSON.parse(storage?.getItem(KEY) ?? '[]');
    return new Set(Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
  } catch { return new Set(); }
}

export function saveOpenBots(ids: ReadonlySet<string>, storage: Storage | undefined = globalThis.localStorage): void {
  try { storage?.setItem(KEY, JSON.stringify([...ids])); } catch { /* storage unavailable */ }
}
