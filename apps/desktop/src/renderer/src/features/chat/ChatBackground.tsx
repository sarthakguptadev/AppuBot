// The chat's background (Settings › Appearance › Chat background), behind the chat pane's header, messages and
// composer: a wallpaper or the person's own picture (lib/chatPicture.ts), dithered (chatBackgroundCanvas.ts) and
// stepped back by the Dim setting (its light pressed into a range text reads over, past the default the page's own
// colour over it too) so every message reads. It is one picture covering the whole window, drawn once per window
// size, scheme and choice; the pane shows its part of it, so opening a panel, folding the sidebar or scrolling never
// moves it. While the window is being resized the last drawing scales to keep covering it, and once the window rests
// the dots are worked out again and fade in over it.
import { useEffect, useRef, useState } from 'react';
import { useAppearancePrefs, usePaintedPalette } from '../../lib/appearance';
import { useChatPicture } from '../../lib/chatPicture';
import { useIsDark } from '../../lib/theme';
import { drawChatBackground, wallpaperSource, type BackgroundLook } from './chatBackgroundCanvas';
import { DIM_DEFAULT, placement, scrimAt, type Size, type Wallpaper } from '@appubot/chat-core';

/** how long a resize rests before the dots are worked out again */
const SETTLE_MS = 160;
/** how long a new drawing takes to fade in over the last one */
const FADE_MS = 220;

/** the last drawing, shared by every chat that shows it: switching chats shows it at once instead of drawing again */
let lastDrawing: { key: string; picture: ImageBitmap; canvas: HTMLCanvasElement } | null = null;

function drawingFor(key: string, look: BackgroundLook & { picture: ImageBitmap }, size: Size, dpr: number): HTMLCanvasElement {
  if (lastDrawing && lastDrawing.key === key && lastDrawing.picture === look.picture) return lastDrawing.canvas;
  const canvas = document.createElement('canvas');
  drawChatBackground(canvas, size.width, size.height, dpr, look);
  lastDrawing = { key, picture: look.picture, canvas };
  return canvas;
}

const windowSize = (): Size => ({ width: window.innerWidth, height: window.innerHeight });

/** the bottom fade's strength at a Dim value: 0.3 at the default, none at 0 */
function bottomScrim(dim: number): number {
  return Math.min(1, dim / DIM_DEFAULT) * 0.3;
}

/** a wallpaper's smooth picture for the scheme on screen, once decoded (null until then, or for none) */
function useWallpaperSource(id: Wallpaper | null, dark: boolean): ImageBitmap | null {
  const [source, setSource] = useState<{ key: string; bitmap: ImageBitmap } | null>(null);
  const key = id ? `${id}.${dark}` : '';
  useEffect(() => {
    if (!id) return;
    let live = true;
    void wallpaperSource(id, dark).then((bitmap) => { if (live) setSource({ key: `${id}.${dark}`, bitmap }); }, () => undefined);
    return () => { live = false; };
  }, [id, dark]);
  return source && source.key === key ? source.bitmap : null;
}

/** The chat pane's background and its dimming, or nothing when there is none. Its parent is `relative`. */
export function ChatBackground() {
  const prefs = useAppearancePrefs();
  const dark = useIsDark();
  const painted = usePaintedPalette();
  const own = useChatPicture();
  const choice = prefs.chatBackground;
  const wallpaper = choice !== 'none' && choice !== 'custom' ? choice : null;
  const source = useWallpaperSource(wallpaper, dark);
  const picture = choice === 'custom' ? own : source;
  const dither = prefs.chatBackgroundDither;
  const dim = prefs.chatBackgroundDim;
  const boxRef = useRef<HTMLDivElement>(null);
  const firstRef = useRef<HTMLCanvasElement>(null);
  const secondRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const box = boxRef.current;
    const first = firstRef.current;
    const second = secondRef.current;
    if (!box || !first || !second || !picture) return;
    const layers = [first, second] as const;
    // the window size each layer was drawn for (none while it is empty)
    const drawnFor = new Map<HTMLCanvasElement, Size>();
    let front = 0;
    let settle = 0;
    let fade = 0;
    let drawnKey = '';
    const place = () => {
      const pane = box.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      for (const layer of layers) {
        const drawn = drawnFor.get(layer);
        if (!drawn) continue;
        const p = placement(drawn, windowSize(), pane, dpr);
        layer.style.width = `${p.width}px`;
        layer.style.height = `${p.height}px`;
        layer.style.transform = `translate(${p.x}px, ${p.y}px)`;
      }
    };
    const paint = () => {
      settle = 0;
      const size = windowSize();
      const dpr = window.devicePixelRatio || 1;
      const key = `${choice}|${dark}|${dither}|${dim}|${painted}|${size.width}x${size.height}@${dpr}`;
      if (key === drawnKey) return;
      drawnKey = key;
      const drawing = drawingFor(key, { background: choice, dark, dither, picture, dim }, size, dpr);
      const shown = layers[front]!;
      const next = layers[1 - front]!;
      const over = drawnFor.has(shown);
      next.width = drawing.width;
      next.height = drawing.height;
      next.getContext('2d')?.drawImage(drawing, 0, 0);
      drawnFor.set(next, size);
      place();
      window.clearTimeout(fade);
      next.style.zIndex = '1';
      shown.style.zIndex = '0';
      next.style.transition = 'none';
      if (over) {
        next.style.opacity = '0';
        void next.offsetWidth;
        next.style.transition = `opacity ${FADE_MS}ms ease-out`;
        next.style.opacity = '1';
        fade = window.setTimeout(() => { shown.style.opacity = '0'; drawnFor.delete(shown); }, FADE_MS);
      } else {
        next.style.opacity = '1';
        shown.style.opacity = '0';
      }
      front = 1 - front;
    };
    const resized = () => { place(); window.clearTimeout(settle); settle = window.setTimeout(paint, SETTLE_MS); };
    paint();
    // the pane changing size or place (a panel opening, the sidebar folding): only where the picture shows
    const observer = new ResizeObserver(place);
    observer.observe(box);
    window.addEventListener('resize', resized);
    // a move to a screen at another scale
    const scaleQuery = matchMedia(`(resolution: ${window.devicePixelRatio || 1}dppx)`);
    scaleQuery.addEventListener('change', resized);
    return () => {
      window.clearTimeout(settle);
      window.clearTimeout(fade);
      observer.disconnect();
      window.removeEventListener('resize', resized);
      scaleQuery.removeEventListener('change', resized);
    };
  }, [choice, dark, painted, dither, dim, picture]);

  if (choice === 'none' || !picture) return null;
  return (
    <div ref={boxRef} aria-hidden className="pointer-events-none absolute inset-0 -z-10 overflow-hidden">
      <canvas ref={firstRef} className="absolute left-0 top-0 block opacity-0 [image-rendering:pixelated]" />
      <canvas ref={secondRef} className="absolute left-0 top-0 block opacity-0 [image-rendering:pixelated]" />
      <div className="absolute inset-0 z-[2] bg-content" style={{ opacity: scrimAt(dim) }} />
      {/* more of the page's colour toward the bottom, where the last reply and the working line sit, in step with Dim */}
      <div className="absolute inset-x-0 bottom-0 z-[2] h-2/5 bg-gradient-to-t from-[var(--ab-content)] to-transparent" style={{ opacity: bottomScrim(dim) }} />
    </div>
  );
}
