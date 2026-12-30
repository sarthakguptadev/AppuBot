import { afterEach, describe, expect, test, vi } from 'vitest';
import { PACK_FROM, SMALL_MAX, isP3, packFile, packPicture, packable, packedName, smallPicture, smallSize } from './pictures';

const big = (head: (number | string)[] = []): Uint8Array => {
  const b = new Uint8Array(PACK_FROM * 4).fill(1);
  b.set(head.flatMap((x) => (typeof x === 'string' ? [...x].map((c) => c.charCodeAt(0)) : [x])));
  return b;
};

/** a browser that draws: how large each encode comes out, by type and quality */
function browser(o: { width?: number; height?: number; size: (type: string, quality?: number) => number; webp?: boolean; alpha?: number }) {
  const asked: { type: string; quality?: number; w: number; h: number; space?: string }[] = [];
  vi.stubGlobal('createImageBitmap', async () => ({ width: o.width ?? 4032, height: o.height ?? 3024, close() {} }));
  vi.stubGlobal('OffscreenCanvas', class {
    space?: string;
    constructor(public width: number, public height: number) {}
    getContext(_: string, s?: { colorSpace: string }) { this.space = s?.colorSpace; return { drawImage() {}, getImageData: () => ({ data: new Uint8ClampedArray([0, 0, 0, o.alpha ?? 255]) }) }; }
    async convertToBlob({ type, quality }: { type: string; quality?: number }) {
      asked.push({ type, quality, w: this.width, h: this.height, space: this.space });
      const made = type === 'image/webp' && o.webp === false ? 'image/png' : type;
      return new Blob([new Uint8Array(o.size(made, quality))], { type: made });
    }
  });
  return asked;
}
afterEach(() => vi.unstubAllGlobals());

describe('packing a picture', () => {
  test('stills worth the work only: no GIF, SVG, WebP, moving PNG or small one', () => {
    expect(packable(big(), 'image/jpeg')).toBe(true);
    expect(packable(big(), 'image/png')).toBe(true);
    expect(packable(big(['\u0089PNG....IHDR....acTL']), 'image/png')).toBe(false);
    for (const type of ['image/gif', 'image/svg+xml', 'image/webp', 'image/heic', 'application/pdf']) expect(packable(big(), type), type).toBe(false);
    expect(packable(big().subarray(0, PACK_FROM), 'image/jpeg')).toBe(false);
  });

  test('keeps the picture’s size, and is taken only when clearly smaller', async () => {
    const asked = browser({ size: () => PACK_FROM + 1 });
    const out = await packPicture(big(), 'image/jpeg');
    expect(out).toMatchObject({ type: 'image/webp', size: PACK_FROM + 1 });
    expect(asked).toEqual([{ type: 'image/webp', quality: 0.85, w: 4032, h: 3024, space: undefined }]);
    for (const size of [PACK_FROM * 3.5, PACK_FROM]) {
      browser({ size: () => size });
      expect(await packPicture(big(), 'image/jpeg'), `${size}`).toBeNull();
    }
  });

  test('a drawn picture goes without any loss when that costs little', async () => {
    browser({ size: (_, q) => (q === 1 ? 240_000 : 200_000) });
    expect((await packPicture(big(), 'image/png'))!.size).toBe(240_000);
    browser({ size: (_, q) => (q === 1 ? 400_000 : 200_000) });
    expect((await packPicture(big(), 'image/png'))!.size).toBe(200_000);
  });

  test('a file is packed once, ahead of its send', async () => {
    const asked = browser({ size: () => 200_000 });
    const file = new Blob([big() as BlobPart], { type: 'image/jpeg' });
    const made = packFile(file);
    expect((await made)!.size).toBe(200_000);
    expect(packFile(file)).toBe(made);
    expect(asked).toHaveLength(1);
  });

  test('a browser that makes no WebP, or can’t open it, leaves it as it is', async () => {
    browser({ size: () => 10, webp: false });
    expect(await packPicture(big(), 'image/jpeg')).toBeNull();
    vi.stubGlobal('createImageBitmap', async () => { throw new Error('no'); });
    expect(await packPicture(big(), 'image/jpeg')).toBeNull();
    vi.stubGlobal('createImageBitmap', undefined);
    expect(await packPicture(big(), 'image/jpeg')).toBeNull();
  });

  test('keeps Display P3 colours, named either way in the profile', async () => {
    expect(isP3(big(['....Display P3']))).toBe(true);
    expect(isP3(big(['..', ...[...'Display P3'].flatMap((c) => [0, c])]))).toBe(true);
    expect(isP3(big(['sRGB IEC61966-2.1']))).toBe(false);
    const asked = browser({ size: () => 10 });
    await packPicture(big(['Display P3']), 'image/jpeg');
    expect(asked[0]!.space).toBe('display-p3');
  });

  test('is named for what it is now', () => {
    expect(packedName('IMG_1.JPG', 'image/webp')).toBe('IMG_1.webp');
    expect(packedName('v1.2 notes', 'image/webp')).toBe('v1.2 notes.webp');
    expect(packedName('a.png', 'image/png')).toBe('a.png');
  });
});

describe('a small copy', () => {
  test('is 1024 along, with enough across for a long picture, and never larger than the picture', () => {
    expect(smallSize(4032, 3024)).toEqual({ width: 1024, height: 768 });
    expect(smallSize(1179, 9000)).toEqual({ width: 512, height: 3908 });
    expect(smallSize(300, 200)).toEqual({ width: 300, height: 200 });
  });
  test('is a JPEG, or a PNG when see-through, within the most it may take', async () => {
    browser({ size: () => 100 });
    expect((await smallPicture(big(), 'image/png'))!.type).toBe('image/jpeg');
    browser({ size: () => 100, alpha: 0 });
    expect((await smallPicture(big(), 'image/webp'))!.type).toBe('image/png');
    browser({ size: () => 100 });
    expect(await smallPicture(big(['RIFF....WEBPVP8X....ANIM']), 'image/webp')).toBeNull();
    browser({ size: () => SMALL_MAX + 1 });
    expect(await smallPicture(new Uint8Array(SMALL_MAX * 4), 'image/jpeg')).toBeNull();
  });
});
