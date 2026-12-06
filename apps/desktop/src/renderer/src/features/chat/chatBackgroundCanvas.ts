// Drawing the chat's background (ChatBackground.tsx) onto a canvas: the picture drawn at one pixel per dot (a
// wallpaper whole, standing on the bottom edge; a picture of the person's own filling the box), dithered by wallpapers.ts, then scaled up
// with no smoothing to whole device pixels; or the person's own picture as it is.
import { BACKGROUND_DOT_PX, PICTURE_COLOURS, diffuse, paletteOf, toneBound, toneMap, toneMapRgb, wallpaperInks, type ChatBackground, type Rgb, type Wallpaper } from './wallpapers';

const SOURCES = import.meta.glob<string>('./wallpapers/*.webp', { eager: true, query: '?url', import: 'default' });
const decoded = new Map<string, Promise<ImageBitmap>>();

/** a wallpaper's smooth picture for a scheme, decoded once */
export function wallpaperSource(id: Wallpaper, dark: boolean): Promise<ImageBitmap> {
  const key = `./wallpapers/${id}.${dark ? 'dark' : 'light'}.webp`;
  let p = decoded.get(key);
  if (!p) {
    const url = SOURCES[key];
    p = url ? fetch(url).then((r) => r.blob()).then((b) => createImageBitmap(b)) : Promise.reject(new Error(`No wallpaper ${key}`));
    decoded.set(key, p);
  }
  return p;
}

/** draw `picture` over a w × h canvas, filling it and cut evenly at the edges (`object-fit: cover`) */
function cover(ctx: CanvasRenderingContext2D, picture: ImageBitmap, w: number, h: number): void {
  const s = Math.max(w / picture.width, h / picture.height);
  const dw = picture.width * s;
  const dh = picture.height * s;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(picture, (w - dw) / 2, (h - dh) / 2, dw, dh);
}

/**
 * draw a landscape over a w × h canvas so the whole of it shows: as wide as the canvas, standing on its bottom edge,
 * its sky's top colour carried up where the canvas is taller; on a canvas wider than the picture, cut at the top
 */
function landscape(ctx: CanvasRenderingContext2D, picture: ImageBitmap, w: number, h: number): void {
  const s = Math.max(w / picture.width, (h * 0.62) / picture.height);
  const dw = picture.width * s;
  const dh = picture.height * s;
  const x = (w - dw) / 2;
  const y = h - dh;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(picture, x, y, dw, dh);
  if (y > 0) {
    // the sky's top band, averaged to one colour (a star in it would draw a line)
    const probe = document.createElement('canvas');
    probe.width = probe.height = 1;
    const p = probe.getContext('2d', { willReadFrequently: true });
    if (!p) return;
    p.imageSmoothingEnabled = true;
    p.imageSmoothingQuality = 'high';
    p.drawImage(picture, 0, 0, picture.width, Math.max(1, Math.round(picture.height * 0.04)), 0, 0, 1, 1);
    const [r = 0, g = 0, b = 0] = p.getImageData(0, 0, 1, 1).data;
    ctx.fillStyle = `rgb(${r},${g},${b})`;
    ctx.fillRect(0, 0, w, y + 1);
  }
}

export interface BackgroundLook {
  background: ChatBackground;
  dark: boolean;
  dither: boolean;
  /** the wallpaper's source, or the person's own picture */
  picture: ImageBitmap | null;
  /** Settings › Appearance › Dim (wallpapers.ts toneBound); none for Settings' small previews */
  dim?: number;
  /** a dot's side in CSS px (Settings' small previews draw finer ones); the chat's by default */
  dotPx?: number;
}

/** bounds the backing store on very large windows */
const MAX_BACKING_PIXELS = 12_000_000;

/** Draw a background onto `canvas` for a box `width` × `height` CSS px at `dpr`. */
export function drawChatBackground(canvas: HTMLCanvasElement, width: number, height: number, dpr: number, look: BackgroundLook): void {
  const scale = Math.min(dpr, Math.sqrt(MAX_BACKING_PIXELS / Math.max(1, width * height)));
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const ctx = canvas.getContext('2d');
  if (!ctx || width < 1 || height < 1) return;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  const picture = look.picture;
  if (look.background === 'none' || !picture) return;
  const custom = look.background === 'custom';
  const bound = toneBound(look.dim ?? 0, look.dark);
  if (custom && !look.dither) {
    cover(ctx, picture, canvas.width, canvas.height);
    const all = ctx.getImageData(0, 0, canvas.width, canvas.height);
    toneMap(all.data, look.dark, bound);
    ctx.putImageData(all, 0, 0);
    return;
  }
  const cell = Math.max(1, Math.round((look.dotPx ?? BACKGROUND_DOT_PX) * scale));
  const cols = Math.ceil(canvas.width / cell);
  const rows = Math.ceil(canvas.height / cell);
  const grid = document.createElement('canvas');
  grid.width = cols;
  grid.height = rows;
  const gridCtx = grid.getContext('2d', { willReadFrequently: true });
  if (!gridCtx) return;
  if (custom) cover(gridCtx, picture, cols, rows);
  else landscape(gridCtx, picture, cols, rows);
  const image = gridCtx.getImageData(0, 0, cols, rows);
  const palette: readonly Rgb[] = (custom ? paletteOf(image.data, PICTURE_COLOURS) : wallpaperInks(look.background as Wallpaper, look.dark))
    .map((c) => toneMapRgb(c, look.dark, bound));
  const source = new Uint8ClampedArray(image.data);
  toneMap(source, look.dark, bound);
  diffuse(source, cols, rows, palette, new Uint32Array(image.data.buffer));
  gridCtx.putImageData(image, 0, 0);
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(grid, 0, 0, cols * cell, rows * cell);
}
