/**
 * Pictures drawn again in the browser: packed as WebP before they go up (the same width and height, no difference a
 * person can see), and their small copies, which chats and lists show in place of the whole picture. A photo that was
 * turned is drawn the way it is shown, and one with Display P3 colours keeps them. What a photo says beside its pixels
 * (when, where and with which camera it was taken) isn't carried over.
 */
import { IMAGE_SOURCE_MAX } from '@appubot/chat-core';

/** a picture up to this is as small as it needs to be: an account keeps no small copy of one, and a Word file can't hold it as WebP */
export const PACK_FROM = 150 * 1024;
/** a packed picture is kept when it takes this share of the original at most */
export const PACK_GAIN = 0.8;
/** WebP goes no further than this on an edge */
const WEBP_EDGE = 16_383;
/** a photo's grain hides more than a screenshot's flat colours and letters do */
const PHOTO_QUALITY = 0.85;
const DRAWN_QUALITY = 0.9;
/** without any loss it may take this much more than with */
const LOSSLESS_MORE = 1.25;

/** a small copy: this on its long edge, but a long picture keeps enough across to fill a tile */
export const SMALL_LONG = 1024;
export const SMALL_SHORT = 512;
/** the most a small copy takes */
export const SMALL_MAX = 512 * 1024;

const has = (b: Uint8Array, words: string, within: number): boolean => {
  const n = words.length;
  const end = Math.min(b.length, within) - n;
  for (let i = b.indexOf(words.charCodeAt(0)); i !== -1 && i <= end; i = b.indexOf(words.charCodeAt(0), i + 1)) {
    let k = 1;
    while (k < n && b[i + k] === words.charCodeAt(k)) k++;
    if (k === n) return true;
  }
  return false;
};

/** a PNG or WebP that moves: its animation is announced ahead of its first pixels */
const moves = (b: Uint8Array): boolean => has(b, 'acTL', 64 * 1024) || (has(b, 'RIFF', 4) && has(b, 'ANIM', 64 * 1024));
/** a picture whose colour profile is Display P3 (named in letters of one byte or of two) */
export const isP3 = (b: Uint8Array): boolean => has(b, 'Display P3', 256 * 1024) || has(b, 'D\0i\0s\0p\0l\0a\0y\0 \0P\x003', 256 * 1024);

/** Whether a picture may be packed: a still PNG, JPEG or BMP worth the work. */
export const packable = (b: Uint8Array, type: string): boolean =>
  b.length > PACK_FROM && b.length <= IMAGE_SOURCE_MAX && (/^image\/(jpe?g|bmp)$/i.test(type) || (/^image\/png$/i.test(type) && !moves(b)));

/** The size a small copy is drawn at. */
export function smallSize(width: number, height: number): { width: number; height: number } {
  const k = Math.min(1, Math.max(SMALL_LONG / Math.max(width, height), SMALL_SHORT / Math.min(width, height)));
  return { width: Math.max(1, Math.round(width * k)), height: Math.max(1, Math.round(height * k)) };
}

/** a packed picture's name: its own, with the ending of what it is now */
export const packedName = (name: string, type: string): string => (type === 'image/webp' ? `${name.replace(/\.(jpe?g|jfif|png|bmp)$/i, '')}.webp` : name);

type Pen = OffscreenCanvasRenderingContext2D;
function draw(bmp: ImageBitmap, width: number, height: number, p3: boolean): { canvas: OffscreenCanvas; pen: Pen } | null {
  const canvas = new OffscreenCanvas(width, height);
  const pen = canvas.getContext('2d', p3 ? { colorSpace: 'display-p3' } : undefined);
  if (!pen) return null;
  pen.imageSmoothingQuality = 'high';
  pen.drawImage(bmp, 0, 0, width, height);
  return { canvas, pen };
}
const canDraw = (): boolean => typeof createImageBitmap === 'function' && typeof OffscreenCanvas !== 'undefined';
const open = (b: Uint8Array, type: string): Promise<ImageBitmap | null> => createImageBitmap(new Blob([b as BlobPart], { type })).catch(() => null);

/** The picture as WebP; null: it stays as it is (nothing to gain, or this browser makes no WebP). */
export async function packPicture(bytes: Uint8Array, type: string): Promise<Blob | null> {
  if (!canDraw() || !packable(bytes, type)) return null;
  const bmp = await open(bytes, type);
  if (!bmp) return null;
  try {
    if (Math.max(bmp.width, bmp.height) > WEBP_EDGE) return null;
    const drawn = draw(bmp, bmp.width, bmp.height, isP3(bytes));
    if (!drawn) return null;
    const make = (quality: number) => drawn.canvas.convertToBlob({ type: 'image/webp', quality });
    const photo = /^image\/jpe?g$/i.test(type);
    let out = await make(photo ? PHOTO_QUALITY : DRAWN_QUALITY);
    if (out.type !== 'image/webp') return null;
    if (!photo) {
      const exact = await make(1);
      if (exact.size <= out.size * LOSSLESS_MORE) out = exact;
    }
    return out.size > PACK_FROM && out.size <= bytes.length * PACK_GAIN ? out : null;
  } catch { return null; } finally { bmp.close(); }
}

const ahead = new WeakMap<Blob, Promise<Blob | null>>();
let packing: Promise<unknown> = Promise.resolve();
/** `packPicture` for a file: once however often it is asked for, and one file at a time, so large photos aren't all open at once. */
export function packFile(file: Blob): Promise<Blob | null> {
  let made = ahead.get(file);
  if (!made) {
    made = packing.then(async () => packPicture(new Uint8Array(await file.arrayBuffer()), file.type)).catch(() => null);
    packing = made;
    ahead.set(file, made);
  }
  return made;
}

/** any see-through pixel */
function seeThrough(pen: Pen, width: number, height: number): boolean {
  const { data } = pen.getImageData(0, 0, width, height);
  for (let i = 3; i < data.length; i += 4) if (data[i] !== 255) return true;
  return false;
}

/** A picture's small copy: a JPEG, or a PNG where it is see-through. Null: it moves, it can't be drawn, or it wouldn't be smaller. */
export async function smallPicture(bytes: Uint8Array, type: string): Promise<Blob | null> {
  if (!canDraw() || bytes.length > IMAGE_SOURCE_MAX || moves(bytes)) return null;
  const bmp = await open(bytes, type);
  if (!bmp) return null;
  try {
    const full = smallSize(bmp.width, bmp.height);
    // a see-through one can weigh more as a PNG than the whole picture does as WebP: it is drawn smaller until it doesn't
    for (const k of [1, 0.7, 0.5]) {
      const width = Math.max(1, Math.round(full.width * k));
      const height = Math.max(1, Math.round(full.height * k));
      const drawn = draw(bmp, width, height, isP3(bytes));
      if (!drawn) return null;
      const png = !/^image\/jpe?g$/i.test(type) && seeThrough(drawn.pen, width, height);
      const out = await drawn.canvas.convertToBlob(png ? { type: 'image/png' } : { type: 'image/jpeg', quality: 0.82 });
      if (out.size <= SMALL_MAX && out.size < bytes.length) return out;
    }
    return null;
  } catch { return null; } finally { bmp.close(); }
}
