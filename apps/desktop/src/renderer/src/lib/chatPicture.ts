// The person's own picture behind the chat (Settings › Appearance › Chat background › Choose image…). Picked through main
// (electron/chatPicture.ts), decoded here, shrunk to cover the largest screen at its scale and kept by main as a WebP
// in the app's data folder; read back from there at start. Without main (the mocks) a file input picks it and it
// lives only in memory.
import { useSyncExternalStore } from 'react';
import { native } from './native';
import { appearance, appearanceNow } from './appearance';
import { SHUT_EVENT } from './shutEvent';

export interface ChatPicture { bitmap: ImageBitmap; url: string }

let picture: ChatPicture | null = null;
let loaded = false;
/** its person signed out: none is shown here again */
let gone = false;
const listeners = new Set<() => void>();

function set(next: ChatPicture | null): void {
  if (picture) { picture.bitmap.close(); URL.revokeObjectURL(picture.url); }
  picture = next;
  listeners.forEach((l) => l());
}

if (typeof window !== 'undefined') window.addEventListener?.(SHUT_EVENT, () => { gone = true; set(null); });

async function fromBytes(bytes: Uint8Array, type?: string): Promise<ChatPicture> {
  const blob = new Blob([bytes as BlobPart], type ? { type } : {});
  return { bitmap: await createImageBitmap(blob), url: URL.createObjectURL(blob) };
}

/** the size a kept picture needs: enough to cover the screen in device pixels, never more than the picture has */
export function keptSize(width: number, height: number, screenW: number, screenH: number): { width: number; height: number } {
  const s = Math.min(1, Math.max(screenW / width, screenH / height));
  return { width: Math.max(1, Math.round(width * s)), height: Math.max(1, Math.round(height * s)) };
}

async function shrink(bitmap: ImageBitmap): Promise<Uint8Array> {
  const dpr = window.devicePixelRatio || 1;
  const long = Math.max(screen.width, screen.height) * dpr;
  const short = Math.min(screen.width, screen.height) * dpr;
  // either way round, so a window on a turned screen is covered too
  const size = bitmap.width >= bitmap.height ? keptSize(bitmap.width, bitmap.height, long, short) : keptSize(bitmap.width, bitmap.height, short, long);
  const canvas = document.createElement('canvas');
  canvas.width = size.width;
  canvas.height = size.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('No canvas');
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bitmap, 0, 0, size.width, size.height);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/webp', 0.9));
  if (!blob) throw new Error('Could not encode the picture');
  return new Uint8Array(await blob.arrayBuffer());
}

/** the mocks: a file input in place of main's dialog */
function pickInWindow(): Promise<Uint8Array | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/png,image/jpeg,image/webp';
    input.onchange = () => { const f = input.files?.[0]; if (f) void f.arrayBuffer().then((b) => resolve(new Uint8Array(b))); else resolve(null); };
    input.click();
  });
}

function load(): void {
  if (loaded) return;
  loaded = true;
  const api = native().chatPicture;
  if (!api) return;
  void api({ op: 'load' }).then(async (bytes) => {
    if (!(bytes instanceof Uint8Array) || picture) return;
    const kept = await fromBytes(bytes, 'image/webp');
    if (!gone) set(kept);
  }).catch(() => {
    // unreadable: as if there were none
    if (appearanceNow().chatBackground === 'custom') appearance.setChatBackground('none');
  });
}

/**
 * Ask for a picture and put it behind the chat. Resolves false when none was picked; rejects when it can't be read
 * as a picture.
 */
export async function pickChatPicture(): Promise<boolean> {
  const api = native().chatPicture;
  const picked = api ? await api({ op: 'pick' }) : await pickInWindow();
  if (!(picked instanceof Uint8Array)) return false;
  const original = await createImageBitmap(new Blob([picked as BlobPart]));
  let bytes: Uint8Array;
  try { bytes = await shrink(original); } finally { original.close(); }
  if (api) await api({ op: 'save', bytes });
  loaded = true;
  set(await fromBytes(bytes, 'image/webp'));
  appearance.setChatBackground('custom');
  return true;
}

/** Forget the picture (and stop showing it). */
export async function clearChatPicture(): Promise<void> {
  if (appearanceNow().chatBackground === 'custom') appearance.setChatBackground('none');
  set(null);
  await native().chatPicture?.({ op: 'clear' });
}

function subscribe(l: () => void): () => void {
  load();
  listeners.add(l);
  return () => listeners.delete(l);
}

/** The picture, once read (null before that and when there is none; re-renders on change). */
export function useChatPictureState(): ChatPicture | null {
  return useSyncExternalStore(subscribe, () => picture, () => picture);
}

/** The picture's pixels for drawing, or null. */
export function useChatPicture(): ImageBitmap | null {
  return useChatPictureState()?.bitmap ?? null;
}
