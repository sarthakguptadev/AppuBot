import { IS_WEB } from './platform';

/**
 * Addresses for bytes the window holds (a picture brought over from a computer), and their bytes again. The page's own
 * rules (its content policy's connect-src) let it show a blob: or data: address but not fetch one, so what is copied or
 * saved is read from here.
 */
const kept = new Map<string, Blob>();
/** the whole picture behind an address that shows its small copy */
const wholes = new Map<string, () => Promise<Blob>>();

/** A blob: address for `blob`, whose bytes `bytesAt` gives back until `dropBlobUrl`: those of `whole`, for a small copy's. */
export function blobUrl(blob: Blob, whole?: () => Promise<Blob>): string {
  const url = URL.createObjectURL(blob);
  kept.set(url, blob);
  if (whole) wholes.set(url, whole);
  return url;
}

export function dropBlobUrl(url: string): void {
  kept.delete(url);
  wholes.delete(url);
  URL.revokeObjectURL(url);
}

/** Whether an address shows a picture's small copy, so what is opened, copied or saved is the whole one (`bytesAt`). */
export const isSmall = (src: string): boolean => wholes.has(src);

/** Whether the page may read the bytes at an address: in a browser, not another website's (it may only show them). */
export function readable(src: string): boolean {
  return !IS_WEB || !/^https?:/i.test(src) || new URL(src).origin === location.origin;
}

/** The bytes at an address: one made here, a data: address, or one to fetch (this computer's own file). */
export async function bytesAt(src: string): Promise<Blob> {
  const whole = wholes.get(src);
  if (whole) return whole();
  const have = kept.get(src);
  if (have) return have;
  const data = /^data:([^,]*?)(;base64)?,(.*)$/is.exec(src);
  if (data) {
    const [, type = '', base64, body = ''] = data;
    const text = decodeURIComponent(body);
    return new Blob([base64 ? Uint8Array.from(atob(text), (c) => c.charCodeAt(0)) : text], { type });
  }
  const r = await fetch(src);
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.blob();
}
