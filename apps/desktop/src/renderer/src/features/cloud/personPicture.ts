import { useEffect, useSyncExternalStore } from 'react';
import { useChatIsIn } from '../../lib/chatIsIn';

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

export function loadFaces(): Promise<void> {
  loading ??= import('./personFace').then((m) => {
    draw = m.drawFace;
    for (const l of listeners) l();
  }, () => { loading = null; });
  return loading;
}

/** The face of `email` as a `data:` address for an `<img>`, or null until the faces are loaded. */
export function personFace(email: string): string | null {
  if (!draw) return null;
  const seed = seedOf(email);
  let src = drawn.get(seed);
  if (!src) drawn.set(seed, src = draw(seed));
  return src;
}

const subscribe = (cb: () => void) => { listeners.add(cb); return () => { listeners.delete(cb); }; };

/** `personFace`, drawing again when the faces are here: loaded for the first `email` asked for, in a quiet moment once the chat is in. */
export function usePersonFace(email: string | null): string | null {
  const now = () => (email === null ? null : personFace(email));
  const face = useSyncExternalStore(subscribe, now, now);
  const wanted = useChatIsIn() && email !== null && !face;
  useEffect(() => {
    if (!wanted) return undefined;
    const id = requestIdleCallback(() => void loadFaces(), { timeout: 3000 });
    return () => cancelIdleCallback(id);
  }, [wanted]);
  return face;
}
