import { useEffect, useSyncExternalStore } from 'react';
import { IS_WEB } from '../../lib/platform';

/*
 * The picture of a person without a photo: a face from DiceBear's Lorelei on a soft light ground, drawn here (nothing
 * is fetched from DiceBear, the email stays in the app). Both are made from the email alone, trimmed and in lower case,
 * so a person looks the same on every screen and device. Changing the seed, the DiceBear version (11.2.1), the
 * face's scale and place (personFace.ts) or the grounds and their order changes people's pictures.
 */

/** Light enough for black hair and dark enough for a white face, so they are the same in the dark and the light theme. */
const GROUNDS = ['#ffcfb3', '#fbdf9d', '#bfe6cd', '#bcdcf6', '#d6ccf7', '#f8c6d6'] as const;

const seedOf = (email: string): string => email.trim().toLowerCase();

/** The colour behind the face of `email`, known before the faces are here (FNV-1a of the seed). */
export function personGround(email: string): string {
  let hash = 0x811c9dc5;
  for (const byte of new TextEncoder().encode(seedOf(email))) hash = Math.imul(hash ^ byte, 0x01000193) >>> 0;
  return GROUNDS[hash % GROUNDS.length]!;
}

let draw: ((seed: string) => string) | null = null;
let loading: Promise<void> | null = null;
const listeners = new Set<() => void>();
const drawn = new Map<string, string>();

/** a first try, and after a failed one the waits before the next */
const AGAIN_MS = [1000, 3000, 10_000, 30_000, 60_000];

const pause = (ms: number): Promise<void> => new Promise((resolve) => { setTimeout(resolve, ms); });

/** Loads the faces, asking again for a while when their file doesn't come; a later call starts over. */
export function loadFaces(load: () => Promise<{ drawFace: (seed: string) => string }> = () => import('./personFace')): Promise<void> {
  loading ??= (async () => {
    for (const wait of [0, ...AGAIN_MS]) {
      if (wait) await pause(wait);
      const m = await load().catch(() => null);
      if (!m) continue;
      draw = m.drawFace;
      for (const l of listeners) l();
      return;
    }
    loading = null;
  })();
  return loading;
}

/**
 * On the web, the account's own face as it was last drawn here, so it is there from the first frame. It is the person's
 * (web/ownStorage.ts): it goes when they sign out. `look` says how it was drawn; another look draws it again.
 */
const KEPT_KEY = 'appubot:ownFace';
const LOOK = 'lorelei 11.2.1 1.12 3';
interface Kept { look: string; seed: string; src: string }
let kept: Kept | null | undefined;

function keptFace(seed: string): string | null {
  if (!IS_WEB) return null;
  if (kept === undefined) {
    try { kept = JSON.parse(localStorage.getItem(KEPT_KEY) ?? 'null') as Kept | null; } catch { kept = null; }
  }
  return kept?.look === LOOK && kept.seed === seed && /^data:image\/svg\+xml/.test(kept.src) ? kept.src : null;
}

function keepFace(seed: string, src: string): void {
  if (!IS_WEB || keptFace(seed) === src) return;
  kept = { look: LOOK, seed, src };
  try { localStorage.setItem(KEPT_KEY, JSON.stringify(kept)); } catch { /* storage off or full */ }
}

/** The face of `email` as a `data:` address for an `<img>`, or null while there is none yet: the faces aren't loaded and it isn't the kept one. */
export function personFace(email: string): string | null {
  const seed = seedOf(email);
  let src = drawn.get(seed) ?? keptFace(seed);
  if (!src && draw) src = draw(seed);
  if (src) drawn.set(seed, src);
  return src ?? null;
}

const subscribe = (cb: () => void) => { listeners.add(cb); return () => { listeners.delete(cb); }; };

/** on the web, how long after the window's code ran the faces wait at least: the first screen's own files go first */
const FIRST_SCREEN_MS = IS_WEB ? 2000 : 0;
const started = Date.now();

/**
 * `personFace`, drawing again when the faces are here: loaded for the first `email` that needs them, in a quiet moment
 * after the first screen, whatever it shows. `own`: the account's own, kept for the next time.
 */
export function usePersonFace(email: string | null, own = false): string | null {
  const now = () => (email === null ? null : personFace(email));
  const face = useSyncExternalStore(subscribe, now, now);
  const wanted = email !== null && !face;
  useEffect(() => {
    if (!wanted) return undefined;
    let idle = 0;
    const timer = setTimeout(() => { idle = requestIdleCallback(() => void loadFaces(), { timeout: 2000 }); }, Math.max(0, started + FIRST_SCREEN_MS - Date.now()));
    return () => { clearTimeout(timer); if (idle) cancelIdleCallback(idle); };
  }, [wanted]);
  useEffect(() => { if (own && email !== null && face) keepFace(seedOf(email), face); }, [own, email, face]);
  return face;
}
